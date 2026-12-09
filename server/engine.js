import { randomUUID } from 'node:crypto'
import { selectLane } from './provider.js'
import { chatMessages } from './store.js'

export const undoMs = 8000
export const categories = ['general', 'build', 'research', 'operations', 'network', 'personal']
const active = ['queued', 'running']
const approvalTypes = ['code', 'approve', 'action', 'choice', 'input']

export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function requiredText(value, label, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new ApiError(400, `${label} must contain 1 to ${max} characters.`)
  }
  return value.trim()
}

function optionalMeta(body) {
  const meta = {}
  if (body.category !== undefined && body.category !== '') {
    if (typeof body.category !== 'string' || !categories.includes(body.category)) {
      throw new ApiError(400, 'Unknown category.')
    }
    meta.category = body.category
  }
  if (body.subTag !== undefined && body.subTag !== '') {
    meta.subTag = requiredText(body.subTag, 'Sub-tag', 40)
  }
  return meta
}

function find(items, id) {
  const item = items.find((entry) => entry.id === id && !entry.deletedAt)
  if (!item) throw new ApiError(404, 'This item could not be found.')
  return item
}

function setTaskStatus(state, job, status) {
  const task = state.tasks.find((entry) => entry.id === job.taskId && entry.jobId === job.id)
  if (task) task.status = status
}

function makeJob(now, { laneText, ...fields }) {
  return { ...fields, id: randomUUID(), lane: selectLane(laneText ?? fields.prompt), status: 'queued', createdAt: now, updatedAt: now }
}

export const maxAttachments = 3
export const maxAttachmentChars = 24_000
export const verdicts = ['done', 'partial', 'safe_to_retry', 'unclear']

// Send hands the task to the agent as work to finish, not a question to answer.
export function sendPrompt(title) {
  return 'Execute this task end to end:\n\n' + title + '\n\nVerify the result and report what was completed or what blocked it.'
}

