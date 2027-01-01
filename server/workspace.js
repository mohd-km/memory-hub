import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  NOTE_KINDS, PILLARS, SEARCH_SCOPES, autonomousProjects, canRunAgent, emptyWorkspace, findProject,
  parsePillars, normaliseAutonomy, searchLocal, setAutonomy, setPillar, tasksFor, universalCreate,
} from '../src/workspace-model.js'
import { validateDashboard, widgetsForStage } from '../src/dashboard-primitives.js'
import { createSwrCache } from '../src/swr-cache.js'

const fail = (status, message) => Object.assign(new Error(message), { status })

export function createWorkspaceStore({ file, initial = emptyWorkspace() } = {}) {
  let state = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : structuredClone(initial)
  for (const key of ['projects', 'notes', 'tasks']) if (!Array.isArray(state[key])) state[key] = []
  if (!state.dashboards || typeof state.dashboards !== 'object') state.dashboards = {}
  const persist = (next) => {
    if (!file) return
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    const temporary = `${file}.${randomUUID()}.tmp`
    try {
      const descriptor = openSync(temporary, 'wx', 0o600)
      try { writeFileSync(descriptor, JSON.stringify(next, null, 2) + '\n'); fsyncSync(descriptor) } finally { closeSync(descriptor) }
      renameSync(temporary, file)
    } finally { rmSync(temporary, { force: true }) }
  }
  return {
    read: () => structuredClone(state),
    write(next) { persist(next); state = structuredClone(next) },
  }
}

// Generic JSON search adapter: GET <url>?q=<query> returning [{ title, url, snippet }].
// Point it at your own Drive, Dropbox, S3 index or anything else that speaks JSON.
export function httpSearchProvider({ url, token, fetchImpl = globalThis.fetch, source }) {
  if (!url) return null
  return async (query) => {
    const target = new URL(url)
    target.searchParams.set('q', query)
    const response = await fetchImpl(target, { headers: { accept: 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, signal: AbortSignal.timeout(8000) })
    if (!response.ok) throw fail(502, `${source} search returned ${response.status}.`)
    const rows = await response.json()
    return (Array.isArray(rows) ? rows : rows.results || []).slice(0, 25).map((row) => ({
      source, title: String(row.title || row.name || 'Untitled').slice(0, 200),
      url: typeof row.url === 'string' ? row.url : undefined, snippet: String(row.snippet || '').slice(0, 240),
    }))
  }
}

export function notionSearchProvider(notion) {
  if (!notion?.enabled) return null
  return async (query) => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    const rows = await notion.list()
    return rows.filter((row) => terms.some((term) => String(row.title || '').toLowerCase().includes(term)))
      .map((row) => ({ source: 'notion', title: row.title, url: row.url, snippet: row.status || '' }))
  }
}

