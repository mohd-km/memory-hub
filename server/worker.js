import http from 'node:http'
import os from 'node:os'
import { timingSafeEqual } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { createProvider } from './provider.js'

export function createWorker({ token = process.env.WORKER_TOKEN, maxConcurrency = Number(process.env.WORKER_CONCURRENCY || 1), execute = createProvider() } = {}) {
  if (!token) throw new Error('WORKER_TOKEN is required')
  if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) throw new Error('Invalid worker concurrency')
  let running = 0
  const send = (res, status, value) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(value)) }
  return http.createServer(async (req, res) => {
    const a = Buffer.from(req.headers.authorization || ''), b = Buffer.from('Bearer ' + token)
    if (a.length !== b.length || !timingSafeEqual(a, b)) return send(res, 401, { error: 'Unauthorized' })
    if (req.method === 'GET' && req.url === '/health') return send(res, 200, { healthy: true, freeBytes: os.freemem(), running, maxConcurrency })
    if (req.method !== 'POST' || req.url !== '/run') return send(res, 404, { error: 'Not found' })
    if (running >= maxConcurrency) return send(res, 503, { error: 'Worker is at capacity' })
    running++
    try {
      let body = ''; for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 1024 * 1024) return send(res, 413, { error: 'Request too large' }) }
      let job; try { job = JSON.parse(body) } catch { return send(res, 400, { error: 'Invalid JSON' }) }
      if (typeof job.prompt !== 'string' || !job.prompt.trim() || !Array.isArray(job.messages)) return send(res, 400, { error: 'Prompt and messages required' })
      return send(res, 200, { result: await execute(job) })
    } catch { return send(res, 500, { error: 'Worker execution failed' }) } finally { running-- }
  })
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.loadEnvFile('.env') } catch (error) { if (error.code !== 'ENOENT') throw error }
  const server = createWorker()
  server.listen(Number(process.env.WORKER_PORT || 8787), process.env.WORKER_HOST || '127.0.0.1', () => console.log('Worker listening on port ' + server.address().port))
}
