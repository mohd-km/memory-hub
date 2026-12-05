import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createEngine } from '../server/engine.js'
import { createStore } from '../server/store.js'
import { createHubServer } from '../server/http.js'
import { createContextHub } from '../src/context-hub.js'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

async function listen(t, options) {
  const engine = createEngine({ store: createStore(), answer: async () => 'ok' })
  const server = createHubServer({ engine, dist: process.cwd(), ...options })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = `http://127.0.0.1:${server.address().port}`
  const run = (...args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['bin/hub-track.js', ...args], { env: {
      ...process.env, HUB_URL: url, HUB_CONTEXT_TOKEN: options?.contextToken ?? '',
    } })
    let out = '', err = ''
    child.stdout.on('data', x => out += x)
    child.stderr.on('data', x => err += x)
    child.on('error', reject)
    child.on('close', code => code ? reject(new Error(err)) : resolve(out.trim()))
  })
  const post = (route, body, headers = {}) => fetch(url + '/api/context/' + route, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  })
  return { engine, run, post }
}

test('tracking CLI updates running and completed cards through the live server', async t => {
  const { engine, run } = await listen(t)
  const id = await run('start', 'External work')
  await run('progress', id, 'Reading files')
  engine.recover()
  assert.equal(engine.snapshot().jobs[0].status, 'running')
  assert.equal(engine.snapshot().jobs[0].answer, 'Reading files')
  await run('done', id)
  assert.equal(engine.snapshot().jobs[0].status, 'completed')
})

test('Telegram CLI, web app API and coding harness CLI share one thread through the live server', async t => {
  const { run, post } = await listen(t, { contextHub: createContextHub() })
  const contextId = await run('context-turn', 'telegram', 'user', 'Draft the studio packing checklist.', '-', 'Studio packing checklist')
  const appended = await post('turns', { contextId, channel: 'web-app', role: 'assistant', text: 'Ready for review. OTP: 713242' })
  assert.equal(appended.status, 201)
  assert.deepEqual(await appended.json(), { contextId, turnCount: 2 })
  assert.deepEqual(JSON.parse(await run('context-preview', 'codex', 'Continue the studio packing checklist')), { outcome: 'clear-candidate', contextId })
  const brief = await run('context-handoff', 'codex', contextId, 'Review it for gaps.')
  assert.match(brief, /web-app assistant: "Ready for review\. OTP: \[redacted\]"/)
  assert.match(brief, /Current request: "Review it for gaps\."/)
  const read = await post('read', { contextId, channel: 'voice' })
  assert.equal(read.status, 200)
  assert.equal(read.headers.get('cache-control'), 'no-store')
  assert.equal((await read.json()).turns.length, 2)
  assert.equal((await post('read', { contextId, channel: 'health' })).status, 403)
  assert.equal((await post('preview', { channel: 'public', text: 'Continue the studio packing checklist' })).status, 403)
  assert.equal((await post('handoff', { contextId, channel: 'email' })).status, 403)
  assert.equal((await post('read', { contextId, channel: 'voice' }, { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await post('read', { contextId, channel: 'voice' }, { 'x-forwarded-for': '192.0.2.1' })).status, 403)
})

test('a configured context token gates the API and works with the CLI', async t => {
  const { run, post } = await listen(t, { contextHub: createContextHub(), contextToken: 'test-adapter-token' })
  const input = { channel: 'voice', role: 'user', text: 'Draft a reading group schedule.' }
  assert.equal((await post('turns', input)).status, 403)
  assert.equal((await post('turns', input, { authorization: 'Bearer invalid' })).status, 403)
  assert.equal((await post('turns', input, { authorization: 'Bearer test-adapter-token' })).status, 201)
  const result = JSON.parse(await run('context-preview', 'claude', 'Continue the reading group schedule'))
  assert.equal(result.outcome, 'clear-candidate')
})

test('context API requires a token when the host is set to a non-loopback address', async t => {
  const { post } = await listen(t, { contextHub: createContextHub(), host: '0.0.0.0' })
  assert.equal((await post('turns', { channel: 'telegram', role: 'user', text: 'Draft a workshop agenda.' })).status, 403)
})
