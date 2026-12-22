import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createStore } from '../server/store.js'
import { approvalExpiryMs, createEngine, diagnoseFailureHint, hardBlockerTypes } from '../server/engine.js'
import { createLiveEventRing } from '../server/live-events.js'
import { createProviderPolicy } from '../server/provider-policy.js'
import { createFastRead } from '../server/fast-read.js'
import { createProvider } from '../server/provider.js'
import { createHubServer } from '../server/http.js'

test('liveEventRing bounds capacity, replays by ID, and streams SSE with heartbeat', async (t) => {
  const ring = createLiveEventRing({ capacity: 3, heartbeatMs: 40 })
  const e1 = ring.push('task.added', { id: 't1' })
  const e2 = ring.push('task.added', { id: 't2' })
  const e3 = ring.push('task.added', { id: 't3' })
  const e4 = ring.push('task.added', { id: 't4' })
  assert.equal(ring.size, 3)
  assert.equal(ring.lastId, 4)
  assert.deepEqual(ring.since(e1.id).map((e) => e.id), [e2.id, e3.id, e4.id])
  assert.deepEqual(ring.since(e2.id).map((e) => e.id), [e3.id, e4.id])

  const dist = mkdtempSync(join(tmpdir(), 'memory-hub-sse-'))
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Hub</title>')
  const engine = createEngine({ store: createStore(), answer: async () => 'ok', liveEventRing: ring })
  const server = createHubServer({ engine, dist, liveEventRing: ring })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    rmSync(dist, { recursive: true, force: true })
  })

  const base = 'http://127.0.0.1:' + server.address().port
  const controller = new AbortController()
  const response = await fetch(base + '/api/events/stream?since=' + e2.id, { signal: controller.signal })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /^text\/event-stream/)

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  ring.push('job.completed', { id: 'j5' })
  const deadline = Date.now() + 2000
  while (Date.now() < deadline) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    if (buffer.includes('event: job.completed') && buffer.includes(': heartbeat ')) break
  }
  controller.abort()
  await reader.cancel().catch(() => {})

  assert.match(buffer, /: connected lastId=4/)
  assert.match(buffer, /id: 3\nevent: task\.added/)
  assert.match(buffer, /id: 4\nevent: task\.added/)
  assert.match(buffer, /id: 5\nevent: job\.completed/)
  assert.match(buffer, /: heartbeat \d+/)

  const recentRes = await fetch(base + '/api/live-events/recent')
  assert.equal(recentRes.status, 200)
  const recent = await recentRes.json()
  assert.equal(recent.lastId, 5)
  assert.equal(recent.events.length, 3)
})

test('zero-token fast-read answers status, tasks, waiting, failed, and providers without calling LLM', async (t) => {
  let llmCalls = 0
  const ring = createLiveEventRing()
  const policy = createProviderPolicy({
    providers: [
      { id: 'claude', label: 'Claude', state: 'active', quotaRemaining: 80 },
      { id: 'gemini', label: 'Gemini', state: 'reserve', quotaRemaining: 50, resetAt: Date.now() + 60_000 },
    ],
  })
  const engine = createEngine({
    store: createStore(),
    liveEventRing: ring,
    answer: async () => { llmCalls++; return 'LLM response' },
  })
  engine.addTask({ title: 'Audit backups' })
  engine.addApproval({ type: 'approve', blocker: 'spend', title: 'Approve cloud spend' })
  const fastRead = createFastRead({ engine, providerPolicy: policy, liveEventRing: ring })

  const dist = mkdtempSync(join(tmpdir(), 'memory-hub-fr-'))
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Hub</title>')
  const server = createHubServer({ engine, dist, liveEventRing: ring, providerPolicy: policy, fastRead })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    rmSync(dist, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + server.address().port

  const summaryRes = await fetch(base + '/api/fast-read')
  assert.equal(summaryRes.status, 200)
  const summary = await summaryRes.json()
  assert.equal(summary.zeroToken, true)
  assert.equal(summary.counts.tasksOpen, 1)
  assert.equal(summary.counts.approvalsWaiting, 1)

  const queryRes = await fetch(base + '/api/fast-read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'how many open tasks' }),
  })
  const queryBody = await queryRes.json()
  assert.equal(queryBody.matched, true)
  assert.equal(queryBody.zeroToken, true)
  assert.match(queryBody.answer, /1 open tasks/)

  const askFastRes = await fetch(base + '/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'provider status', allowFastRead: true }),
  })
  const askFast = await askFastRes.json()
  assert.equal(askFast.fastRead, true)
  assert.equal(askFast.zeroToken, true)
  assert.match(askFast.answer, /Claude: active/)
  assert.equal(llmCalls, 0)
})

