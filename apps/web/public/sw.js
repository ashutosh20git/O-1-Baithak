// Keeps the planner and guest pages usable when the venue has no signal.
// Pages: network first, cached copy when offline. Built assets: cache first.
// The guest portal API is never cached here; guest replies queue on the phone instead.
const CACHE = 'baithak-v1';
const SHELL = ['/planner', '/guest', '/staff', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(caches.match(request).then(hit => hit || fetch(request).then(res => {
      const copy = res.clone(); caches.open(CACHE).then(c => c.put(request, copy)); return res;
    })));
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(res => {
      const copy = res.clone(); caches.open(CACHE).then(c => c.put(url.pathname, copy)); return res;
    }).catch(() => caches.match(url.pathname).then(hit => hit || caches.match('/planner'))));
  }
});
