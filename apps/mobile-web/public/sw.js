// Other GitHub Pages projects share our origin and Cache Storage.
const SCOPE = self.registration.scope;
const PREFIX = 'pocket-tavern-shell:' + SCOPE + ':';
const CACHE_NAME = PREFIX + 'v1';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(['./', './index.html', './manifest.webmanifest', './icon.svg']);
      // The first page load isn't controlled yet. Include the hashed Vite bundle.
      const html = await (await cache.match('./index.html')).text();
      const assets = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => m[1]);
      await cache.addAll([...new Set(assets)]);
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!url.href.startsWith(SCOPE) || url.search || req.headers.has('Authorization')) return;
  const path = url.href.slice(SCOPE.length);
  if (!['', 'index.html', 'manifest.webmanifest', 'icon.svg'].includes(path) && !path.startsWith('assets/')) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return res;
      })
      .catch(async () => (await (await caches.open(CACHE_NAME)).match(req)) || Response.error()),
  );
});
