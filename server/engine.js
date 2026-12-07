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

function makeJob(now, fields) {
  return { ...fields, id: randomUUID(), lane: selectLane(fields.prompt), status: 'queued', createdAt: now, updatedAt: now }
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

  function runTask(state, task, time, batchId) {
    if (task.completedAt || active.includes(task.status)) throw new ApiError(409, 'This task is complete or already running.')
    const job = makeJob(time, {
      title: task.title,
      prompt: task.title,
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
            messages.push({ role: 'user', content: prompt })
          } else {
            messages.at(-1).content += '\n\nFollow-up: ' + prompt
          }
          const job = makeJob(now(), { title: parent.title, prompt, thread: parent.thread, replyTo, messages })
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
        messages.push({ role: 'user', content: context ? context + '\n\nQuestion: ' + prompt : prompt })
        const job = makeJob(now(), { title, prompt, thread, messages })
        state.jobs.unshift(job)
        return job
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
    retry(id) {
      return store.update((state) => {
        const job = find(state.jobs, id)
        if (job.status !== 'failed') throw new ApiError(409, 'Only failed jobs can be retried.')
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
        setTaskStatus(state, job, 'queued')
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
          job.error = 'The server restarted while this job was running. Retry when ready.'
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
