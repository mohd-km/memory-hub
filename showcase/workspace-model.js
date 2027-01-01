// Projects-first workspace model. Pure functions with no I/O, so the same rules run
// on the server, in the browser and inside tests.

export const NOTE_KINDS = Object.freeze(['research', 'personal', 'books', 'articles'])
export const PILLARS = Object.freeze(['memory', 'research', 'build', 'network', 'operations'])
export const AUTONOMY_MODES = Object.freeze(['manual', 'auto'])
export const SEARCH_SCOPES = Object.freeze(['all', 'projects', 'notes', 'drive', 'notion'])
export const CREATE_TYPES = Object.freeze(['project', 'note', 'task'])

const fail = (status, message) => Object.assign(new Error(message), { status })
const text = (value, label, max = 120) => {
  if (typeof value !== 'string' || !value.trim()) throw fail(400, `Enter a ${label}.`)
  const clean = value.trim()
  if (clean.length > max) throw fail(400, `Keep the ${label} under ${max} characters.`)
  return clean
}
const slug = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'item'

export function emptyWorkspace() {
  return { projects: [], notes: [], tasks: [], dashboards: {} }
}

export function parsePillars(raw, fallback = PILLARS) {
  if (raw === undefined || raw === null || raw === '') return [...fallback]
  const list = (Array.isArray(raw) ? raw : String(raw).split(','))
    .map((item) => String(item).trim().toLowerCase()).filter(Boolean)
  const unknown = list.filter((item) => !PILLARS.includes(item))
  if (unknown.length) throw fail(400, `Unknown function: ${unknown.join(', ')}. Use ${PILLARS.join(', ')}.`)
  const unique = PILLARS.filter((item) => list.includes(item))
  if (!unique.length) throw fail(400, 'Keep at least one function active.')
  return unique
}

export function normaliseAutonomy(value, fallback = 'manual') {
  const mode = value === undefined || value === null || value === '' ? fallback : String(value).trim().toLowerCase()
  if (!AUTONOMY_MODES.includes(mode)) throw fail(400, 'Autonomy must be manual or auto.')
  return mode
}

export function createProject(input, { id, now = Date.now(), defaultPillars = PILLARS, defaultAutonomy = 'manual' } = {}) {
  const title = text(input?.title, 'project title')
  return {
    id: id || 'project-' + slug(title) + '-' + now.toString(36),
    kind: 'project',
    title,
    summary: typeof input?.summary === 'string' ? input.summary.trim().slice(0, 500) : '',
    stage: typeof input?.stage === 'string' && input.stage.trim() ? input.stage.trim().slice(0, 40) : 'idea',
    pillars: parsePillars(input?.pillars, defaultPillars),
    autonomy: normaliseAutonomy(input?.autonomy, defaultAutonomy),
    createdAt: now,
  }
}

export function createNote(input, { id, now = Date.now() } = {}) {
  const title = text(input?.title, 'note title')
  const noteKind = String(input?.noteKind || input?.kind || '').trim().toLowerCase()
  if (!NOTE_KINDS.includes(noteKind)) throw fail(400, `Pick a notes shelf: ${NOTE_KINDS.join(', ')}.`)
  const body = typeof input?.body === 'string' ? input.body.slice(0, 50_000) : ''
  const source = input?.source && typeof input.source === 'object'
    ? { title: String(input.source.title || '').slice(0, 200), url: String(input.source.url || '').slice(0, 2000) }
    : undefined
  return {
    id: id || 'note-' + slug(title) + '-' + now.toString(36),
    kind: 'note', noteKind, title, body, createdAt: now,
    ...(source && (source.title || source.url) ? { source } : {}),
  }
}

// Every task belongs to exactly one scope: "project:<id>" or "notes:<kind>".
export function parseTaskScope(scope) {
  const value = String(scope || '').trim()
  const match = /^(project|notes):([a-z0-9][\w-]{0,119})$/i.exec(value)
  if (!match) throw fail(400, 'A task needs a scope like project:<id> or notes:<shelf>.')
  const type = match[1].toLowerCase()
  if (type === 'notes' && !NOTE_KINDS.includes(match[2].toLowerCase())) {
    throw fail(400, `Notes tasks must use one of: ${NOTE_KINDS.join(', ')}.`)
  }
  return { type, id: type === 'notes' ? match[2].toLowerCase() : match[2], key: type + ':' + (type === 'notes' ? match[2].toLowerCase() : match[2]) }
}

export function createTask(input, workspace, { id, now = Date.now() } = {}) {
  const title = text(input?.title, 'task title', 200)
  const scope = parseTaskScope(input?.scope)
  if (scope.type === 'project' && !workspace.projects.some((project) => project.id === scope.id)) {
    throw fail(404, 'Project not found for this task.')
  }
  return {
    id: id || 'task-' + slug(title) + '-' + now.toString(36),
    kind: 'task', title, scope: scope.key, done: false, createdAt: now,
  }
}

