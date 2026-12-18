/**
 * Oferta Finder — servidor local OPCIONAL (Node.js 18+)
 *
 * O site funciona sem ele (GitHub Pages). Use este servidor só se quiser rodar
 * no seu computador com a busca passando por um backend, sem precisar do proxy.
 *
 *   node server.js
 *   ML_CLIENT_ID=... ML_CLIENT_SECRET=... node server.js   (recomendado)
 *   ML_ACCESS_TOKEN=APP_USR-... node server.js              (token manual)
 *
 * Depois acesse http://localhost:3000
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp'
};
const BLOCKED = new Set(['server.js', 'package.json']);

let token = process.env.ML_ACCESS_TOKEN || null;
let tokenExpiresAt = token ? Infinity : 0;

async function getToken() {
  if (token && Date.now() < tokenExpiresAt - 60_000) return token;
  const { ML_CLIENT_ID: id, ML_CLIENT_SECRET: secret } = process.env;
  if (!id || !secret) return token;
  const res = await fetch('https://api.mercadolibre.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret })
  });
  if (!res.ok) throw new Error(`Falha ao obter token do Mercado Livre (HTTP ${res.status}).`);
  const data = await res.json();
  token = data.access_token;
  tokenExpiresAt = Date.now() + (Number(data.expires_in) || 21600) * 1000;
  return token;
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function handleSearch(url, res) {
  const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
  if (q.length < 2) return sendJson(res, 400, { error: 'Digite pelo menos 2 caracteres.' });
  const api = new URL('https://api.mercadolibre.com/sites/MLB/search');
  api.searchParams.set('q', q);
  api.searchParams.set('offset', String(Math.max(0, Math.min(950, parseInt(url.searchParams.get('offset'), 10) || 0))));
  api.searchParams.set('limit', String(Math.max(1, Math.min(50, parseInt(url.searchParams.get('limit'), 10) || 50))));
  try {
    const t = await getToken();
    const headers = { Accept: 'application/json', 'User-Agent': 'OfertaFinder/2.0' };
    if (t) headers.Authorization = `Bearer ${t}`;
    const r = await fetch(api, { headers });
    const body = await r.text();
    if (!r.ok) {
      const hint = r.status === 401 || r.status === 403
        ? ' Configure ML_CLIENT_ID e ML_CLIENT_SECRET (ou ML_ACCESS_TOKEN) antes de iniciar o servidor.'
        : '';
      return sendJson(res, r.status === 429 ? 429 : 502, { error: `Mercado Livre respondeu HTTP ${r.status}.${hint}` });
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch (e) {
    sendJson(res, 502, { error: e.message });
  }
}

function serveStatic(url, res) {
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end('Bad request'); }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(ROOT, rel));
  const name = path.relative(ROOT, file);
  if (!file.startsWith(ROOT + path.sep) || name.split(path.sep).some(p => p.startsWith('.')) || BLOCKED.has(name)) {
    res.writeHead(404); return res.end('Não encontrado');
  }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(buf);
  });
}

http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/api/search') return handleSearch(url, res);
  serveStatic(url, res);
}).listen(PORT, () => {
  const auth = process.env.ML_CLIENT_ID ? 'client credentials' : process.env.ML_ACCESS_TOKEN ? 'token manual' : 'sem autenticação';
  console.log(`Oferta Finder em http://localhost:${PORT}  (${auth})`);
});
