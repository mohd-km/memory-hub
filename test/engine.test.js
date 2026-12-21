import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { demoState } from '../server/demo.js'
import { createEngine, undoMs } from '../server/engine.js'
import { createStore } from '../server/store.js'

test('Answer all queues one job per open task and each child finishes without spawning more jobs', async () => {
  const calls = []
  const engine = createEngine({
    store: createStore(),
    answer: async (job) => {
      calls.push(job.lane)
      return '**Done**'
    },
  })
  const simple = engine.addTask({ title: 'Summarise the notes' })
  const complex = engine.addTask({ title: 'Compare the workshop formats' })
  const checked = engine.addTask({ title: 'Already done' })
  engine.completeTask(checked.id, { completed: true })
  const batch = engine.answerAll()
  assert.equal(batch.jobIds.length, 2)
  assert.throws(() => engine.answerAll(), { status: 409 })
  await engine.tick()
  await engine.tick()
  await engine.tick()
  const { jobs, tasks, batches } = engine.snapshot()
  assert.deepEqual(calls.sort(), ['fast', 'think'])
  assert.equal(jobs.length, 2)
  assert.equal(batches.length, 1)
  assert(jobs.every((job) => job.batchId === batch.id && job.status === 'completed' && job.answer === '**Done**'))
  assert(tasks.filter((task) => [simple.id, complex.id].includes(task.id)).every((task) => task.status === 'ready'))
  assert(tasks.find((task) => task.id === checked.id).completedAt)
})

test('failures can be retried and deletes can be undone for exactly eight seconds', async () => {
  let time = 10_000
  let failed = false
  const engine = createEngine({ store: createStore(), now: () => time, answer: async () => {
    if (!failed) {
      failed = true
      throw new Error('Try again later.')
    }
    return 'Finished.'
  } })
  const task = engine.addTask({ title: 'Make a checklist' })
  const job = engine.runTask(task.id)
  assert.throws(() => engine.deleteJob(job.id), { status: 409 })
  await engine.tick()
  assert.equal(engine.snapshot().tasks[0].status, 'failed')
  assert.equal(engine.snapshot().jobs[0].error, 'Try again later.')
  engine.retry(job.id)
  await engine.tick()
  assert.equal(engine.snapshot().tasks[0].status, 'ready')
  assert.equal(engine.deleteJob(job.id).expiresAt, time + undoMs)
  assert.deepEqual(engine.snapshot().jobs, [])
  assert.equal(engine.snapshot().tasks[0].status, 'open')
  time += undoMs - 1
  engine.undoDelete(job.id)
  assert.equal(engine.snapshot().tasks[0].status, 'ready')
  engine.deleteJob(job.id)
  time += undoMs
  assert.throws(() => engine.undoDelete(job.id), { status: 410 })
  await engine.tick()
  assert.equal(engine.snapshot().tasks[0].jobId, undefined)
})

test('late undo preserves a task’s newer job', async () => {
  const engine = createEngine({ store: createStore(), answer: async () => 'Finished.' })
  const task = engine.addTask({ title: 'Make a checklist' })
  const original = engine.runTask(task.id)
  await engine.tick()
  engine.deleteJob(original.id)
  const newer = engine.runTask(task.id)
  engine.undoDelete(original.id)
  assert.equal(engine.snapshot().tasks[0].jobId, newer.id)
  assert.equal(engine.snapshot().tasks[0].status, 'queued')
  assert.equal(engine.snapshot().jobs.length, 2)
})

test('approval controls preserve their distinct response and resolve once', () => {
  const engine = createEngine({ store: createStore({ initial: demoState() }), demo: true })
  const original = engine.snapshot().approvals
  assert.deepEqual(original.map((item) => item.type), ['code', 'approve', 'action', 'choice', 'input'])
  const values = ['042715', 'declined', 'done', 'Short memo', '  Label it first.  ']
  assert.throws(() => engine.resolveApproval(original[0].id, { value: 42715 }), { status: 400 })
  assert.throws(() => engine.resolveApproval(original[3].id, { value: 'Other' }), { status: 400 })
  assert.throws(() => engine.addApproval({ title: 'Link', type: 'action', target: '//elsewhere.invalid' }), { status: 400 })
  assert.throws(() => engine.addApproval({ title: 'Link', type: 'action', target: 'javascript:alert(1)' }), { status: 400 })
  for (const [index, item] of original.entries()) {
    engine.resolveApproval(item.id, { value: values[index] })
    assert.equal(engine.approval(item.id).response, values[index].trim())
    assert.throws(() => engine.resolveApproval(item.id, { value: values[index] }), { status: 409 })
  }
  assert.deepEqual(engine.snapshot().approvals, [])
})

