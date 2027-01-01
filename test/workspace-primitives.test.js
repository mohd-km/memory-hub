import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import test from 'node:test'
import {
  NOTE_KINDS, PILLARS, addToNotesDraft, canRunAgent, closeViewer, emptyWorkspace, openViewer,
  parseTaskScope, searchLocal, setAutonomy, setPillar, tasksFor, universalCreate,
} from '../src/workspace-model.js'
import { WIDGET_TYPES, sampleDashboard, validateDashboard, widgetsForStage } from '../src/dashboard-primitives.js'
import { createSwrCache } from '../src/swr-cache.js'
import { createWakeRefresh } from '../src/wake-refresh.js'
import { createWorkspace, createWorkspaceStore, httpSearchProvider } from '../server/workspace.js'
import { allowedRequest, createHubServer } from '../server/http.js'
import { createEngine } from '../server/engine.js'
import { createStore } from '../server/store.js'
import { demoWorkspace } from '../server/demo.js'

const opts = (id) => ({ id, now: 1 })

test('universal create makes projects, notes and tasks with strict scopes', () => {
  let ws = emptyWorkspace()
  ;({ workspace: ws } = universalCreate(ws, { type: 'project', title: 'Garden plan' }, opts('garden')))
  const project = ws.projects[0]
  assert.deepEqual(project.pillars, [...PILLARS])
  assert.equal(project.autonomy, 'manual')
  ;({ workspace: ws } = universalCreate(ws, { type: 'note', noteKind: 'books', title: 'Seed book' }, opts('n1')))
  assert.equal(ws.notes[0].noteKind, 'books')
  ;({ workspace: ws } = universalCreate(ws, { type: 'task', title: 'Dig beds', scope: 'project:garden' }, opts('t1')))
  ;({ workspace: ws } = universalCreate(ws, { type: 'task', title: 'Read ch 2', scope: 'notes:books' }, opts('t2')))
  assert.deepEqual(tasksFor(ws, 'project:garden').map((t) => t.id), ['t1'])
  assert.deepEqual(tasksFor(ws, 'notes:books').map((t) => t.id), ['t2'])
  assert.deepEqual(tasksFor(ws, 'notes:research'), [])
  assert.throws(() => universalCreate(ws, { type: 'task', title: 'x', scope: 'project:missing' }), /Project not found/)
  assert.throws(() => universalCreate(ws, { type: 'task', title: 'x', scope: 'anything' }), /scope/)
  assert.throws(() => parseTaskScope('notes:recipes'), /Notes tasks/)
  assert.throws(() => universalCreate(ws, { type: 'note', noteKind: 'misc', title: 'x' }), /shelf/)
  assert.throws(() => universalCreate(ws, { type: 'widget', title: 'x' }), /Choose what to create/)
  assert.deepEqual(NOTE_KINDS, ['research', 'personal', 'books', 'articles'])
})

test('pillars toggle per project and at least one stays active', () => {
  let ws = universalCreate(emptyWorkspace(), { type: 'project', title: 'Solo', pillars: ['memory', 'build'] }, opts('solo')).workspace
  ws = setPillar(ws, 'solo', 'build', false).workspace
  assert.deepEqual(ws.projects[0].pillars, ['memory'])
  assert.throws(() => setPillar(ws, 'solo', 'memory', false), (error) => error.status === 409)
  ws = setPillar(ws, 'solo', 'network', true).workspace
  assert.deepEqual(ws.projects[0].pillars, ['memory', 'network'])
  assert.throws(() => setPillar(ws, 'solo', 'finance', true), /Unknown function/)
  assert.throws(() => universalCreate(emptyWorkspace(), { type: 'project', title: 'Bad', pillars: [] }), /at least one/)
})

test('autonomy defaults to manual and gates background agents only', () => {
  let ws = universalCreate(emptyWorkspace(), { type: 'project', title: 'Auto test', pillars: ['memory'] }, opts('p')).workspace
  const project = ws.projects[0]
  assert.equal(canRunAgent(project, { trigger: 'user' }).allowed, true)
  assert.equal(canRunAgent(project, { trigger: 'background' }).allowed, false)
  ws = setAutonomy(ws, 'p', 'auto').workspace
  assert.equal(canRunAgent(ws.projects[0], { trigger: 'background' }).allowed, true)
  assert.equal(canRunAgent(ws.projects[0], { trigger: 'background', pillar: 'build' }).allowed, false)
  assert.throws(() => setAutonomy(ws, 'p', 'sometimes'), /manual or auto/)
})

test('focus-only search stays inside the chosen scope', () => {
  const ws = demoWorkspace()
  assert.ok(searchLocal(ws, 'seed', 'all').some((row) => row.source === 'notes'))
  assert.ok(searchLocal(ws, 'seed', 'projects').every((row) => row.source === 'projects'))
  assert.ok(searchLocal(ws, 'seed', 'notes').every((row) => row.source === 'notes'))
  assert.deepEqual(searchLocal(ws, 'seed', 'drive'), [])
  assert.throws(() => searchLocal(ws, 'seed', 'email'), /scope/)
})

