const CACHE_NAME = 'sto-app-v5.3.0'; // rev: 5.3.0-r4
const APP_SHELL = [
  './',
  './index.html',
  './offline.html',
  './styles/app.css',
  './js/core/config.js',
  './js/core/storage.js',
  './js/core/api.js',
  './js/core/projection.js',
  './js/core/events.js',
  './js/features/sampling.js',
  './js/features/mutations.js',
  './js/features/reports-upload.js',
  './js/features/dashboard.js',
  './js/features/app.js',
  './manifest.json',
  './icon.svg',
  './pwa-192x192.png',
  './pwa-512x512.png',
  './pwa-maskable-512x512.png',
  './apple-touch-icon.png',
  './xlsx.min.js',
  './xlsx-worker.js',
  './jspdf.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/app-config.json') return;

  // Navigation requests (HTML shell): Network-First with cache & offline fallback
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('/index.html')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const ct = (res.headers.get('content-type') || '').toLowerCase();
            if (ct.includes('text/html')) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
            }
          }
          return res;
        })
        .catch(() =>
          caches.match('./index.html')
            .then((hit) => hit || caches.match('./'))
            .then((hit) => hit || caches.match('./offline.html'))
        )
    );
    return;
  }

  // Same-origin app code, worker & stylesheets (/js/, /xlsx-worker.js, /styles/): Network-First with offline cache fallback
  if (url.pathname.startsWith('/js/') || url.pathname.endsWith('/xlsx-worker.js') || url.pathname.startsWith('/styles/')) {
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const ct = (res.headers.get('content-type') || '').toLowerCase();
            if (!ct.includes('text/html')) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
            }
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

  // Remaining same-origin static assets (libs, manifest, icons): Cache-First + background refresh
  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const ct = (res.headers.get('content-type') || '').toLowerCase();
            if (!ct.includes('text/html')) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
            }
          }
          return res;
        })
        .catch(() => null);

      return cached || fetchPromise;
    })
  );
});
