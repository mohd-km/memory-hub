import { createContextHub } from '../src/context-hub.js'
import { fileURLToPath } from 'node:url'
import { createStore } from './store.js'
import { createEngine } from './engine.js'
import { createProvider } from './provider.js'
import { withRemote } from './remote.js'
import { demoAnswer, demoContext, demoState } from './demo.js'
import { createHubServer } from './http.js'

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
const store = demo
  ? createStore({ initial: demoState() })
  : createStore({ file: fileURLToPath(new URL('../data/state.json', import.meta.url)) })
const engine = createEngine({ store, demo, answer: demo ? demoAnswer : withRemote(createProvider(), { file: process.env.NODES_CONFIG }) })
engine.recover()

const dist = fileURLToPath(new URL('../frontend/dist', import.meta.url))
const contextHub = demo ? demoContext() : createContextHub({
  directory: fileURLToPath(new URL('../data/context', import.meta.url)),
})
const server = createHubServer({ engine, dist, host, contextHub, contextToken: process.env.HUB_CONTEXT_TOKEN })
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