test('viewer slot persists history and add-to-notes builds a sourced draft', () => {
  let slot = openViewer(null, { url: 'https://example.com/guide.pdf', title: 'Guide' })
  assert.equal(slot.current.type, 'pdf')
  slot = openViewer(slot, { url: '/docs/plan', title: 'Plan', type: 'doc' })
  assert.equal(slot.history.length, 2)
  slot = closeViewer(slot)
  assert.equal(slot.open, false)
  assert.equal(slot.history.length, 2)
  assert.throws(() => openViewer(slot, { url: 'javascript:alert(1)' }), /http/)
  const draft = addToNotesDraft({ title: 'Guide', url: 'https://example.com/guide.pdf' }, { selection: 'line one\nline two', noteKind: 'articles' })
  assert.equal(draft.noteKind, 'articles')
  assert.equal(draft.body, '> line one\n> line two')
  const saved = universalCreate(emptyWorkspace(), draft, opts('n')).item
  assert.equal(saved.source.url, 'https://example.com/guide.pdf')
})

test('dashboard.json validates all 8 widget types and adapts to stage', () => {
  assert.equal(WIDGET_TYPES.length, 8)
  const dashboard = sampleDashboard()
  assert.deepEqual([...new Set(dashboard.widgets.map((w) => w.type))].sort(), [...WIDGET_TYPES].sort())
  const plan = widgetsForStage(dashboard, 'plan').map((w) => w.type)
  assert.ok(plan.includes('deadline_bar'))
  assert.ok(!plan.includes('metric_chart'))
  assert.equal(widgetsForStage(dashboard, 'build').find((w) => w.type === 'stage_ladder').current, 'build')
  assert.throws(() => validateDashboard({ widgets: [{ type: 'pie' }] }), /unknown type/)
  assert.throws(() => validateDashboard({ widgets: [{ type: 'quick_links', links: [{ label: 'x', url: 'javascript:1' }] }] }), /https/)
  assert.throws(() => validateDashboard({ widgets: [{ type: 'deadline_bar', items: [{ label: 'x', due: 'soon' }] }] }), /ISO date/)
  assert.throws(() => validateDashboard({ widgets: [{ type: 'metric_chart', points: [{ x: 'a', y: 1 }] }] }), /at least 2/)
})

test('SWR cache serves fresh, stale-then-revalidate and dedupes misses', async () => {
  let clock = 0
  let calls = 0
  const cache = createSwrCache({ fetcher: async (key) => key + ':' + (++calls), freshMs: 10, staleMs: 100, now: () => clock })
  const [a, b] = await Promise.all([cache.get('k'), cache.get('k')])
  assert.equal(calls, 1)
  assert.equal(a.value, b.value)
  assert.equal((await cache.get('k')).state, 'fresh')
  clock = 50
  const stale = await cache.get('k')
  assert.deepEqual([stale.state, stale.value], ['stale', 'k:1'])
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal((await cache.get('k')).value, 'k:2')
  clock = 1000
  assert.equal((await cache.get('k')).state, 'miss')
})

test('wake refresh fires only after the idle threshold', async () => {
  let clock = 0
  const reasons = []
  const doc = new EventEmitter()
  doc.addEventListener = doc.on
  doc.removeEventListener = doc.off
  doc.hidden = false
  const win = new EventEmitter()
  win.addEventListener = win.on
  win.removeEventListener = win.off
  const wake = createWakeRefresh({ refresh: ({ reason }) => reasons.push(reason), idleMs: 100, target: doc, win, now: () => clock })
  doc.hidden = true; doc.emit('visibilitychange')
  clock = 50; doc.hidden = false; doc.emit('visibilitychange')
  await Promise.resolve()
  assert.deepEqual(reasons, [])
  doc.hidden = true; doc.emit('visibilitychange')
  clock = 500; doc.hidden = false; doc.emit('visibilitychange')
  await Promise.resolve()
  assert.deepEqual(reasons, ['visible'])
  clock = 900; win.emit('online')
  await Promise.resolve()
  assert.deepEqual(reasons, ['visible', 'online'])
  wake.stop()
})

test('x-forwarded-host CSRF check trusts only listed hosts behind a proxy', () => {
  const req = (headers) => ({ headers: { host: '127.0.0.1:4173', ...headers } })
  const proxy = { trustProxy: true, allowedHosts: ['hub.example.com'] }
  assert.equal(allowedRequest(req({ 'x-forwarded-host': 'hub.example.com', origin: 'https://hub.example.com' }), '127.0.0.1', true, proxy), true)
  assert.equal(allowedRequest(req({ 'x-forwarded-host': 'hub.example.com', origin: 'https://evil.example' }), '127.0.0.1', true, proxy), false)
  assert.equal(allowedRequest(req({ 'x-forwarded-host': 'evil.example', origin: 'https://evil.example' }), '127.0.0.1', true, proxy), false)
  assert.equal(allowedRequest(req({ host: 'hub.example.com', origin: 'https://hub.example.com' }), '127.0.0.1', true), false)
  assert.equal(allowedRequest(req({ origin: 'http://127.0.0.1:4173' }), '127.0.0.1', true), true)
})

