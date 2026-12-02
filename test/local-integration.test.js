import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createEngine } from '../server/engine.js'
import { createStore } from '../server/store.js'
import { createHubServer } from '../server/http.js'
import { spawn } from 'node:child_process'

test('tracking CLI updates running and completed cards through the live server', async () => {
  const engine = createEngine({ store: createStore(), answer: async () => 'ok' })
  const server = createHubServer({ engine, dist: process.cwd() })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}`
  const run = (...args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['bin/hub-track.js', ...args], { env: { ...process.env, HUB_URL: url } })
    let out = '', err = ''; child.stdout.on('data', x => out += x); child.stderr.on('data', x => err += x)
    child.on('error', reject); child.on('close', code => code ? reject(new Error(err)) : resolve(out.trim()))
  })
  try {
    const id = await run('start', 'External work')
    await run('progress', id, 'Reading files')
    engine.recover()
    assert.equal(engine.snapshot().jobs[0].status, 'running')
    assert.equal(engine.snapshot().jobs[0].answer, 'Reading files')
    await run('done', id)
    assert.equal(engine.snapshot().jobs[0].status, 'completed')
  } finally { await new Promise(resolve => server.close(resolve)) }
})
