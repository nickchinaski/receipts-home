// Keeps a copy of the app's own files so it opens instantly and can say so when the server is out of reach.
// Receipts and photos are never stored here: anything under /api/ always goes to the server.
// __V__ and __ICONV__ are filled in by the server, so a new version or a new icon starts a fresh copy.
const CACHE = 'receipts-shell-__V__-__ICONV__';
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png?v=__ICONV__'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((hit) => hit || (event.request.mode === 'navigate' ? caches.match('/') : Response.error()))),
  );
});