test('3-state provider policy selects Active then Reserve, skips Off, and tracks soonest reset', async () => {
  let clock = 10_000
  const events = []
  const policy = createProviderPolicy({
    now: () => clock,
    onChange: (type, payload) => events.push({ type, payload }),
    providers: [
      { id: 'claude', label: 'Claude', state: 'active', priority: 1, quotaRemaining: 90, resetAt: clock + 120_000 },
      { id: 'codex', label: 'Codex', state: 'reserve', priority: 2, quotaRemaining: 80, resetAt: clock + 60_000 },
      { id: 'ollama', label: 'Ollama', state: 'off', priority: 3, quotaRemaining: 100 },
    ],
  })

  assert.equal(policy.select().selected.id, 'claude')
  assert.equal(policy.select().tier, 'active')
  assert.equal(policy.soonestReset().id, 'codex')

  // Move claude to cooldown -> falls back to reserve (codex)
  policy.recordCooldown('claude', { until: clock + 30_000, error: 'HTTP 429' })
  assert.equal(policy.select().selected.id, 'codex')
  assert.equal(policy.select().tier, 'reserve')
  assert.equal(policy.soonestReset().id, 'claude')

  // Exhaust codex too -> skips off (ollama) and reports soonest reset (claude)
  policy.recordCooldown('codex', { until: clock + 90_000, error: 'HTTP 429' })
  const exhausted = policy.select()
  assert.equal(exhausted.selected, null)
  assert.equal(exhausted.exhausted, true)
  assert.equal(exhausted.soonestReset.id, 'claude')
  assert.equal(exhausted.soonestReset.waitMs, 30_000)

  // Integration with createProvider
  const calls = []
  policy.setState('codex', 'active')
  policy.recordSuccess('codex')
  policy.setState('claude', 'off')
  const run = async (_prompt, { env }) => {
    calls.push(env.CLI_AGENT)
    return 'answered by ' + env.CLI_AGENT
  }
  const provider = createProvider({}, globalThis.fetch, { run, now: () => clock, policy })
  const reply = await provider({ messages: [{ role: 'user', content: 'Hello' }] })
  assert.equal(reply, 'answered by codex')
  assert.deepEqual(calls, ['codex'])
  assert(events.some((e) => e.type === 'provider.policy_changed'))
})

test('Waiting admits only hard blockers and expires unresolved approvals after 7 days', async () => {
  let clock = 1_000_000
  const ring = createLiveEventRing({ now: () => clock })
  const engine = createEngine({ store: createStore(), answer: async () => 'ok', now: () => clock, liveEventRing: ring })

  assert.deepEqual(hardBlockerTypes, ['spend', 'irreversible_destruction', 'outward_comms', 'auth_gate', 'high_stakes_choice'])

  // Rejects routine, optional, invalid blocker, and non-blocker under strictBlocker
  assert.throws(() => engine.addApproval({ type: 'approve', title: 'Check logs', routine: true }), { status: 400 })
  assert.throws(() => engine.addApproval({ type: 'approve', title: 'Nice to have', optional: true }), { status: 400 })
  assert.throws(() => engine.addApproval({ type: 'approve', title: 'FYI', blocker: 'fyi' }), { status: 400 })
  assert.throws(() => engine.addApproval({ type: 'input', title: 'General note', strictBlocker: true }), { status: 400 })

  // Admits valid hard blocker with 7-day expiry
  const approval = engine.addApproval({ type: 'approve', blocker: 'spend', title: 'Approve domain renewal' })
  assert.equal(approval.blocker, 'spend')
  assert.equal(approval.expiresAt, clock + approvalExpiryMs)
  assert.equal(engine.snapshot().approvals.length, 1)

  // Advance past 7 days -> expires automatically
  clock += approvalExpiryMs + 1
  assert.equal(engine.snapshot().approvals.length, 0)
  assert.throws(() => engine.resolveApproval(approval.id, { value: 'approved' }), { status: 410 })
  await engine.tick()
  assert(ring.recent(10).some((e) => e.type === 'approval.expired' && e.payload.id === approval.id))
})

test('auto-diagnosed Failed hints classify errors and clear on retry', async () => {
  assert.equal(diagnoseFailureHint('The model provider returned HTTP 429.').code, 'rate_limit')
  assert.equal(diagnoseFailureHint('The model provider returned HTTP 401.').code, 'auth')
  assert.equal(diagnoseFailureHint('Could not reach the model provider.').code, 'network')
  assert.equal(diagnoseFailureHint('Set LLM_MODEL in .env to run AI jobs.').code, 'config')
  assert.equal(diagnoseFailureHint('The server restarted', { interrupted: true }).code, 'interrupted')

  let shouldFail = true
  const engine = createEngine({
    store: createStore(),
    answer: async () => {
      if (shouldFail) throw new Error('The model provider returned HTTP 429.')
      return 'Recovered.'
    },
  })
  const task = engine.addTask({ title: 'Summarise notes' })
  const job = engine.runTask(task.id)
  await engine.tick()

  const failed = engine.snapshot().jobs.find((j) => j.id === job.id)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.failureHint.code, 'rate_limit')
  assert.equal(failed.failureHint.retryable, true)

  shouldFail = false
  engine.retry(job.id)
  const retried = engine.snapshot().jobs.find((j) => j.id === job.id)
  assert.equal(retried.failureHint, undefined)
  await engine.tick()
  assert.equal(engine.snapshot().jobs.find((j) => j.id === job.id).status, 'completed')
})

