// The app shell for offline use. `__FILES__` and `__VERSION__` are filled in by the build.
const CACHE = 'shell-__VERSION__';
const FILES = __FILES__;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // Past the HTTP cache, or an old index.html could end up next to new scripts.
      .then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key.startsWith('shell-') && key !== CACHE).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Plans and everything of Google's go straight to the network, never into this cache.
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  const isStart = request.mode === 'navigate' && new URL(request.url).pathname.endsWith('/');
  const wanted = isStart ? './index.html' : request;
  event.respondWith(
    caches
      .match(wanted, { ignoreSearch: true, ignoreVary: true })
      .then((hit) => hit ?? fetch(request)),
  );
});
