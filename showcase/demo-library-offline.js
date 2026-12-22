const cacheName = 'sample-library-20261211';
const assets = [
  '/', '/styles.css?v=20261209', '/mkm-typography.css', '/mkm-topbar.css?v=wrap20261205', '/ideas.css', '/workspace.css',
  '/app.js?v=20261211', '/workspace.js', '/recommendations.js', '/library-model.js',
  '/section-nav.js?v=segmented', '/favicon.png', '/icon.svg',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(assets)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(event.request).catch(async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(event.request)) ||
      (event.request.mode === 'navigate' ? await cache.match('/') : Response.error());
  }));
});
