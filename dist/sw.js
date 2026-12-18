// Keeps the app working with no signal. Voice clips are saved separately by the
// app itself (cache "lt-audio"), so an app update never downloads them again.
const APP = 'lt-app-e3dea9846d';
const FILES = ['./', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(APP).then(cache => cache.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('lt-app-') && name !== APP) await caches.delete(name);
    await self.clients.claim();
  })());
});

// A new version waits until the app says it is a good time.
self.addEventListener('message', event => { if (event.data === 'update-now') self.skipWaiting(); });

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  if (request.mode === 'navigate' && new URL(request.url).pathname === new URL(self.registration.scope).pathname) {
    event.respondWith(caches.open(APP).then(cache => cache.match('./')).then(page => page || fetch(request)));
  } else if (!request.url.includes('/audio/')) {
    event.respondWith(caches.open(APP).then(cache => cache.match(request)).then(hit => hit || fetch(request)));
  }
});
