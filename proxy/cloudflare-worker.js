/**
 * Oferta Finder — proxy para o Cloudflare Workers (plano gratuito)
 *
 * Por que existe: o GitHub Pages só hospeda arquivos estáticos e a busca do
 * Mercado Livre pode exigir um access token. Este Worker guarda as credenciais
 * do seu app do Mercado Livre em segredo, renova o token sozinho e repassa a
 * busca para o site — sem expor nada no navegador.
 *
 * Variáveis (Settings → Variables and Secrets do Worker):
 *   ML_CLIENT_ID      (secret)  App ID do seu aplicativo no Mercado Livre
 *   ML_CLIENT_SECRET  (secret)  Secret Key do aplicativo
 *   ALLOWED_ORIGIN    (texto)   Ex.: https://seunome.github.io  (use * só para testes)
 *
 * Uso: GET https://SEU-WORKER.workers.dev/?q=air+fryer&offset=0&limit=50
 */

let cachedToken = null;
let tokenExpiresAt = 0;

async function getToken(env) {
  if (cachedToken && Date.now() < tokenExpiresAt - 60_000) return cachedToken;
  if (!env.ML_CLIENT_ID || !env.ML_CLIENT_SECRET) return null; // tenta sem token

  const res = await fetch('https://api.mercadolibre.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: env.ML_CLIENT_ID,
      client_secret: env.ML_CLIENT_SECRET
    })
  });
  if (!res.ok) throw new Error(`Falha ao obter token do Mercado Livre (HTTP ${res.status}). Confira ML_CLIENT_ID e ML_CLIENT_SECRET.`);
  const data = await res.json();
  cachedToken = data.access_token;
  tokenExpiresAt = Date.now() + (Number(data.expires_in) || 21600) * 1000;
  return cachedToken;
}

function corsHeaders(request, env) {
  const allowed = (env.ALLOWED_ORIGIN || '*').split(',').map(s => s.trim());
  const origin = request.headers.get('Origin') || '';
  const allow = allowed.includes('*') ? '*' : allowed.includes(origin) ? origin : allowed[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Accept, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers }
  });
}

export default {
  async fetch(request, env, ctx) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return json({ error: 'Método não permitido.' }, 405, cors);

    const url = new URL(request.url);
    const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
    if (q.length < 2) return json({ error: 'Digite pelo menos 2 caracteres.' }, 400, cors);
    const offset = Math.max(0, Math.min(950, parseInt(url.searchParams.get('offset'), 10) || 0));
    const limit = Math.max(1, Math.min(50, parseInt(url.searchParams.get('limit'), 10) || 50));

    // Cache de 2 minutos por busca para economizar cota da API
    const cacheKey = new Request(`https://cache.oferta-finder/${encodeURIComponent(q.toLowerCase())}/${offset}/${limit}`);
    const cache = caches.default;
    const hit = await cache.match(cacheKey);
    if (hit) return new Response(hit.body, { status: 200, headers: { ...Object.fromEntries(hit.headers), ...cors, 'X-Cache': 'HIT' } });

    try {
      const token = await getToken(env);
      const api = new URL('https://api.mercadolibre.com/sites/MLB/search');
      api.searchParams.set('q', q);
      api.searchParams.set('offset', String(offset));
      api.searchParams.set('limit', String(limit));

      const headers = { Accept: 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      let res = await fetch(api, { headers });

      // Token pode ter sido revogado: renova uma vez e tenta de novo
      if ((res.status === 401 || res.status === 403) && token) {
        cachedToken = null;
        const fresh = await getToken(env);
        res = await fetch(api, { headers: { Accept: 'application/json', Authorization: `Bearer ${fresh}` } });
      }

      const body = await res.text();
      if (!res.ok) return json({ error: `Mercado Livre respondeu HTTP ${res.status}.`, detail: body.slice(0, 300) }, res.status === 429 ? 429 : 502, cors);

      const response = new Response(body, {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=120' }
      });
      ctx.waitUntil(cache.put(cacheKey, response.clone()));
      return new Response(response.body, { status: 200, headers: { ...Object.fromEntries(response.headers), ...cors, 'X-Cache': 'MISS' } });
    } catch (e) {
      return json({ error: e.message || 'Erro inesperado no proxy.' }, 502, cors);
    }
  }
};
