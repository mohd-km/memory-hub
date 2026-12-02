const shell = 'daily-ai-hub-shell-v1'
const initial = ['/icon.svg', '/app.webmanifest', '/icon-192.png', '/icon-512.png']

async function cachePage(response) {
  const cache = await caches.open(shell)
  const html = await response.clone().text()
  const assets = [...new Set(html.match(/\/assets\/[\w.-]+/g) || [])]
  await cache.addAll(assets)
  await cache.put('/', response)
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(shell)
    await cache.addAll(initial)
    const page = await fetch('/', { cache: 'reload' })
    if (!page.ok) throw new Error('App shell unavailable')
    await cachePage(page)
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter((name) => name.startsWith('daily-ai-hub-shell-') && name !== shell).map((name) => caches.delete(name)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return
  if (request.mode === 'navigate') {
    const network = fetch(request)
    event.waitUntil(network.then((response) => {
      if (response.ok && url.pathname === '/') return cachePage(response.clone())
    }).catch(() => {}))
    event.respondWith(network.catch(async () => (await caches.match('/')) || Response.error()))
  } else if (url.pathname.startsWith('/assets/') || initial.includes(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(shell)
      const cached = await cache.match(request)
      if (cached) return cached
      const response = await fetch(request)
      if (response.ok) await cache.put(request, response.clone())
      return response
    })())
  }
})