test('search merges configured remote sources through the SWR cache', async () => {
  let hits = 0
  const drive = httpSearchProvider({
    url: 'https://search.example.com/find', source: 'drive',
    fetchImpl: async (url) => { hits++; assert.equal(url.searchParams.get('q'), 'seed'); return { ok: true, json: async () => [{ title: 'Seed sheet', url: 'https://files.example.com/1' }] } },
  })
  const ws = createWorkspace({ store: createWorkspaceStore({ initial: demoWorkspace() }), providers: { drive } })
  const all = await ws.search('seed', 'all')
  assert.ok(all.results.some((row) => row.source === 'drive'))
  const focus = await ws.search('seed', 'drive')
  assert.ok(focus.results.every((row) => row.source === 'drive'))
  assert.equal(focus.sources.drive, 'fresh')
  assert.equal(hits, 1)
  assert.equal((await ws.search('seed', 'notion')).sources.notion, 'not configured')
})

test('workspace HTTP routes cover create, pillars, autonomy, tasks, dashboard and agent runs', async (t) => {
  const dist = mkdtempSync(join(tmpdir(), 'hub-ws-'))
  const dataDir = mkdtempSync(join(tmpdir(), 'hub-ws-data-'))
  t.after(() => { rmSync(dist, { recursive: true, force: true }); rmSync(dataDir, { recursive: true, force: true }) })
  writeFileSync(join(dist, 'index.html'), '<title>Hub</title>')
  const engine = createEngine({ store: createStore(), answer: async () => 'ok' })
  const workspace = createWorkspace({ engine, store: createWorkspaceStore({ file: join(dataDir, 'ws.json'), initial: demoWorkspace() }) })
  const server = createHubServer({ engine, dist, workspace })
  const call = (url, method = 'GET', payload) => new Promise((resolve, reject) => {
    const body = payload ? JSON.stringify(payload) : ''
    const req = Readable.from([Buffer.from(body)])
    Object.assign(req, { url, method, headers: { host: '127.0.0.1:4173', ...(payload ? { 'content-type': 'application/json' } : {}) }, socket: { remoteAddress: '127.0.0.1' } })
    const chunks = []
    const res = new Writable({ write(chunk, _, cb) { chunks.push(chunk); cb() } })
    res.writeHead = (status) => { res.statusCode = status; return res }
    res.on('finish', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString() || 'null') }))
    res.on('error', reject)
    server.emit('request', req, res)
  })
  const created = await call('/api/workspace/create', 'POST', { type: 'project', title: 'Tool lending', pillars: ['memory', 'build'] })
  assert.equal(created.status, 201)
  const id = created.body.id
  assert.equal((await call(`/api/projects/${id}/disable-pillar`, 'POST', { pillar: 'build' })).body.pillars.join(), 'memory')
  assert.equal((await call(`/api/projects/${id}/disable-pillar`, 'POST', { pillar: 'memory' })).status, 409)
  assert.equal((await call(`/api/projects/${id}/enable-pillar`, 'POST', { pillar: 'research' })).body.pillars.join(), 'memory,research')
  assert.equal((await call(`/api/projects/${id}/agent-run`, 'POST', { prompt: 'Plan', trigger: 'background' })).status, 409)
  const userRun = await call(`/api/projects/${id}/agent-run`, 'POST', { prompt: 'Plan', trigger: 'user' }); assert.equal(userRun.status, 202, JSON.stringify(userRun.body))
  await engine.tick()
  assert.equal((await call(`/api/projects/${id}/autonomy`, 'PATCH', { autonomy: 'auto' })).body.autonomy, 'auto')
  assert.equal((await call(`/api/projects/${id}/agent-run`, 'POST', { prompt: 'Plan', trigger: 'background' })).status, 202)
  assert.ok((await call('/api/agents/autonomous-projects')).body.some((p) => p.id === id))
  await call('/api/workspace/create', 'POST', { type: 'task', title: 'Count drills', scope: 'project:' + id })
  assert.deepEqual((await call(`/api/projects/${id}/tasks`)).body.map((task) => task.title), ['Count drills'])
  assert.deepEqual((await call('/api/notes/books/tasks')).body.map((task) => task.title), ['Finish chapter 3'])
  assert.equal((await call('/api/notes/recipes')).status, 404)
  assert.equal((await call(`/api/projects/${id}/dashboard`, 'PUT', sampleDashboard())).status, 200)
  const dash = await call(`/api/projects/${id}/dashboard?stage=launch`)
  assert.ok(dash.body.widgets.some((w) => w.type === 'metric_chart'))
  assert.equal((await call(`/api/projects/${id}/dashboard`, 'PUT', { widgets: [{ type: 'nope' }] })).status, 400)
  const search = await call('/api/workspace/search?q=chapter&scope=notes')
  assert.equal(search.body.results[0].title, 'The Seed Garden')
  assert.deepEqual((await call('/api/workspace/config')).body.noteKinds, NOTE_KINDS)
  const reloaded = createWorkspaceStore({ file: join(dataDir, 'ws.json') }).read()
  assert.ok(reloaded.projects.some((p) => p.id === id && p.autonomy === 'auto'))
})