test('scoped chats isolate project and document threads by scopeKey and support scoped clear', async () => {
  const engine = createEngine({ store: createStore(), answer: async (job) => 'Reply for ' + job.scopeKey })
  const projJob = engine.ask({ prompt: 'Outline milestones', scopeKey: 'project:alpha', scopeTitle: 'Alpha' })
  const docJob = engine.ask({ prompt: 'Summarise section 2', scopeKey: 'document:spec-1', scopeTitle: 'Spec 1' })
  const genJob = engine.ask({ prompt: 'General question' })

  assert.equal(projJob.scopeKey, 'project:alpha')
  assert.equal(docJob.scopeKey, 'document:spec-1')
  assert.equal(genJob.scopeKey, undefined)
  assert.notEqual(projJob.thread, docJob.thread)

  await engine.tick()
  await engine.tick()
  await engine.tick()

  const messages = engine.snapshot().chatMessages
  assert.equal(messages.filter((m) => m.scopeKey === 'project:alpha').length, 2)
  assert.equal(messages.filter((m) => m.scopeKey === 'document:spec-1').length, 2)

  // Clearing one scope leaves the other scope and general chat intact
  engine.clearThreads({ scopeKey: 'project:alpha' })
  const afterClear = engine.snapshot().chatMessages
  assert.equal(afterClear.filter((m) => m.scopeKey === 'project:alpha').length, 0)
  assert.equal(afterClear.filter((m) => m.scopeKey === 'document:spec-1').length, 2)
  assert.equal(afterClear.filter((m) => !m.scopeKey).length, 2)
})

test('HTTP API exposes provider policy, live-events alias, hard-blocker validation, and scoped thread clear', async (t) => {
  const ring = createLiveEventRing()
  const policy = createProviderPolicy({
    providers: [
      { id: 'claude', label: 'Claude', state: 'active', quotaRemaining: 80 },
      { id: 'gemini', label: 'Gemini', state: 'reserve', quotaRemaining: 60 },
    ],
    onChange: (type, payload) => ring.push(type, payload),
  })
  const engine = createEngine({ store: createStore(), answer: async () => 'done', liveEventRing: ring })
  const fastRead = createFastRead({ engine, providerPolicy: policy, liveEventRing: ring })
  const dist = mkdtempSync(join(tmpdir(), 'memory-hub-http-w1b-'))
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Hub</title>')
  const server = createHubServer({ engine, dist, liveEventRing: ring, providerPolicy: policy, fastRead })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    rmSync(dist, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + server.address().port

  const policyRes = await fetch(base + '/api/providers/policy')
  assert.equal(policyRes.status, 200)
  const initialPolicy = await policyRes.json()
  assert.equal(initialPolicy.activeCount, 1)
  assert.equal(initialPolicy.reserveCount, 1)

  const patchRes = await fetch(base + '/api/providers/policy/gemini', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: 'off' }),
  })
  assert.equal(patchRes.status, 200)
  const patched = await patchRes.json()
  assert.equal(patched.provider.state, 'off')
  assert.equal(patched.policy.offCount, 1)

  const badApproval = await fetch(base + '/api/approvals', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'approve', title: 'Routine check', routine: true }),
  })
  assert.equal(badApproval.status, 400)

  await fetch(base + '/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'Project note', scopeKey: 'project:p1' }),
  })
  await fetch(base + '/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'Doc note', scopeKey: 'document:d1' }),
  })
  const clearScoped = await fetch(base + '/api/threads', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scopeKey: 'project:p1' }),
  })
  assert.equal(clearScoped.status, 200)
  const stateAfter = await (await fetch(base + '/api/state')).json()
  assert.equal(stateAfter.chatMessages.some((m) => m.scopeKey === 'project:p1'), false)
  assert.equal(stateAfter.chatMessages.some((m) => m.scopeKey === 'document:d1'), true)
})

test('frontend uses custom in-app confirmation modals with zero native browser dialogs and wires SSE + Hub auto-hide', () => {
  const files = ['frontend/src/main.js', 'frontend/src/library.js', 'frontend/src/workspace-ui.js']
  for (const rel of files) {
    const src = readFileSync(new URL('../' + rel, import.meta.url), 'utf8')
    assert.doesNotMatch(src, /\b(?:window\.)?(?:confirm|alert|prompt)\s*\(/, `Found native dialog in ${rel}`)
  }
  const mainSrc = readFileSync(new URL('../frontend/src/main.js', import.meta.url), 'utf8')
  const libSrc = readFileSync(new URL('../frontend/src/library.js', import.meta.url), 'utf8')
  assert.match(mainSrc, /new EventSource\('\/api\/events\/stream'\)/)
  assert.match(mainSrc, /confirmModal\(/)
  assert.match(libSrc, /confirmModal\(/)
  assert.match(libSrc, /data-hub-control/)
  assert.match(libSrc, /mkm-projects-view-mode/)
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  assert.match(readme, /Personal Operating System/)
  assert.match(readme, /civilization\.mohammed-km\.in/)
  assert.match(readme, /mkm-projects-view-mode/)
  assert.match(readme, /chat\.sqlite3/)
})
