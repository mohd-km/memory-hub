import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createProvider } from '../server/provider.js'
import { createWorker } from '../server/worker.js'
import { dispatchRemote } from '../server/remote.js'

test('provider errors cool down and fall through to the next provider', async () => {
  let clock = 0, calls = []
  const provider = createProvider({ PROVIDER_ORDER: 'claude,codex' }, fetch, { now: () => clock, run: async (_, { env }) => { calls.push(env.CLI_AGENT); if (env.CLI_AGENT === 'claude') throw Object.assign(new Error('limited'), { status: 429, retryAfterMs: 2000 }); return 'ok' } })
  const job = { messages: [{ role:'user', content:'hello' }] }
  assert.equal(await provider(job), 'ok'); assert.equal(await provider(job), 'ok')
  assert.deepEqual(calls, ['claude', 'codex', 'codex'])
  clock = 2001; await provider(job); assert.deepEqual(calls.slice(-2), ['claude', 'codex'])
})

test('remote worker checks authentication, capacity and dispatches over HTTP', async t => {
  const server = createWorker({ token:'secret', execute: async job => 'answer: ' + job.prompt })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}`
  assert.equal((await fetch(base + '/health')).status, 401)
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hub-test-')); t.after(() => rm(dir, { recursive:true, force:true }))
  const file = path.join(dir,'nodes.json'); await writeFile(file, JSON.stringify([{ url:base, tokenEnv:'TOKEN' }]))
  assert.deepEqual(await dispatchRemote({ prompt:'hello', messages:[{role:'user',content:'hello'}] }, { file, env:{ TOKEN:'secret' } }), { dispatched:true, result:'answer: hello' })
  assert.deepEqual(await dispatchRemote({ prompt:'hello' }, { file, env:{ TOKEN:'wrong' } }), { dispatched:false })
})
