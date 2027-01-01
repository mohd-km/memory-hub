import { engineRoutes } from './engine-controls.js'
import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { ApiError } from './engine.js'
import { requireLocal } from './local-features.js'
import { workspaceRoutes } from './workspace.js'

const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff': 'font/woff', '.woff2': 'font/woff2',
}
const jsonType = 'application/json; charset=utf-8'
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
}

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new ApiError(415, 'Use application/json.')
  }
  const bytes = []
  let length = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > 262_144) {
      req.resume()
      throw new ApiError(413, 'Request body is too large.')
    }
    bytes.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(bytes).toString('utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
    return value
  } catch {
    throw new ApiError(400, 'Send a valid JSON object.')
  }
}

function parseHost(value) {
  try {
    const url = new URL('http://' + String(value || '').split(',')[0].trim())
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null
    return url
  } catch {
    return null
  }
}

// CSRF and DNS-rebinding check. Behind a trusted reverse proxy (TRUST_PROXY=1) the public
// name arrives in x-forwarded-host, so the Origin is compared with that name instead, and
// only names listed in ALLOWED_HOSTS are accepted.
export function allowedRequest(req, host, api, { trustProxy = false, allowedHosts = [] } = {}) {
  const localNames = new Set([host, 'localhost', '127.0.0.1', '[::1]'])
  const requestUrl = parseHost(req.headers.host || '')
  if (!requestUrl) return false
  const forwarded = trustProxy && req.headers['x-forwarded-host'] ? parseHost(req.headers['x-forwarded-host']) : null
  if (trustProxy && req.headers['x-forwarded-host'] && (!forwarded || !allowedHosts.includes(forwarded.hostname.toLowerCase()))) return false
  const publicUrl = forwarded || requestUrl
  if (!forwarded && (host === '127.0.0.1' || host === '::1' || host === 'localhost') && !localNames.has(requestUrl.hostname)) return false
  if (!api) return true
  if (req.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = req.headers.origin
  if (!origin) return true
  return origin === 'http://' + publicUrl.host || origin === 'https://' + publicUrl.host
}

export function createHubServer({
  engine, dist, host = '127.0.0.1', contextHub, contextToken, local, library,
  liveEventRing, providerPolicy, engineControls, fastRead, workspace, trustProxy = false, allowedHosts = [],
  onError = console.error,
}) {
  const hostPolicy = { trustProxy, allowedHosts: allowedHosts.map((name) => name.trim().toLowerCase()).filter(Boolean) }
  const contextAuth = contextToken ? Buffer.from('Bearer ' + contextToken) : null
  const localContext = ['127.0.0.1', '::1', 'localhost'].includes(host)
  const loopbackAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
  const root = resolve(dist)
  const routes = [
    ...(providerPolicy ? engineRoutes(providerPolicy, engineControls) : []),
    ...(contextHub ? [
      ['POST', /^\/api\/context\/turns$/, (_, body) => contextHub.recordTurn(body), 201],
      ['POST', /^\/api\/context\/read$/, (_, body) => contextHub.readThread(body)],
      ['POST', /^\/api\/context\/preview$/, (_, body) => contextHub.previewImplicitHandoff(body)],
      ['POST', /^\/api\/context\/handoff$/, (_, body) => contextHub.buildHandoffBrief(body)],
    ] : []),
    ...(liveEventRing ? [
      ['GET', /^\/api\/live-events\/recent$/, () => ({ lastId: liveEventRing.lastId, capacity: liveEventRing.capacity, events: liveEventRing.recent(50) })],
    ] : []),
    ...(providerPolicy ? [
      ['GET', /^\/api\/providers\/policy$/, () => providerPolicy.snapshot()],
      ['PATCH', /^\/api\/providers\/policy\/([\w-]+)$/, (id, body) => ({
        provider: providerPolicy.setState(id, body.state, body),
        policy: providerPolicy.snapshot(),
      })],
    ] : []),
    ...(fastRead ? [
      ['GET', /^\/api\/fast-read$/, (_, __, url) => {
        const q = url?.searchParams.get('q')
        return q ? fastRead.tryFastRead(q) : fastRead.readSummary()
      }],
      ['POST', /^\/api\/fast-read$/, (_, body) => fastRead.tryFastRead(body.query ?? body.prompt ?? '')],
    ] : []),
    ...(workspace ? workspaceRoutes(workspace) : []),
    ['GET', /^\/api\/state$/, () => engine.snapshot()],
    ['GET', /^\/api\/approvals\/([\w-]+)$/, (id) => engine.approval(id)],
    ['POST', /^\/api\/track$/, (_, body) => engine.trackStart(body), 201],
    ['POST', /^\/api\/track\/([\w-]+)$/, (id, body) => engine.trackUpdate(id, body)],
    ['POST', /^\/api\/tasks$/, (_, body) => engine.addTask(body), 201],
    ['PATCH', /^\/api\/tasks\/([\w-]+)$/, (id, body) => engine.completeTask(id, body)],
    ['POST', /^\/api\/tasks\/([\w-]+)\/run$/, (id) => engine.runTask(id), 202],
    ['POST', /^\/api\/tasks\/([\w-]+)\/send$/, (id) => engine.sendTask(id), 202],
    ['POST', /^\/api\/batches$/, () => engine.answerAll(), 202],
    ['POST', /^\/api\/ask$/, (_, body) => {
      if (body.allowFastRead === true && fastRead) {
        const instant = fastRead.tryFastRead(body.prompt)
        if (instant.matched) return { fastRead: true, zeroToken: true, ...instant }
      }
      const { id, thread, scopeKey } = engine.ask(body)
      return { id, thread, ...(scopeKey ? { scopeKey } : {}) }
    }, 202],
    ['PATCH', /^\/api\/ask\/([\w-]+)$/, (id, body) => engine.editAsk(id, body), 202],
    ['DELETE', /^\/api\/threads$/, (_, body) => engine.clearThreads(body)],
    ['POST', /^\/api\/approvals$/, (_, body) => engine.addApproval(body), 201],
    ['POST', /^\/api\/approvals\/([\w-]+)\/resolve$/, (id, body) => engine.resolveApproval(id, body)],
    ['POST', /^\/api\/jobs\/([\w-]+)\/retry$/, (id, body) => engine.retry(id, body), 202],
    ['POST', /^\/api\/jobs\/([\w-]+)\/diagnose$/, (id) => engine.diagnose(id), 202],
    ['POST', /^\/api\/jobs\/([\w-]+)\/continue$/, (id) => engine.continueRemaining(id), 202],
    ['POST', /^\/api\/jobs\/([\w-]+)\/mark-done$/, (id) => engine.markDone(id)],
    ['DELETE', /^\/api\/jobs\/([\w-]+)$/, (id) => engine.deleteJob(id)],
    ['POST', /^\/api\/jobs\/([\w-]+)\/undo$/, (id) => engine.undoDelete(id)],
  ]

  return createServer(async (req, res) => {
    try {
      if (!req.url?.startsWith('/') || req.url.startsWith('//')) throw new ApiError(400, 'Invalid request path.')
      const url = new URL(req.url, 'http://localhost')
      const { pathname } = url
      const isApi = pathname.startsWith('/api/')
      if (!allowedRequest(req, host, isApi, hostPolicy)) throw new ApiError(403, 'Request origin is not allowed.')
      if (isApi) {
        if (liveEventRing && req.method === 'GET' && (pathname === '/api/events/stream' || pathname === '/api/live-events')) {
          liveEventRing.handleSse(req, res, { headers: securityHeaders, sinceId: url.searchParams.get('since') })
          return
        }
        const isLocal = pathname === '/api/local' || pathname.startsWith('/api/local/')
        const isLibrary = pathname.startsWith('/api/library/')
        if ((local && isLocal) || (library && isLibrary)) {
          requireLocal(req)
          const body = req.method === 'GET' ? {} : await readJson(req)
          const result = isLocal ? await local(req, pathname, body) : await library(req, url, body)
          res.writeHead(200, { ...securityHeaders, 'Content-Type': jsonType, 'Cache-Control': 'no-store' })
          res.end(JSON.stringify(result))
          return
        }
        if (contextHub && pathname.startsWith('/api/context/')) {
          const supplied = Buffer.from(req.headers.authorization || '')
          // A forwarded request can reach a loopback listener through a public proxy.
          const local = localContext && loopbackAddresses.has(req.socket.remoteAddress)
            && !['forwarded', 'x-forwarded-for', 'x-forwarded-host'].some(header => header in req.headers)
          const allowed = contextAuth
            ? supplied.length === contextAuth.length && timingSafeEqual(supplied, contextAuth)
            : local
          if (!allowed) throw new ApiError(403, 'Shared task threads require a trusted adapter.')
        }
        if (pathname.startsWith("/api/memory/") && (!localContext || !loopbackAddresses.has(req.socket.remoteAddress) ||
          ["forwarded", "x-forwarded-for", "x-forwarded-host"].some(key => key in req.headers))) throw new ApiError(403, "Local controls only.")
        const route = routes.find(([method, pattern]) => req.method === method && pattern.test(pathname))
        if (!route) throw new ApiError(404, 'Unknown API route.')
        const [, pattern, handler, status = 200] = route
        const hasJsonBody = req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json'
        const bodyless = req.method === 'GET' || (req.method === 'DELETE' && pathname === '/api/threads' && !hasJsonBody)
        const body = bodyless ? {} : await readJson(req)
        const result = await handler(pathname.match(pattern)[1], body, url)
        res.writeHead(status, { ...securityHeaders, 'Content-Type': jsonType, 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(result))
        return
      }
      if (!['GET', 'HEAD'].includes(req.method)) throw new ApiError(405, 'Method not allowed.')
      const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1))
      const file = resolve(root, relative)
      if (!file.startsWith(root + sep) || relative.split(/[\\/]/).some((part) => part.startsWith('.'))) {
        throw new ApiError(404, 'File not found.')
      }
      const info = await stat(file).catch((error) => {
        if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null
        throw error
      })
      if (!info?.isFile()) {
        if (pathname === '/') throw new ApiError(503, 'Frontend build missing. Run npm run build or npm run demo.')
        throw new ApiError(404, 'File not found.')
      }
      res.writeHead(200, {
        ...securityHeaders,
        'Content-Type': mime[extname(file)] || 'application/octet-stream',
        'Content-Length': info.size,
        'Cache-Control': relative.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      })
      if (req.method === 'HEAD') res.end()
      else await pipeline(createReadStream(file), res)
    } catch (error) {
      if (res.headersSent || res.destroyed) return
      const status = error.status || (error instanceof URIError ? 400 : 500)
      if (status === 500) onError(error)
      res.writeHead(status, { ...securityHeaders, 'Content-Type': jsonType, 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ error: status === 500 ? 'The server could not complete the request.' : error.message }))
    }
  })
}
