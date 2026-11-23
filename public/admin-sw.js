const CACHE_NAME = 'bigi-admin-cache-v5';

self.addEventListener('install', () => {
  // Service worker installed. Do not precache since admin & TVs require live data.
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keyList) => {
      return Promise.all(keyList.map((key) => caches.delete(key)));
    }).then(() => self.clients.claim())
  );
});

// Intentionally no fetch handler: intercepting cross-origin requests via
// e.respondWith(fetch(e.request)) subjects scripts/styles/fonts to connect-src
// CSP rules and breaks external assets across /tv1, /tv2, and /admin.