test('Ask uses job context and completed conversation turns', async () => {
  const received = []
  const engine = createEngine({ store: createStore(), answer: async (job) => {
    received.push(job.messages)
    return 'A model reply.'
  } })
  const task = engine.addTask({ title: 'File the notes' })
  const job = engine.runTask(task.id)
  await engine.tick()
  const thread = 'job:' + job.id
  engine.ask({ prompt: 'What next?', thread })
  assert.throws(() => engine.ask({ prompt: 'Another question?', thread }), { status: 409 })
  await engine.tick()
  engine.ask({ prompt: 'How long?', thread })
  await engine.tick()
  assert.match(received[1][0].content, /File the notes[\s\S]+A model reply\.[\s\S]+What next\?/)
  assert.equal(received[2][1].role, 'assistant')
  assert.match(received[2].at(-1).content, /How long\?/)
  assert(engine.snapshot().jobs.every((entry) => !('messages' in entry)))
})

test('disk state persists, rejects partial mutations and recovers interrupted work', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'daily-hub-test-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json')
  const store = createStore({ file })
  const engine = createEngine({ store })
  const task = engine.addTask({ title: 'Make a checklist' })
  const job = engine.runTask(task.id)
  const before = readFileSync(file, 'utf8')
  assert.throws(() => store.update((state) => {
    state.tasks = []
    throw new Error('Aborted change')
  }), /Aborted change/)
  assert.equal(readFileSync(file, 'utf8'), before)
  assert.equal(store.read().tasks.length, 1)
  store.update((state) => {
    state.jobs[0].status = 'running'
    state.tasks[0].status = 'running'
  })
  const reopened = createEngine({ store: createStore({ file }) })
  reopened.recover()
  assert.equal(reopened.snapshot().jobs[0].id, job.id)
  assert.equal(reopened.snapshot().jobs[0].status, 'failed')
  assert.equal(reopened.snapshot().tasks[0].status, 'failed')
})

test('quoted Ask messages keep their own branch across restarts and unquoted sends start fresh', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'hub-chat-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'state.json')
  const store = createStore({ file })
  const observed = []
  const answer = async job => {
    observed.push(job.messages)
    return 'Answer to ' + job.prompt
  }
  const engine = createEngine({ store, answer })
  const first = engine.ask({ prompt: 'First question' })
  await engine.tick()
  const unrelated = engine.ask({ prompt: 'Separate question' })
  await engine.tick()
  assert.notEqual(first.thread, unrelated.thread)
  assert.equal(observed[1].length, 1)
  assert.match(observed[1][0].content, /^Separate question/)
  const toAssistant = engine.ask({ prompt: 'One follow-up', replyTo: first.id + ':assistant' })
  await engine.tick()
  const reopened = createEngine({ store: createStore({ file }), answer })
  const toUser = reopened.ask({ prompt: 'Another follow-up', replyTo: first.id + ':user' })
  await reopened.tick()
  assert.equal(toAssistant.thread, first.thread)
  assert.equal(toUser.thread, first.thread)
  assert.equal(observed[2][1].content, 'Answer to First question')
  assert.equal(observed[3].length, 1)
  assert.match(observed[3][0].content, /First question[\s\S]+Another follow-up/)
  assert.doesNotMatch(observed[3][0].content, /Separate question|One follow-up/)
  assert.equal(reopened.snapshot().chatMessages.find(message => message.id === toAssistant.id + ':user').replyTo, first.id + ':assistant')
})

test('clearing Ask history discards active replies and preserves ordinary work', async () => {
  let finish
  const answer = () => new Promise(resolve => { finish = resolve })
  const engine = createEngine({ store: createStore(), answer })
  const task = engine.addTask({ title: 'Keep this task' })
  const running = engine.ask({ prompt: 'Running chat' })
  const tick = engine.tick()
  engine.ask({ prompt: 'Queued chat' })
  const taskJob = engine.runTask(task.id)
  engine.clearThreads()
  finish('Late reply')
  await tick
  assert.deepEqual(engine.snapshot().chatMessages, [])
  assert.deepEqual(engine.snapshot().jobs.map(job => job.id), [taskJob.id])
  assert.equal(engine.snapshot().tasks[0].id, task.id)
  assert.throws(() => engine.ask({ prompt: 'Continue', replyTo: running.id + ':user' }), { status: 404 })
})

