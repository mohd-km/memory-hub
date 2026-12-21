import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export function emptyState() {
  return { tasks: [], approvals: [], jobs: [], batches: [] }
}

export function chatMessages(jobs) {
  return jobs.filter(job => job.thread && !job.deletedAt).reverse().flatMap(job => [
    {
      id: job.id + ':user', jobId: job.id, thread: job.thread, role: 'user', text: job.prompt, replyTo: job.replyTo,
      ...(job.scopeKey ? { scopeKey: job.scopeKey } : {}),
      ...(job.attachments ? { attachments: job.attachments } : {}), ...(job.editedAt ? { edited: true } : {}),
    },
    ...(job.status === 'completed' ? [{
      id: job.id + ':assistant', jobId: job.id, thread: job.thread, role: 'assistant', text: job.answer,
      ...(job.scopeKey ? { scopeKey: job.scopeKey } : {}),
    }] : []),
  ])
}

export function createStore({ file, initial = emptyState() } = {}) {
  let state = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : structuredClone(initial)
  for (const key of Object.keys(emptyState())) {
    if (!Array.isArray(state[key])) throw new Error('Invalid store format. Check data/state.json.')
  }

  return {
    read: () => structuredClone(state),
    update(change) {
      const next = structuredClone(state)
      const result = change(next)
      if (file) {
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
        const temporary = `${file}.${randomUUID()}.tmp`
        try {
          const descriptor = openSync(temporary, 'wx', 0o600)
          try {
            writeFileSync(descriptor, JSON.stringify(next, null, 2) + '\n')
            fsyncSync(descriptor)
          } finally {
            closeSync(descriptor)
          }
          renameSync(temporary, file)
        } finally {
          rmSync(temporary, { force: true })
        }
      }
      state = next
      return structuredClone(result)
    },
  }
}
