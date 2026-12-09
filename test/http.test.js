import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { Readable, Writable } from 'node:stream'
import test from 'node:test'
import { createEngine } from '../server/engine.js'
import { createHubServer } from '../server/http.js'
import { createStore } from '../server/store.js'

test('HTTP handler serves the app and applies JSON, origin and path checks', async (t) => {
  const dist = mkdtempSync(join(tmpdir(), 'daily-hub-build-'))
  t.after(() => rmSync(dist, { recursive: true, force: true }))
  writeFileSync(join(dist, 'index.html'), '<title>Daily AI Hub</title>')
  const engine = createEngine({ store: createStore(), demo: true })
  const server = createHubServer({ engine, dist })
  const request = (url, { method = 'GET', headers = {}, body = '' } = {}) => new Promise((resolve, reject) => {
    const req = Readable.from([Buffer.from(body)])
    Object.assign(req, { url, method, headers: { host: '127.0.0.1:4173', ...headers } })
    const data = []
    const res = new Writable({
      write(chunk, _, callback) {
        data.push(chunk)
        callback()
      },
    })
    res.writeHead = (status, values) => Object.assign(res, { status, headers: values, headersSent: true })
    res.on('error', reject)
    res.on('finish', () => resolve({ status: res.status, headers: res.headers, body: Buffer.concat(data).toString() }))
    assert(EventEmitter.prototype.emit.call(server, 'request', req, res))
  })

  const page = await request('/', { headers: { 'sec-fetch-site': 'cross-site' } })
  assert.equal(page.status, 200)
  assert.match(page.body, /Daily AI Hub/)
  assert.match(page.headers['Content-Security-Policy'], /frame-ancestors 'none'/)
  assert.equal((await request('/', { method: 'HEAD' })).body, '')
  assert.equal((await request('/%2e%2e%2f.env')).status, 404)
  assert.equal((await request('/api/state', { headers: { host: 'other.invalid' } })).status, 403)
  assert.equal((await request('/api/state', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403)

  const payload = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"title":"Write a note"}' }
  assert.equal((await request('/api/tasks', { ...payload, headers: { ...payload.headers, origin: 'https://other.invalid' } })).status, 403)
  assert.equal((await request('/api/tasks', { ...payload, headers: {} })).status, 415)
  assert.equal((await request('/api/tasks', { ...payload, body: '"bad"' })).status, 400)
  assert.equal((await request('/api/tasks', { ...payload, body: 'x'.repeat(263_000) })).status, 413)
  assert.equal((await request('/api/tasks', payload)).status, 201)
  const response = await request('/api/state')
  assert.equal(response.headers['Cache-Control'], 'no-store')
  assert.equal(JSON.parse(response.body).tasks[0].title, 'Write a note')
})

test('the manifest points to packaged app icons', () => {
  const asset = (path) => new URL('../frontend/public' + path, import.meta.url)
  const manifest = JSON.parse(readFileSync(asset('/app.webmanifest'), 'utf8'))
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.start_url, '/')
  for (const { src, sizes, type } of manifest.icons) {
    const icon = readFileSync(asset(src))
    if (type !== 'image/png') {
      assert.match(icon.toString(), /<svg/)
      continue
    }
    const size = Number(sizes.split('x')[0])
    assert.equal(icon.readUInt32BE(16), size)
    assert.equal(icon.readUInt32BE(20), size)
  }
})
