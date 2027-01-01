import { createContextHub } from '../src/context-hub.js'
import { fileURLToPath } from 'node:url'
import { createStore } from './store.js'
import { createEngine } from './engine.js'
import { createProvider } from './provider.js'
import { withRemote } from './remote.js'
import { demoAnswer, demoContext, demoState } from './demo.js'
import { createHubServer } from './http.js'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { localFeatures } from './local-features.js'
import { createLibrary, libraryRoutes, notionProjects } from './library.js'
import { createLiveEventRing } from './live-events.js'
import { createProviderPolicy, defaultDemoProviders } from './provider-policy.js'
import { createFastRead } from './fast-read.js'
import { createWorkspace, createWorkspaceStore, httpSearchProvider, notionSearchProvider } from './workspace.js'
import { demoWorkspace } from './demo.js'

const demo = process.argv.includes('--demo')
if (!demo) {
  try {
    process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT ?? 4173)
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be a whole number from 0 to 65535.')
const liveEventRing = createLiveEventRing()
const configuredProviders = process.env.PROVIDER_ORDER
  ? process.env.PROVIDER_ORDER.split(',').map((id, index) => ({
    id: id.trim().toLowerCase(),
    label: id.trim(),
    state: index === 0 ? 'active' : 'reserve',
    priority: index + 1,
  })).filter((item) => item.id)
  : defaultDemoProviders()
const providerPolicy = createProviderPolicy({
  providers: demo ? defaultDemoProviders() : configuredProviders,
  onChange: (type, payload) => liveEventRing.push(type, payload),
})
const store = demo
  ? createStore({ initial: demoState() })
  : createStore({ file: fileURLToPath(new URL('../data/state.json', import.meta.url)) })
const engine = createEngine({
  store, demo, liveEventRing,
  answer: demo ? demoAnswer : withRemote(createProvider(process.env, globalThis.fetch, { policy: providerPolicy }), { file: process.env.NODES_CONFIG }),
})
engine.recover()
const fastRead = createFastRead({ engine, providerPolicy, liveEventRing })

const dist = fileURLToPath(new URL('../frontend/dist', import.meta.url))
const contextHub = demo ? demoContext() : createContextHub({
  directory: fileURLToPath(new URL('../data/context', import.meta.url)),
})
const directory = demo ? mkdtempSync(join(tmpdir(), 'memory-demo-'))
  : fileURLToPath(new URL('../data/local', import.meta.url))
const library = createLibrary(directory, demo ? {
  documents: [{ title: 'Desk setup', markdown: 'Check lighting and adjust the monitor height.' }],
  projects: [{ title: 'Reading shelf', markdown: 'Collect books for a small lending shelf.' }],
} : {})
const local = localFeatures({
  app: 'memory', directory, demo,
  ideaRows: () => [...engine.snapshot().tasks, ...library.list('documents'), ...library.list('projects')],
  verifySubject: ({ surface, subjectId }) => !!library.resolve(surface + 's', subjectId),
})
const notion = notionProjects(demo ? {} : {
  token: process.env.NOTION_TOKEN, sourceId: process.env.NOTION_DATA_SOURCE_ID,
})
const workspace = createWorkspace({
  engine,
  store: demo ? createWorkspaceStore({ initial: demoWorkspace() })
    : createWorkspaceStore({ file: process.env.WORKSPACE_FILE || fileURLToPath(new URL('../data/workspace.json', import.meta.url)) }),
  providers: demo ? {} : {
    drive: httpSearchProvider({ url: process.env.DRIVE_SEARCH_URL, token: process.env.DRIVE_SEARCH_TOKEN, source: 'drive' }),
    notion: notionSearchProvider(notion),
  },
  defaultPillars: process.env.DEFAULT_PILLARS,
  defaultAutonomy: process.env.DEFAULT_AUTONOMY,
  cacheMs: Number(process.env.SEARCH_CACHE_MS || 30_000),
  onError: (error) => console.error('Search source failed:', error.message),
})
const server = createHubServer({
  engine, dist, host, contextHub, local, liveEventRing, providerPolicy, fastRead, workspace,
  trustProxy: process.env.TRUST_PROXY === '1',
  allowedHosts: (process.env.ALLOWED_HOSTS || '').split(','),
  engineControls: demo ? {
    nodes: [{ id: "desktop", state: "online" }, { id: "sample-server", state: "off" }],
    agents: [{ id: "editor", state: "active" }, { id: "archive", state: "locked", ownerLocked: true }],
    tiers: async () => ["Demo only"], start: async () => {},
  } : undefined,
  library: libraryRoutes(library, notion), contextToken: process.env.HUB_CONTEXT_TOKEN,
})
const tick = () => engine.tick().catch((error) => {
  clearInterval(worker)
  console.error('Queue stopped after an unexpected error. Check the store and restart.', error)
})
const worker = setInterval(tick, 400).unref()
server.listen(port, host, () => {
  const address = host.includes(':') ? '[' + host + ']' : host
  console.log(`Daily AI Hub${demo ? ' (Demo Mode)' : ''} at http://${address}:${server.address().port}`)
  tick()
})
