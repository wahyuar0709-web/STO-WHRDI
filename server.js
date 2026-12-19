const express = require('express');
const compression = require('compression');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');
app.use(compression({ threshold: 1024 }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  next();
});

const PUBLIC_FILES = new Map([
  ['/manifest.json', { file: 'manifest.json', maxAge: 3600 }],
  ['/offline.html', { file: 'offline.html', maxAge: 3600 }],
  ['/icon.svg', { file: 'icon.svg', maxAge: 86400 }],
  ['/pwa-192x192.png', { file: 'pwa-192x192.png', maxAge: 86400 }],
  ['/pwa-512x512.png', { file: 'pwa-512x512.png', maxAge: 86400 }],
  ['/pwa-maskable-512x512.png', { file: 'pwa-maskable-512x512.png', maxAge: 86400 }],
  ['/apple-touch-icon.png', { file: 'apple-touch-icon.png', maxAge: 86400 }],
  ['/xlsx.min.js', { file: 'xlsx.min.js', maxAge: 86400 }],
  ['/xlsx-worker.js', { file: 'xlsx-worker.js', maxAge: 86400 }],
  ['/jspdf.min.js', { file: 'jspdf.min.js', maxAge: 86400 }]
]);

app.get('/app-config.json', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ cloudSyncUrl: String(process.env.STO_CLOUD_URL || '').trim() });
});

app.get('/sw.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'sw.js'));
});

for (const [routePath, meta] of PUBLIC_FILES.entries()) {
  app.get(routePath, (req, res) => {
    res.setHeader('Cache-Control', `public, max-age=${meta.maxAge}`);
    res.sendFile(path.join(__dirname, meta.file));
  });
}

app.use('/styles', express.static(path.join(__dirname, 'styles'), {
  maxAge: 0,
  setHeaders: (res) => { res.setHeader('Cache-Control', 'no-cache'); }
}));
app.use('/js', express.static(path.join(__dirname, 'js'), {
  maxAge: 0,
  setHeaders: (res) => { res.setHeader('Cache-Control', 'no-cache'); }
}));

app.get(['/', '/index.html'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('*', (req, res) => {
  const reqPath = req.path || '/';
  const hasExt = /\.[a-zA-Z0-9_-]+$/.test(reqPath);
  const acceptsHtml = typeof req.headers.accept === 'string' && req.headers.accept.includes('text/html');
  if (hasExt || !acceptsHtml) {
    return res.status(404).type('text/plain').send('Not Found');
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`StokCek server listening on http://${HOST}:${PORT}`);
});
