/* NEXUS MAHJONG service worker.
 * Keeps the title screen (and the rest of the static app) available while
 * the server is restarting for an update or waking from sleep.
 * Static files: network-first (always fresh when the server is up),
 * cache fallback when the network is slow, down, or returns 502/503/504.
 * API requests are never cached. */
const CACHE = 'nexus-mahjong-v3';
const ASSETS = ['/', '/js/main.js', '/js/sub.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png', '/js/vfx/vfx-lightning.js', '/js/vfx/vfx-ron-specials.js', '/js/vfx/vfx-tester.js'];
const NETWORK_TIMEOUT_MS = 2500;

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(ASSETS))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cacheKey = req.mode === 'navigate' ? '/' : req;
    const network = fetch(req).then(res => {
      if (res && res.ok) cache.put(cacheKey, res.clone()).catch(() => {});
      return res;
    });
    network.catch(() => {}); // the race / fallback below decides the outcome
    try {
      const res = await Promise.race([
        network,
        new Promise((_, reject) => setTimeout(() => reject(new Error('network-timeout')), NETWORK_TIMEOUT_MS))
      ]);
      if (res && res.status >= 502) throw new Error('server-unavailable');
      return res;
    } catch (e) {
      const hit = await cache.match(cacheKey, { ignoreSearch: true });
      if (hit) return hit;
      return network; // nothing cached yet: wait for the real network result
    }
  })());
});