function readAttachments(value) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > maxAttachments) throw new ApiError(400, `Attach up to ${maxAttachments} text files.`)
  return value.map((file) => {
    if (!file || typeof file !== 'object') throw new ApiError(400, 'Each attachment needs a name and text.')
    const name = requiredText(file.name, 'Attachment name', 120).replace(/[\r\n`]/g, '')
    if (typeof file.text !== 'string' || !file.text.trim()) throw new ApiError(400, name + ' is empty or is not a text file.')
    if (file.text.length > maxAttachmentChars) throw new ApiError(400, name + ' is larger than 24 KB.')
    return { name, text: file.text }
  })
}

function withAttachments(content, files) {
  if (!files.length) return content
  return content + '\n\nAttached files:' + files.map(({ name, text }) => '\n\n--- ' + name + ' ---\n' + text).join('')
}

// The diagnosis reply must start with a verdict line so the hub can offer the right next step.
export function diagnosisPrompt(job) {
  return [
    'A job stopped before it reported back, so some of its steps may already have happened.',
    'Original request:\n' + job.prompt,
    'Check the current state of the workspace and any files or systems the request touches. Do not redo any work.',
    'Reply with one line `VERDICT: done`, `VERDICT: partial` or `VERDICT: safe_to_retry`, then one or two sentences on what you found.',
  ].join('\n\n')
}

export function parseDiagnosis(text) {
  const raw = String(text ?? '').trim()
  const match = raw.match(/VERDICT:\s*`?(done|partial|safe_to_retry)\b/i)
  const summary = raw.replace(/^.*VERDICT:.*$/im, '').trim().replace(/\s+/g, ' ').slice(0, 600)
  return { verdict: match ? match[1].toLowerCase() : 'unclear', summary: summary || (match ? '' : raw.slice(0, 600)) }
}

function safeTarget(value) {
  if (typeof value !== 'string' || /[\s\\]/.test(value)) return false
  if (value.startsWith('/') && !value.startsWith('//')) return true
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
  } catch {
    return false
  }
}

function readApproval(body, now) {
  const { type } = body
  if (!approvalTypes.includes(type)) throw new ApiError(400, 'Unknown approval type.')
  const approval = {
    id: randomUUID(), type, createdAt: now,
    title: requiredText(body.title, 'Title', 160),
    detail: body.detail === undefined ? '' : requiredText(body.detail, 'Detail', 1000),
    ...optionalMeta(body),
  }
  if (type === 'action') {
    if (!safeTarget(body.target) || body.target.length > 2000) throw new ApiError(400, 'Use an HTTP, HTTPS or same-origin path for the target.')
    approval.target = body.target
  }
  if (type === 'choice') {
    if (!Array.isArray(body.options) || body.options.length < 2 || body.options.length > 10) {
      throw new ApiError(400, 'Provide 2 to 10 choices.')
    }
    approval.options = body.options.map((option) => requiredText(option, 'Option', 120))
    if (new Set(approval.options).size !== approval.options.length) throw new ApiError(400, 'Use distinct choices.')
  }
  return approval
}

function approvalResponse(approval, value) {
  switch (approval.type) {
    case 'code':
      if (typeof value === 'string' && /^\d{4,12}$/.test(value)) return value
      break
    case 'approve':
      if (['approved', 'declined'].includes(value)) return value
      break
    case 'action':
      if (value === 'done') return value
      break
    case 'choice':
      if (approval.options.includes(value)) return value
      break
    case 'input':
      return requiredText(value, 'Reply', 3000)
  }
  throw new ApiError(400, 'Enter a valid response for this approval.')
}

export function createEngine({ store, answer, now = Date.now, demo = false }) {
  const inflight = new Set()

  function runTask(state, task, time, batchId, send = false) {
    if (task.completedAt || active.includes(task.status)) throw new ApiError(409, 'This task is complete or already running.')
    const job = makeJob(time, {
      title: task.title,
      prompt: send ? sendPrompt(task.title) : task.title,
      laneText: task.title,
      ...(send ? { mode: 'send' } : {}),
      taskId: task.id,
      batchId,
      ...(task.category ? { category: task.category } : {}),
      ...(task.subTag ? { subTag: task.subTag } : {}),
    })
    task.jobId = job.id
    task.status = 'queued'
    state.jobs.unshift(job)
    return job
  }

  async function diagnoseJob(selected) {
    inflight.add(selected.id)
    try {
      let diagnosis
      try {
        const content = diagnosisPrompt(selected)
        diagnosis = parseDiagnosis(await answer({ ...selected, lane: 'think', diagnosis: true, messages: [{ role: 'user', content }] }))
      } catch (failure) {
        diagnosis = { verdict: 'unclear', summary: 'The diagnosis could not finish: ' + (failure.message || 'unknown error') }
      }
      if (!store.read().jobs.some((item) => item.id === selected.id && item.diagnosing)) return
      store.update((state) => {
        const item = find(state.jobs, selected.id)
        item.diagnosing = false
        item.diagnosis = { ...diagnosis, at: now() }
        item.updatedAt = now()
      })
    } finally {
      inflight.delete(selected.id)
    }
  }

  return {
    snapshot() {
      const state = store.read()
      state.jobs = state.jobs.filter((job) => !job.deletedAt).map(({ messages, ...job }) => job)
      state.approvals = state.approvals.filter((approval) => !approval.resolvedAt)
      return { demo, ...state, chatMessages: chatMessages(state.jobs) }
    },
    approval(id) {
      return find(store.read().approvals, id)
    },
    trackStart(body) {
      const title = requiredText(body.title, 'Title', 240)
      const meta = optionalMeta(body)
      return store.update(state => {
        const time = now()
        const job = { id: randomUUID(), title, prompt: title, lane: 'external', external: true, status: 'running', createdAt: time, updatedAt: time, ...meta }
        state.jobs.unshift(job)
        return job
      })
    },
    trackUpdate(id, body) {
      return store.update(state => {
        const job = find(state.jobs, id)
        if (!job.external || job.status !== 'running') throw new ApiError(409, 'External job is not running.')
        if (body.done === true) { job.status = 'completed'; job.answer = job.answer || 'Completed.' }
        else job.answer = requiredText(body.note, 'Note', 4000)
        job.updatedAt = now()
        return job
      })
    },
    addTask(body) {
      const title = requiredText(body.title, 'Task', 240)
      const meta = optionalMeta(body)
      return store.update((state) => {
        const task = { id: randomUUID(), title, status: 'open', createdAt: now(), ...meta }
        state.tasks.unshift(task)
        return task
      })
    },
    completeTask(id, body) {
      if (typeof body.completed !== 'boolean') throw new ApiError(400, 'Provide a completion state.')
      return store.update((state) => {
        const task = find(state.tasks, id)
        if (body.completed) task.completedAt ||= now()
        else delete task.completedAt
        return task
      })
    },
    runTask(id) {
      return store.update((state) => runTask(state, find(state.tasks, id), now()))
    },
    sendTask(id) {
      return store.update((state) => runTask(state, find(state.tasks, id), now(), undefined, true))
    },
    answerAll() {
      return store.update((state) => {
        const eligible = state.tasks.filter((task) => task.status === 'open' && !task.completedAt)
        if (!eligible.length) throw new ApiError(409, 'There are no open tasks to answer.')
        const time = now()
        const batch = { id: randomUUID(), createdAt: time, jobIds: [] }
        batch.jobIds = eligible.map((task) => runTask(state, task, time, batch.id).id)
        state.batches.unshift(batch)
        return batch
      })
    },
    ask(body) {
      const prompt = requiredText(body.prompt, 'Question', 4000)
      const requestedThread = body.thread === undefined ? 'general' : requiredText(body.thread, 'Thread', 100)
      const replyTo = body.replyTo === undefined ? undefined : requiredText(body.replyTo, 'Reply target', 100)
      const files = readAttachments(body.attachments)
      const attachments = files.length ? { attachments: files.map(({ name }) => name) } : {}
      return store.update((state) => {
        if (replyTo) {
          const [jobId, role] = replyTo.split(':')
          if (replyTo !== jobId + ':' + role || !['user', 'assistant'].includes(role)) {
            throw new ApiError(400, 'Invalid reply target.')
          }
          const parent = find(state.jobs, jobId)
          if (!parent.thread || (role === 'assistant' && parent.status !== 'completed')) {
            throw new ApiError(404, 'This message could not be found.')
          }
          const messages = (parent.messages ?? [{ role: 'user', content: parent.prompt }])
            .slice(-11).map(message => ({ ...message, content: message.content.slice(-8000) }))
          if (messages[0].role === 'assistant') messages.shift()
          if (role === 'assistant') {
            messages.push({ role: 'assistant', content: parent.answer.slice(0, 4000) })
            messages.push({ role: 'user', content: withAttachments(prompt, files) })
          } else {
            messages.at(-1).content += '\n\nFollow-up: ' + withAttachments(prompt, files)
          }
          const job = makeJob(now(), { title: parent.title, prompt, laneText: prompt, thread: parent.thread, replyTo, messages, ...attachments })
          state.jobs.unshift(job)
          return job
        }
        let context = ''
        let thread = requestedThread
        let title = prompt.slice(0, 100)
        if (thread.startsWith('task:')) {
          const task = find(state.tasks, thread.slice(5))
          title = task.title
          const job = state.jobs.find((entry) => entry.id === task.jobId && !entry.deletedAt)
          context = 'Task: ' + task.title + (job?.answer ? '\nLatest answer:\n' + job.answer.slice(0, 8000) : '')
        } else if (thread.startsWith('job:')) {
          const job = find(state.jobs, thread.slice(4))
          title = job.title
          context = 'Job: ' + job.title + (job.answer ? '\nResult:\n' + job.answer.slice(0, 8000) : '')
        } else if (thread === 'general') {
          thread = 'chat:' + randomUUID()
        } else {
          throw new ApiError(400, 'Unknown chat thread.')
        }
        if (body.fresh === true && context) thread = 'chat:' + randomUUID()
        const history = state.jobs.filter((job) => job.thread === thread && !job.deletedAt)
        if (history.some((job) => active.includes(job.status))) throw new ApiError(409, 'Wait for the current reply.')
        const messages = history.filter((job) => job.status === 'completed').slice(0, 6).reverse().flatMap((job) => [
          { role: 'user', content: job.prompt },
          { role: 'assistant', content: job.answer.slice(0, 4000) },
        ])
        messages.push({ role: 'user', content: withAttachments(context ? context + '\n\nQuestion: ' + prompt : prompt, files) })
        const job = makeJob(now(), { title, prompt, laneText: prompt, thread, messages, ...attachments })
        state.jobs.unshift(job)
        return job
      })
    },
    // Edit a sent message. A queued message changes in place; a failed or answered one runs again with the new text.
    editAsk(id, body) {
      const prompt = requiredText(body.prompt, 'Question', 4000)
      return store.update((state) => {
        const job = find(state.jobs, id)
        if (!job.thread) throw new ApiError(400, 'Only Ask messages can be edited.')
        const latest = state.jobs.find((entry) => entry.thread === job.thread && !entry.deletedAt)
        if (latest.id !== job.id) throw new ApiError(409, 'Only the latest message in a thread can be edited.')
        if (job.status === 'running') throw new ApiError(409, 'Wait for the current reply.')
        const last = job.messages?.at(-1)
        if (last) {
          last.content = last.content.includes(job.prompt)
            ? last.content.slice(0, last.content.lastIndexOf(job.prompt)) + prompt + last.content.slice(last.content.lastIndexOf(job.prompt) + job.prompt.length)
            : prompt
        }
        job.prompt = prompt
        job.lane = selectLane(prompt)
        job.editedAt = now()
        job.updatedAt = job.editedAt
        job.status = 'queued'
        delete job.answer
        delete job.error
        return { id: job.id, thread: job.thread }
      })
    },
    clearThreads() {
      return store.update(state => {
        state.jobs = state.jobs.filter(job => !job.thread)
        return { cleared: true }
      })
    },
    addApproval(body) {
      const approval = readApproval(body, now())
      return store.update((state) => {
        state.approvals.unshift(approval)
        return approval
      })
    },
    resolveApproval(id, body) {
      return store.update((state) => {
        const approval = find(state.approvals, id)
        if (approval.resolvedAt) throw new ApiError(409, 'This approval has already been resolved.')
        approval.response = approvalResponse(approval, body.value)
        approval.resolvedAt = now()
        return approval
      })
    },
    retry(id, body = {}) {
      return store.update((state) => {
        const job = find(state.jobs, id)
        if (job.status !== 'failed') throw new ApiError(409, 'Only failed jobs can be retried.')
        // A job cut off mid-run may have done part of its work. Check first unless the diagnosis cleared it.
        if (job.interrupted && job.diagnosis?.verdict !== 'safe_to_retry' && body.force !== true) {
          throw new ApiError(409, 'This job may have partly finished. Diagnose it before retrying.')
        }
        if (job.thread && state.jobs.some((entry) => entry.thread === job.thread && active.includes(entry.status))) {
          throw new ApiError(409, 'Wait for the current reply.')
        }
        if (job.taskId) {
          const task = find(state.tasks, job.taskId)
          if (task.jobId && task.jobId !== job.id) throw new ApiError(409, 'This task has a newer job.')
          task.jobId = job.id
        }
        job.status = 'queued'
        job.updatedAt = now()
        delete job.error
        delete job.interrupted
        delete job.diagnosis
        setTaskStatus(state, job, 'queued')
        return { id: job.id }
      })
    },
    diagnose(id) {
      return store.update((state) => {
        const job = find(state.jobs, id)
        if (job.status !== 'failed' || !job.interrupted) throw new ApiError(409, 'Only interrupted jobs need a diagnosis.')
        if (job.diagnosing) throw new ApiError(409, 'A diagnosis is already running.')
        job.diagnosing = true
        delete job.diagnosis
        job.updatedAt = now()
        return { id: job.id }
      })
    },
    continueRemaining(id) {
      return store.update((state) => {
        const job = find(state.jobs, id)
        if (job.status !== 'failed' || job.diagnosis?.verdict !== 'partial') throw new ApiError(409, 'Continue is available after a partial diagnosis.')
        const note = 'An earlier attempt stopped partway. Diagnosis: ' + (job.diagnosis.summary || 'some steps finished.')
          + '\nFinish only the remaining steps and do not repeat completed work.'
        const messages = job.messages || [{ role: 'user', content: job.prompt }]
        messages.at(-1).content += '\n\n' + note
        job.messages = messages
        job.status = 'queued'
        job.updatedAt = now()
        delete job.error
        delete job.interrupted
        setTaskStatus(state, job, 'queued')
        return { id: job.id }
      })
    },
    markDone(id) {
      return store.update((state) => {
        const job = find(state.jobs, id)
        if (job.status !== 'failed' || !job.diagnosis) throw new ApiError(409, 'Mark done is available after a diagnosis.')
        job.status = 'completed'
        job.answer = 'Marked done after diagnosis. ' + (job.diagnosis.summary || '')
        job.updatedAt = now()
        delete job.error
        delete job.interrupted
        setTaskStatus(state, job, 'ready')
        return { id: job.id }
      })
    },
    deleteJob(id) {
      return store.update((state) => {
        const job = find(state.jobs, id)
        if (active.includes(job.status)) throw new ApiError(409, 'Only finished jobs can be deleted.')
        job.deletedAt = now()
        setTaskStatus(state, job, 'open')
        return { expiresAt: job.deletedAt + undoMs }
      })
    },
    undoDelete(id) {
      return store.update((state) => {
        const job = state.jobs.find((entry) => entry.id === id && entry.deletedAt)
        if (!job || now() >= job.deletedAt + undoMs) throw new ApiError(410, 'The undo window has expired.')
        delete job.deletedAt
        setTaskStatus(state, job, job.status === 'completed' ? 'ready' : 'failed')
        return { id: job.id }
      })
    },
    recover() {
      if (demo || !store.read().jobs.some((job) => job.status === 'running' && !job.external)) return
      store.update((state) => {
        for (const job of state.jobs.filter((entry) => entry.status === 'running' && !entry.external)) {
          job.status = 'failed'
          // A chat reply has no side effects, so only task work needs a diagnosis.
          if (!job.thread) job.interrupted = true
          job.error = job.thread
            ? 'The server restarted before this reply finished. Retry when ready.'
            : 'The server restarted while this job was running. It may have partly finished, so diagnose it before retrying.'
          job.updatedAt = now()
          setTaskStatus(state, job, 'failed')
        }
      })
    },
    async tick() {
      const time = now()
      const current = store.read()
      if (current.jobs.some((job) => job.deletedAt && time >= job.deletedAt + undoMs)) {
        store.update((state) => {
          state.jobs = state.jobs.filter((job) => !job.deletedAt || time < job.deletedAt + undoMs)
          const ids = new Set(state.jobs.map((job) => job.id))
          for (const task of state.tasks) if (task.jobId && !ids.has(task.jobId)) delete task.jobId
          for (const batch of state.batches) batch.jobIds = batch.jobIds.filter((id) => ids.has(id))
          state.batches = state.batches.filter((batch) => batch.jobIds.length)
        })
      }
      if (inflight.size >= (demo ? 2 : 1)) return
      const available = current.jobs.filter((job) => !job.deletedAt && !inflight.has(job.id) && (job.availableAt ?? 0) <= time)
      const checking = available.find((job) => job.diagnosing && job.status === 'failed')
      if (checking) return diagnoseJob(checking)
      const queued = available.filter((job) => job.status === 'queued').sort((a, b) => a.updatedAt - b.updatedAt)
      const selected = (demo && available.find((job) => job.status === 'running')) || queued[0]
      if (!selected) return
      inflight.add(selected.id)
      try {
        const job = store.update((state) => {
          const item = find(state.jobs, selected.id)
          item.status = 'running'
          item.updatedAt = time
          setTaskStatus(state, item, 'running')
          return item
        })
        let result
        let error
        try {
          const messages = job.messages || [{ role: 'user', content: job.prompt }]
          if (job.thread) {
            messages.at(-1).content += '\n\nReply in short, direct paragraphs suitable for chat.'
          }
          result = await answer({ ...job, messages })
        } catch (failure) {
          error = failure.message || 'This job failed. Try again.'
        }
        // Clearing chat also removes queued jobs. Discard a reply that finishes after the clear.
        if (job.thread && !store.read().jobs.some(item => item.id === job.id)) return
        store.update((state) => {
          const item = find(state.jobs, job.id)
          item.updatedAt = now()
          item.status = error ? 'failed' : 'completed'
          if (error) item.error = error
          else item.answer = result
          setTaskStatus(state, item, error ? 'failed' : 'ready')
        })
      } finally {
        inflight.delete(selected.id)
      }
    },
  }
}