export function createWorkspace({ store = createWorkspaceStore(), providers = {}, engine, defaultPillars, defaultAutonomy, cacheMs = 30_000, onError = () => {} } = {}) {
  const pillarsDefault = parsePillars(defaultPillars)
  const autonomyDefault = normaliseAutonomy(defaultAutonomy)
  const caches = Object.fromEntries(Object.entries(providers).filter(([, fn]) => typeof fn === 'function')
    .map(([name, fn]) => [name, createSwrCache({ fetcher: fn, freshMs: cacheMs, onError })]))
  const commit = ({ workspace, ...rest }) => { store.write(workspace); return rest }

  async function search(query, scope = 'all') {
    if (!SEARCH_SCOPES.includes(scope)) throw fail(400, `Search scope must be one of: ${SEARCH_SCOPES.join(', ')}.`)
    const q = String(query || '').trim().slice(0, 200)
    if (!q) return { scope, query: q, results: [], sources: {} }
    const results = searchLocal(store.read(), q, scope)
    const sources = {}
    const remote = scope === 'all' ? Object.keys(caches) : (caches[scope] ? [scope] : [])
    if (['drive', 'notion'].includes(scope) && !caches[scope]) sources[scope] = 'not configured'
    await Promise.all(remote.map(async (name) => {
      try {
        const { value, state } = await caches[name].get(q)
        sources[name] = state
        results.push(...value)
      } catch (error) {
        sources[name] = 'error'
        onError(error)
      }
    }))
    return { scope, query: q, results, sources }
  }

  return {
    config: () => ({ noteKinds: NOTE_KINDS, pillars: PILLARS, searchScopes: SEARCH_SCOPES, defaultPillars: pillarsDefault, defaultAutonomy: autonomyDefault, remoteSources: Object.keys(caches) }),
    snapshot: () => store.read(),
    create: (body) => commit(universalCreate(store.read(), body, { defaultPillars: pillarsDefault, defaultAutonomy: autonomyDefault })).item,
    enablePillar: (id, body) => commit(setPillar(store.read(), id, body.pillar, true)).project,
    disablePillar: (id, body) => commit(setPillar(store.read(), id, body.pillar, false)).project,
    setAutonomy: (id, body) => commit(setAutonomy(store.read(), id, body.autonomy)).project,
    projectTasks: (id) => { findProject(store.read(), id); return tasksFor(store.read(), 'project:' + id) },
    notesTasks: (kind) => tasksFor(store.read(), 'notes:' + kind),
    notes: (kind) => {
      if (kind && !NOTE_KINDS.includes(kind)) throw fail(404, 'Unknown notes shelf.')
      return store.read().notes.filter((note) => !kind || note.noteKind === kind)
    },
    autonomousProjects: () => autonomousProjects(store.read()),
    search,
    dashboard(id, stage) {
      const workspace = store.read()
      const project = findProject(workspace, id)
      const dashboard = workspace.dashboards[id]
      if (!dashboard) return { project: project.id, stage: project.stage, widgets: [] }
      const current = stage || project.stage
      return { project: project.id, stage: current, title: dashboard.title, widgets: widgetsForStage(dashboard, current) }
    },
    saveDashboard(id, body) {
      const workspace = store.read()
      findProject(workspace, id)
      workspace.dashboards[id] = validateDashboard(body)
      store.write(workspace)
      return workspace.dashboards[id]
    },
    runAgent(id, body) {
      const project = findProject(store.read(), id)
      const trigger = body.trigger === 'background' ? 'background' : 'user'
      const verdict = canRunAgent(project, { trigger, pillar: body.pillar })
      if (!verdict.allowed) throw fail(409, verdict.reason)
      if (!engine) throw fail(501, 'No agent engine is connected.')
      return engine.ask({ prompt: body.prompt, scopeKey: 'project:' + project.id, scopeTitle: project.title })
    },
  }
}

export function workspaceRoutes(workspace) {
  const id = '([\\w-]{1,160})'
  return [
    ['GET', /^\/api\/workspace$/, () => workspace.snapshot()],
    ['GET', /^\/api\/workspace\/config$/, () => workspace.config()],
    ['POST', /^\/api\/workspace\/create$/, (_, body) => workspace.create(body), 201],
    ['GET', /^\/api\/workspace\/search$/, (_, __, url) => workspace.search(url.searchParams.get('q'), url.searchParams.get('scope') || 'all')],
    ['GET', /^\/api\/agents\/autonomous-projects$/, () => workspace.autonomousProjects()],
    ['GET', new RegExp(`^/api/notes/${id}/tasks$`), (kind) => workspace.notesTasks(kind)],
    ['GET', new RegExp(`^/api/notes/${id}$`), (kind) => workspace.notes(kind)],
    ['POST', new RegExp(`^/api/projects/${id}/enable-pillar$`), (pid, body) => workspace.enablePillar(pid, body)],
    ['POST', new RegExp(`^/api/projects/${id}/disable-pillar$`), (pid, body) => workspace.disablePillar(pid, body)],
    ['PATCH', new RegExp(`^/api/projects/${id}/autonomy$`), (pid, body) => workspace.setAutonomy(pid, body)],
    ['GET', new RegExp(`^/api/projects/${id}/tasks$`), (pid) => workspace.projectTasks(pid)],
    ['GET', new RegExp(`^/api/projects/${id}/dashboard$`), (pid, _, url) => workspace.dashboard(pid, url.searchParams.get('stage'))],
    ['PUT', new RegExp(`^/api/projects/${id}/dashboard$`), (pid, body) => workspace.saveDashboard(pid, body)],
    ['POST', new RegExp(`^/api/projects/${id}/agent-run$`), (pid, body) => workspace.runAgent(pid, body), 202],
  ]
}
