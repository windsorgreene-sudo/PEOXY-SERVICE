'use strict';
// Local / Docker server. On Vercel, static files come from public/ and /api/* runs api/[...path].js.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { handle, send, SITE_NAME, DEMO_MODE } = require('./lib/app');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png' };

function serveStatic(res, pathname) {
  const file = path.normalize(path.join(PUBLIC, pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    send(res, 200, data, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  });
}

const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return send(res, 400, 'Bad request'); }
  if (pathname === '/api' || pathname.startsWith('/api/')) return handle(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
  serveStatic(res, pathname);
});

if (require.main === module) {
  server.listen(PORT, () => console.log(`${SITE_NAME} running on http://localhost:${PORT}${DEMO_MODE ? '  [DEMO MODE: keys delivered without payment]' : ''}`));
}
module.exports = { server };