export function tasksFor(workspace, scope) {
  const key = parseTaskScope(scope).key
  return workspace.tasks.filter((task) => task.scope === key)
}

// The universal "+" button: one entry point, type decides the shape.
export function universalCreate(workspace, input, options = {}) {
  const type = String(input?.type || '').trim().toLowerCase()
  if (!CREATE_TYPES.includes(type)) throw fail(400, `Choose what to create: ${CREATE_TYPES.join(', ')}.`)
  const next = structuredClone(workspace)
  let item
  if (type === 'project') {
    item = createProject(input, options)
    if (next.projects.some((project) => project.id === item.id)) throw fail(409, 'Project already exists.')
    next.projects.push(item)
  } else if (type === 'note') {
    item = createNote(input, options)
    next.notes.push(item)
  } else {
    item = createTask(input, next, options)
    next.tasks.push(item)
  }
  return { workspace: next, item }
}

export function findProject(workspace, id) {
  const project = workspace.projects.find((row) => row.id === id)
  if (!project) throw fail(404, 'Project not found.')
  return project
}

export function setPillar(workspace, projectId, pillar, enabled) {
  const name = String(pillar || '').trim().toLowerCase()
  if (!PILLARS.includes(name)) throw fail(400, `Unknown function. Use ${PILLARS.join(', ')}.`)
  const next = structuredClone(workspace)
  const project = findProject(next, projectId)
  const active = new Set(project.pillars)
  if (enabled) active.add(name)
  else active.delete(name)
  if (!active.size) throw fail(409, 'Keep at least one function active on every project.')
  project.pillars = PILLARS.filter((item) => active.has(item))
  return { workspace: next, project }
}

export function setAutonomy(workspace, projectId, mode) {
  const next = structuredClone(workspace)
  const project = findProject(next, projectId)
  project.autonomy = normaliseAutonomy(mode)
  return { workspace: next, project }
}

// Background agents ask this before acting. People can always run work by hand.
export function canRunAgent(project, { trigger = 'user', pillar } = {}) {
  if (pillar && !project.pillars.includes(pillar)) return { allowed: false, reason: `The ${pillar} function is off for this project.` }
  if (trigger === 'background' && project.autonomy !== 'auto') {
    return { allowed: false, reason: 'This project is set to manual. Switch autonomy to auto to let background agents run.' }
  }
  return { allowed: true }
}

export function autonomousProjects(workspace) {
  return workspace.projects.filter((project) => project.autonomy === 'auto')
}

function score(haystack, terms) {
  const lower = haystack.toLowerCase()
  return terms.reduce((total, term) => total + (lower.includes(term) ? 1 : 0), 0)
}

// Focus-only search: a scope other than "all" searches that one source and nothing else.
export function searchLocal(workspace, query, scope = 'all') {
  if (!SEARCH_SCOPES.includes(scope)) throw fail(400, `Search scope must be one of: ${SEARCH_SCOPES.join(', ')}.`)
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return []
  const rows = []
  if (scope === 'all' || scope === 'projects') {
    for (const project of workspace.projects) rows.push({ source: 'projects', id: project.id, title: project.title, snippet: project.summary, score: score(project.title + ' ' + project.summary, terms) })
  }
  if (scope === 'all' || scope === 'notes') {
    for (const note of workspace.notes) rows.push({ source: 'notes', id: note.id, title: note.title, shelf: note.noteKind, snippet: note.body.slice(0, 160), score: score(note.title + ' ' + note.body, terms) })
  }
  return rows.filter((row) => row.score > 0).sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'en'))
}

// Persistent inline viewer slot. One document stays open while the rest of the page changes.
const VIEWER_TYPES = ['pdf', 'doc', 'web', 'image']
export function openViewer(slot, doc) {
  const url = String(doc?.url || '')
  if (!/^(https?:\/\/|\/)/i.test(url)) throw fail(400, 'Viewer needs an http(s) or same-site URL.')
  const type = VIEWER_TYPES.includes(doc?.type) ? doc.type : (/\.pdf($|[?#])/i.test(url) ? 'pdf' : 'web')
  const history = [...(slot?.history || []).filter((item) => item.url !== url), { url, title: String(doc?.title || url).slice(0, 200), type }].slice(-10)
  return { open: true, current: history[history.length - 1], history, pinned: slot?.pinned ?? true }
}

export function closeViewer(slot) {
  return { ...(slot || {}), open: false, current: null, history: slot?.history || [] }
}

// Add-to-notes modal: builds the draft the modal shows, then the note it saves.
export function addToNotesDraft(doc, { selection = '', noteKind = 'research' } = {}) {
  return {
    type: 'note',
    noteKind: NOTE_KINDS.includes(noteKind) ? noteKind : 'research',
    title: String(doc?.title || 'Saved from viewer').slice(0, 120),
    body: String(selection || '').trim() ? '> ' + String(selection).trim().replace(/\n/g, '\n> ') : '',
    source: { title: String(doc?.title || ''), url: String(doc?.url || '') },
  }
}