test('tasks, approvals and jobs preserve optional category and subTag metadata', () => {
  const engine = createEngine({ store: createStore(), answer: async () => 'Done.' })
  const task = engine.addTask({ title: 'Audit deployment', category: 'operations', subTag: 'infra' })
  assert.equal(task.category, 'operations')
  assert.equal(task.subTag, 'infra')
  const job = engine.runTask(task.id)
  assert.equal(job.category, 'operations')
  assert.equal(job.subTag, 'infra')
  const approval = engine.addApproval({ type: 'approve', title: 'Ship patch', category: 'build', subTag: 'release' })
  assert.equal(approval.category, 'build')
  assert.equal(approval.subTag, 'release')
  const external = engine.trackStart({ title: 'External sync', category: 'research', subTag: 'notes' })
  assert.equal(external.category, 'research')
  assert.equal(external.subTag, 'notes')
  const custom = engine.addTask({ title: 'Plan lessons', category: 'Teaching' })
  assert.equal(custom.category, 'teaching')
  assert.equal(engine.runTask(custom.id).category, 'teaching')
  assert.throws(() => engine.addTask({ title: 'Bad category', category: 'all' }), { status: 400 })
})

test('Send queues an execution job distinct from Ask', async () => {
  const seen = []
  const engine = createEngine({
    store: createStore(),
    answer: async (job) => { seen.push(job); return 'Completed.' },
  })
  const task = engine.addTask({ title: 'Organize release notes' })
  const job = engine.sendTask(task.id)
  assert.equal(job.mode, 'send')
  assert.match(job.prompt, /Execute this task end to end/)
  assert.match(job.prompt, /Organize release notes/)
  await engine.tick()
  assert.equal(seen.length, 1)
  assert.equal(engine.snapshot().jobs[0].status, 'completed')
  assert.equal(engine.snapshot().tasks[0].status, 'ready')
})

test('interrupted task jobs require Diagnose before retrying and support Continue or Mark done', async () => {
  const store = createStore()
  let reply = 'VERDICT: partial\nThree of five files already changed.'
  const seen = []
  const engine = createEngine({ store, answer: async (job) => { seen.push(job); return reply } })
  const task = engine.addTask({ title: 'Rename project folders' })
  const job = engine.sendTask(task.id)
  store.update((state) => { state.jobs[0].status = 'running' })
  engine.recover()
  const interrupted = engine.snapshot().jobs.find((entry) => entry.id === job.id)
  assert.equal(interrupted.status, 'failed')
  assert.equal(interrupted.interrupted, true)
  assert.throws(() => engine.retry(job.id), { status: 409 })

  engine.diagnose(job.id)
  await engine.tick()
  const diagnosed = engine.snapshot().jobs.find((entry) => entry.id === job.id)
  assert.equal(diagnosed.diagnosis.verdict, 'partial')
  assert.match(diagnosed.diagnosis.summary, /Three of five/)

  engine.continueRemaining(job.id)
  const resumed = engine.snapshot().jobs.find((entry) => entry.id === job.id)
  assert.equal(resumed.status, 'queued')

  reply = 'Finished the last two files.'
  await engine.tick()
  assert.match(seen.at(-1).messages.at(-1).content, /Finish only the remaining steps/)
  assert.equal(engine.snapshot().jobs.find((entry) => entry.id === job.id).status, 'completed')

  // Mark done after a done verdict
  const task2 = engine.addTask({ title: 'Clean temp exports' })
  const job2 = engine.sendTask(task2.id)
  store.update((state) => { state.jobs.find((entry) => entry.id === job2.id).status = 'running' })
  engine.recover()
  reply = 'VERDICT: done\nAll temp exports are already gone.'
  engine.diagnose(job2.id)
  await engine.tick()
  engine.markDone(job2.id)
  assert.equal(engine.snapshot().jobs.find((entry) => entry.id === job2.id).status, 'completed')
  assert.equal(engine.snapshot().tasks.find((entry) => entry.id === task2.id).status, 'ready')
})

test('Ask supports text attachments and editing the latest sent message', async () => {
  const prompts = []
  const engine = createEngine({
    store: createStore(),
    answer: async ({ messages }) => { prompts.push(messages.at(-1).content); return 'Noted.' },
  })
  assert.throws(() => engine.ask({ prompt: 'Read', attachments: [{ name: 'a.txt', text: '' }] }), { status: 400 })
  const first = engine.ask({
    prompt: 'Summarize this note',
    attachments: [{ name: 'notes.md', text: 'Key point: ship on Friday.' }],
  })
  await engine.tick()
  assert.match(prompts[0], /--- notes\.md ---/)
  assert.deepEqual(engine.snapshot().chatMessages[0].attachments, ['notes.md'])

  engine.editAsk(first.id, { prompt: 'List action items from this note' })
  const editedMsg = engine.snapshot().chatMessages.find((m) => m.id === first.id + ':user')
  assert.equal(editedMsg.text, 'List action items from this note')
  assert.equal(editedMsg.edited, true)
  await engine.tick()
  assert.match(prompts[1], /List action items from this note/)

  const followUp = engine.ask({ prompt: 'Add dates', replyTo: first.id + ':assistant' })
  assert.throws(() => engine.editAsk(first.id, { prompt: 'Too late' }), { status: 409 })
  assert.equal(followUp.thread, first.thread)
})
