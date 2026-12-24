/* ONE — service worker: keeps the app files cached so the installed app opens fast and works offline. */
const CACHE_NAME = 'one-shell-v4';
const NETWORK_WAIT_MS = 2000;
const SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/styles-2.css',
  '/styles-3.css',
  '/game.js',
  '/game-2.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/ws' || url.pathname === '/healthz') return;

  // Try the network first, but use the cached app when the server is slow to wake.
  event.respondWith((async () => {
    const cached = await caches.match(req)
      || (req.mode === 'navigate' ? await caches.match('/index.html') : null);

    const network = fetch(req)
      .then(async (res) => {
        if (!res || !res.ok) return res;
        const cache = await caches.open(CACHE_NAME);
        await cache.put(req, res.clone());
        return res;
      })
      .catch(() => null);

    if (!cached) return (await network) || Response.error();

    // Give the network a short head start. If it does not answer well, show the cache now
    // and let the network finish in the background to refresh the cache.
    const fresh = await Promise.race([
      network,
      new Promise((resolve) => setTimeout(() => resolve(null), NETWORK_WAIT_MS)),
    ]);
    if (fresh && fresh.ok) return fresh;
    event.waitUntil(network);
    return cached;
  })());
});
