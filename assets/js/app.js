/* Oferta Finder — app estático (funciona no GitHub Pages, sem servidor) */
(() => {
  'use strict';

  // ---------- Constantes ----------
  const ML_SEARCH = 'https://api.mercadolibre.com/sites/MLB/search';
  const PAGE_SIZE = 50;
  const MAX_OFFSET = 1000; // limite de paginação da busca do Mercado Livre
  const TIMEOUT_MS = 15000;
  const DEFAULT_TEMPLATE = [
    '🔥 {titulo}',
    '',
    '💰 *{preco}*',
    '🏷️ De ~{preco_antigo}~ ({desconto} OFF)',
    '💳 {parcelas}',
    '🚚 {frete}',
    '',
    '👉 {link}'
  ].join('\n');
  const SOURCE_LABEL = {
    proxy: 'via proxy',
    local: 'via servidor local',
    token: 'com token',
    direct: 'busca pública',
    demo: 'DADOS DE EXEMPLO'
  };

  // ---------- Utilidades ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const money = v => BRL.format(Number(v) || 0);
  const isLocalHost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const isUrl = s => { try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:'; } catch { return false; } };

  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem('oferta-finder:' + key); return v === null ? fallback : JSON.parse(v); }
      catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem('oferta-finder:' + key, JSON.stringify(value)); } catch { /* armazenamento indisponível */ }
    }
  };

  // ---------- Estado ----------
  const cfg = Object.assign(
    { proxy: '', token: '', template: DEFAULT_TEMPLATE, commission: 8, sort: 'score' },
    store.get('config', {})
  );
  const links = store.get('links', {});
  let recent = store.get('history', []);

  const state = {
    query: '',
    products: [],
    offset: 0,
    total: 0,
    source: null,
    loading: false,
    controller: null
  };

  const saveConfig = () => store.set('config', cfg);
  const saveLinks = debounce(() => store.set('links', links), 300);

  // ---------- Normalização ----------
  function hiRes(url) {
    if (!url) return '';
    return String(url).replace(/^http:/, 'https:').replace(/-I\.(jpg|jpeg|webp|png)$/i, '-O.$1');
  }

  function normalize(x) {
    const price = Number(x.price) || 0;
    const original = Number(x.original_price) || 0;
    const sh = x.shipping || {};
    const seller = x.seller || {};
    const inst = x.installments;
    return {
      id: String(x.id),
      title: x.title || 'Anúncio sem título',
      price,
      original_price: original > price ? original : null,
      permalink: x.permalink || '',
      thumbnail: hiRes(x.thumbnail),
      thumbnail_fallback: String(x.thumbnail || '').replace(/^http:/, 'https:'),
      condition: x.condition,
      free_shipping: !!sh.free_shipping,
      full: sh.logistic_type === 'fulfillment',
      seller_id: seller.id,
      seller_nick: seller.nickname,
      power: seller.seller_reputation?.power_seller_status || seller.power_seller_status || seller.power_status || null,
      official_store: x.official_store_name || (x.official_store_id ? 'Loja oficial' : null),
      installments: inst && inst.quantity ? { quantity: inst.quantity, amount: inst.amount, rate: inst.rate } : null,
      available_quantity: x.available_quantity,
      demo: !!x.demo
    };
  }

  // ---------- Análise ----------
  function rate() { return Math.max(0, Math.min(50, Number(cfg.commission) || 0)) / 100; }

  function analyze(list) {
    const r = rate();
    const maxCommission = Math.max(0.01, ...list.map(p => p.price * r));
    return list.map(p => {
      const discount = p.original_price ? (p.original_price - p.price) / p.original_price * 100 : 0;
      const commission = p.price * r;
      // Índice 0–100: cada fator tem um peso máximo
      let score = 0;
      score += Math.min(30, discount);                                  // desconto real (até 30)
      score += 20 * Math.sqrt(commission / maxCommission);              // comissão relativa ao conjunto (até 20)
      score += p.free_shipping ? 15 : 0;                                // frete grátis
      score += p.full ? 10 : 0;                                         // entrega Full
      score += { platinum: 15, gold: 12, silver: 7 }[p.power] ?? 3;     // reputação do vendedor
      score += p.installments && p.installments.rate === 0 ? 5 : 0;     // parcelado sem juros
      score += p.official_store ? 5 : 0;                                // loja oficial
      return { ...p, discount, commission, score: Math.round(Math.min(100, score)) };
    });
  }

  function filtered(list) {
    const min = parseFloat($('#fMin').value);
    const max = parseFloat($('#fMax').value);
    return list.filter(p =>
      (!$('#fFree').checked || p.free_shipping) &&
      (!$('#fDiscount').checked || p.discount > 0) &&
      (!$('#fFull').checked || p.full) &&
      (!$('#fNew').checked || p.condition === 'new') &&
      (isNaN(min) || p.price >= min) &&
      (isNaN(max) || p.price <= max)
    );
  }

  const SORTERS = {
    score: (a, b) => b.score - a.score,
    discount: (a, b) => b.discount - a.discount,
    price: (a, b) => a.price - b.price,
    'price-desc': (a, b) => b.price - a.price,
    commission: (a, b) => b.commission - a.commission
  };

  function visibleProducts() {
    return filtered(analyze(state.products)).sort(SORTERS[cfg.sort] || SORTERS.score);
  }

  // ---------- Mensagem de divulgação ----------
  function buildMessage(p, link) {
    const vars = {
      titulo: p.title,
      preco: money(p.price),
      preco_antigo: p.original_price ? money(p.original_price) : '',
      desconto: p.discount ? Math.round(p.discount) + '%' : '',
      frete: p.free_shipping ? 'Frete grátis' : '',
      parcelas: p.installments ? `${p.installments.quantity}x de ${money(p.installments.amount)}${p.installments.rate === 0 ? ' sem juros' : ''}` : '',
      link
    };
    return (cfg.template || DEFAULT_TEMPLATE)
      .split('\n')
      .filter(line => !/\{(\w+)\}/.test(line) || [...line.matchAll(/\{(\w+)\}/g)].every(m => vars[m[1]] !== '' && vars[m[1]] != null))
      .map(line => line.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch {
      const ta = Object.assign(document.createElement('textarea'), { value: text });
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch { /* sem suporte */ }
      ta.remove(); return ok;
    }
  }

  // ---------- Renderização ----------
  function skeletons(n = 4) {
    return Array.from({ length: n }, () => '<div class="skeleton" aria-hidden="true"><div></div><div></div><div></div></div>').join('');
  }

  function emptyBox(title, text, icon = '') {
    const box = document.createElement('div');
    box.className = 'empty';
    box.innerHTML = (icon ? `<div class="empty-icon" aria-hidden="true">${icon}</div>` : '') + '<h3></h3><p></p>';
    $('h3', box).textContent = title;
    $('p', box).textContent = text;
    return box;
  }

  function tag(text, cls = '') {
    const s = document.createElement('span');
    s.className = 'tag ' + cls; s.textContent = text; return s;
  }

  function render() {
    const results = $('#results');
    const all = state.products;
    const arr = visibleProducts();

    $('#count').textContent = all.length === arr.length ? arr.length : `${arr.length}/${all.length}`;
    $('#freeCount').textContent = arr.filter(p => p.free_shipping).length;
    $('#discountCount').textContent = arr.filter(p => p.discount > 0).length;
    $('#bestCommission').textContent = money(Math.max(0, ...arr.map(p => p.commission)));
    $('#summary').classList.toggle('hidden', !all.length);
    $('#exportCsv').disabled = !arr.length;

    results.replaceChildren();
    if (!all.length) {
      results.appendChild(emptyBox('Nenhum anúncio encontrado', 'Tente outro termo de pesquisa.'));
      updateMore(); return;
    }
    if (!arr.length) {
      results.appendChild(emptyBox('Nenhum anúncio com esses filtros', 'Remova algum filtro para ver mais resultados.'));
      updateMore(); return;
    }

    const tpl = $('#cardTemplate');
    const pct = String(cfg.commission).replace('.', ',');
    const frag = document.createDocumentFragment();

    for (const p of arr) {
      const node = tpl.content.cloneNode(true);

      const imgLink = $('.product-image', node);
      const img = $('img', node);
      imgLink.href = p.permalink;
      img.alt = p.title;
      if (p.thumbnail) {
        img.src = p.thumbnail;
        img.onerror = () => {
          if (p.thumbnail_fallback && img.src !== p.thumbnail_fallback) img.src = p.thumbnail_fallback;
          else { img.remove(); imgLink.classList.add('no-img'); }
        };
      } else { img.remove(); imgLink.classList.add('no-img'); }

      const titleLink = $('.title a', node);
      titleLink.textContent = p.title;
      titleLink.href = p.permalink;

      $('.price', node).textContent = money(p.price);
      $('.old-price', node).textContent = p.original_price ? money(p.original_price) : '';
      const disc = $('.discount', node);
      if (p.discount >= 1) disc.textContent = `-${Math.round(p.discount)}%`; else disc.remove();

      const tags = $('.tags', node);
      if (p.demo) tags.appendChild(tag('DADOS DE EXEMPLO', 'demo'));
      if (p.free_shipping) tags.appendChild(tag('FRETE GRÁTIS'));
      if (p.full) tags.appendChild(tag('FULL'));
      if (p.discount >= 1) tags.appendChild(tag('DESCONTO', 'blue'));
      if (p.official_store) tags.appendChild(tag('LOJA OFICIAL', 'gold'));
      if (p.power) tags.appendChild(tag(`MERCADOLÍDER ${p.power.toUpperCase()}`, 'blue'));

      const cond = p.condition === 'new' ? 'Novo' : p.condition === 'used' ? 'Usado' : 'Condição não informada';
      const stock = p.available_quantity != null ? `${p.available_quantity} disponíveis` : null;
      const inst = p.installments ? `${p.installments.quantity}x de ${money(p.installments.amount)}${p.installments.rate === 0 ? ' sem juros' : ''}` : null;
      $('.details', node).textContent = [cond, stock, inst].filter(Boolean).join(' · ');
      $('.seller', node).textContent = `Vendedor: ${p.seller_nick || p.official_store || 'não informado'}`;

      $('.commission', node).textContent = money(p.commission);
      $('.commission-note', node).textContent = `Simulação de ${pct}% sobre o preço do anúncio`;
      $('.score b', node).textContent = `${p.score}/100`;
      $('.bar i', node).style.width = p.score + '%';
      $('.buy', node).href = p.permalink;

      const input = $('.affiliate-link', node);
      input.value = links[p.id] || '';
      input.classList.toggle('saved', !!links[p.id]);
      input.addEventListener('input', () => {
        const v = input.value.trim();
        if (v) links[p.id] = v; else delete links[p.id];
        input.classList.toggle('saved', !!v && isUrl(v));
        input.classList.toggle('invalid', !!v && !isUrl(v));
        saveLinks();
      });

      const getLink = () => {
        const v = input.value.trim();
        if (!v) { input.focus(); input.placeholder = 'Cole primeiro seu link oficial de afiliado'; toast('Cole seu link de afiliado antes de divulgar.'); return null; }
        if (!isUrl(v)) { input.focus(); input.classList.add('invalid'); toast('O link precisa começar com https://'); return null; }
        return v;
      };

      const copyBtn = $('.copy', node);
      copyBtn.addEventListener('click', async () => {
        const link = getLink(); if (!link) return;
        const ok = await copyText(buildMessage(p, link));
        toast(ok ? 'Mensagem copiada!' : 'Não foi possível copiar automaticamente.');
        if (ok) { copyBtn.textContent = 'Copiado!'; setTimeout(() => { copyBtn.textContent = 'Copiar mensagem'; }, 1600); }
      });
      $('.whats', node).addEventListener('click', () => {
        const link = getLink(); if (!link) return;
        window.open('https://wa.me/?text=' + encodeURIComponent(buildMessage(p, link)), '_blank', 'noopener');
      });

      frag.appendChild(node);
    }
    results.appendChild(frag);
    updateMore();
  }

  function updateMore() {
    const hasMore = !state.source?.startsWith('demo') && state.products.length > 0 &&
      state.offset + PAGE_SIZE < Math.min(state.total, MAX_OFFSET);
    $('#moreWrap').classList.toggle('hidden', !hasMore);
  }

  function setStatus(source) {
    const el = $('#status');
    el.classList.remove('warn', 'demo');
    if (source === 'demo') el.classList.add('demo');
    if (source === 'error') el.classList.add('warn');
    $('#statusText').textContent = source && source !== 'error'
      ? `MERCADO LIVRE · ${SOURCE_LABEL[source].toUpperCase()}`
      : source === 'error' ? 'MERCADO LIVRE · SEM CONEXÃO' : 'MERCADO LIVRE · BRASIL';
  }

  // ---------- Busca ----------
  function sources() {
    const list = [];
    if (cfg.proxy) list.push({ type: 'proxy', url: cfg.proxy });
    if (isLocalHost && location.protocol.startsWith('http')) list.push({ type: 'local', url: new URL('api/search', location.href).href });
    list.push({ type: cfg.token ? 'token' : 'direct', url: ML_SEARCH, token: cfg.token });
    return list;
  }

  async function fetchFrom(src, q, offset, outerSignal) {
    const url = new URL(src.url);
    url.searchParams.set('q', q);
    url.searchParams.set('offset', String(offset));
    url.searchParams.set('limit', String(PAGE_SIZE));

    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    outerSignal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(new DOMException('timeout', 'TimeoutError')), TIMEOUT_MS);

    const headers = { Accept: 'application/json' };
    if (src.token) headers.Authorization = 'Bearer ' + src.token;

    try {
      const res = await fetch(url, { headers, signal: ctrl.signal });
      let data = null;
      try { data = await res.json(); } catch { /* resposta não-JSON */ }
      if (!res.ok) {
        const err = new Error(data?.message || data?.error || `HTTP ${res.status}`);
        err.status = res.status; throw err;
      }
      if (!data || !Array.isArray(data.results)) throw new Error('Resposta inesperada da API.');
      return data;
    } catch (e) {
      if (outerSignal.aborted) throw new DOMException('aborted', 'AbortError');
      if (ctrl.signal.aborted) { const t = new Error('Tempo de resposta esgotado.'); t.status = 'timeout'; throw t; }
      throw e;
    } finally {
      clearTimeout(timer);
      outerSignal.removeEventListener('abort', onAbort);
    }
  }

  async function fetchPage(q, offset, signal) {
    const errors = [];
    for (const src of sources()) {
      try {
        const data = await fetchFrom(src, q, offset, signal);
        return { data, source: src.type };
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        errors.push({ type: src.type, status: e.status, message: e.message });
      }
    }
    const err = new Error('all-failed'); err.errors = errors; throw err;
  }

  function explain(errors) {
    const has = (type, pred) => errors.some(e => e.type === type && pred(e));
    const auth = s => s === 401 || s === 403;
    const parts = [];
    if (has('proxy', () => true)) {
      const e = errors.find(x => x.type === 'proxy');
      parts.push(`<b>Proxy:</b> não respondeu corretamente (${escapeHtml(e.message)}). Confira a URL nas configurações.`);
    }
    if (has('token', e => auth(e.status))) parts.push('<b>Token:</b> o Mercado Livre recusou o access token — provavelmente expirou (dura cerca de 6 horas). Gere um novo ou use um proxy.');
    else if (has('direct', e => auth(e.status))) parts.push('<b>O Mercado Livre exigiu autenticação</b> para a busca. Em sites estáticos (como o GitHub Pages) configure um <b>proxy gratuito</b> ou cole um <b>access token</b> nas configurações.');
    else if (has('direct', e => e.status === 429) || has('token', e => e.status === 429)) parts.push('<b>Muitas buscas seguidas.</b> O Mercado Livre limitou temporariamente as consultas. Aguarde um pouco e tente de novo.');
    else if (has('direct', e => e.status === 'timeout') || has('token', e => e.status === 'timeout')) parts.push('<b>O Mercado Livre demorou demais para responder.</b> Tente novamente.');
    else if (has('direct', e => !e.status) || has('token', e => !e.status)) parts.push('<b>Não foi possível falar com o Mercado Livre</b> a partir do navegador (conexão, bloqueio de rede ou CORS). Configure um proxy ou verifique sua internet.');
    else if (errors.length) parts.push(`<b>Erro:</b> ${escapeHtml(errors[errors.length - 1].message)}`);
    return parts.join('<br>');
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function showNotice(html, { info = false, actions = [] } = {}) {
    const n = $('#notice');
    n.className = 'notice' + (info ? ' info' : '');
    n.innerHTML = html + (actions.length ? '<div class="actions"></div>' : '');
    for (const a of actions) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = a.label; b.addEventListener('click', a.onClick);
      $('.actions', n).appendChild(b);
    }
  }
  const hideNotice = () => $('#notice').classList.add('hidden');

  function setLoading(on, more = false) {
    state.loading = on;
    const btn = $('#searchBtn');
    btn.disabled = on && !more;
    btn.innerHTML = on && !more ? 'Buscando...' : 'Buscar ofertas <b aria-hidden="true">→</b>';
    const lm = $('#loadMore');
    lm.disabled = on;
    lm.textContent = on && more ? 'Carregando...' : 'Carregar mais anúncios';
  }

  async function search(q, { more = false } = {}) {
    q = q.trim();
    if (q.length < 2) { toast('Digite pelo menos 2 caracteres.'); $('#query').focus(); return; }

    state.controller?.abort();
    const controller = new AbortController();
    state.controller = controller;

    if (!more) {
      state.query = q; state.products = []; state.offset = 0; state.total = 0;
      $('#query').value = q;
      $('#resultTitle').textContent = `Buscando: ${q}`;
      $('#resultMeta').textContent = 'Consultando anúncios disponíveis no Mercado Livre.';
      $('#results').innerHTML = skeletons();
      $('#summary').classList.add('hidden');
      $('#moreWrap').classList.add('hidden');
      updateUrl(q); remember(q);
    }
    hideNotice();
    setLoading(true, more);

    const offset = more ? state.offset + PAGE_SIZE : 0;
    try {
      const { data, source } = await fetchPage(q, offset, controller.signal);
      const seen = new Set(state.products.map(p => p.id));
      const fresh = data.results.map(normalize).filter(p => !seen.has(p.id));
      state.products = more ? state.products.concat(fresh) : fresh;
      state.offset = offset;
      state.total = data.paging?.total ?? state.products.length;
      state.source = source;
      setStatus(source);
      $('#resultTitle').textContent = `Ofertas para “${q}”`;
      $('#resultMeta').textContent = `${state.products.length} de ${state.total.toLocaleString('pt-BR')} anúncios carregados · ${SOURCE_LABEL[source]}`;
      render();
    } catch (e) {
      if (e.name === 'AbortError') return;
      setStatus('error');
      if (more) {
        toast('Não foi possível carregar mais anúncios.');
      } else {
        $('#resultTitle').textContent = 'Não foi possível carregar as ofertas';
        $('#resultMeta').textContent = 'Veja os detalhes abaixo.';
        $('#results').replaceChildren(emptyBox('Sem resultados por enquanto', 'Configure a conexão ou veja como a ferramenta funciona com dados de exemplo.', '⚠'));
      }
      showNotice(explain(e.errors || []), {
        actions: [
          { label: 'Abrir configurações', onClick: openSettings },
          { label: 'Tentar de novo', onClick: () => search(q, { more }) },
          ...(more ? [] : [{ label: 'Ver dados de exemplo', onClick: () => loadDemo(q) }])
        ]
      });
    } finally {
      if (state.controller === controller) setLoading(false);
    }
  }

  // ---------- Dados de exemplo (claramente identificados) ----------
  function loadDemo(q) {
    q = (q || state.query || 'Produto').trim();
    let seed = [...q].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const slug = encodeURIComponent(q.toLowerCase().replace(/\s+/g, '-'));
    const variants = ['Modelo Básico', 'Edição Pro', 'Kit Completo', 'Versão 2025', 'Premium', 'Compacto', 'Max', 'Plus', 'Original', 'Lite', 'Ultra', 'Essencial'];
    const powers = ['platinum', 'gold', 'silver', null];
    const base = 80 + rnd() * 900;
    state.products = variants.map((v, i) => {
      const price = Math.round(base * (0.6 + rnd() * 0.9)) + 0.9;
      const hasDisc = rnd() > 0.4;
      return normalize({
        id: 'DEMO' + i,
        title: `${q} ${v}`,
        price,
        original_price: hasDisc ? Math.round(price / (0.55 + rnd() * 0.4)) : null,
        permalink: `https://lista.mercadolivre.com.br/${slug}`,
        thumbnail: '',
        condition: rnd() > 0.1 ? 'new' : 'used',
        shipping: { free_shipping: rnd() > 0.35, logistic_type: rnd() > 0.5 ? 'fulfillment' : 'xd_drop_off' },
        seller: { nickname: 'LOJA EXEMPLO ' + (i + 1), power_seller_status: powers[Math.floor(rnd() * 4)] },
        installments: { quantity: [6, 10, 12][Math.floor(rnd() * 3)], amount: price / 10, rate: rnd() > 0.5 ? 0 : 1.99 },
        available_quantity: Math.floor(rnd() * 200) + 1,
        demo: true
      });
    }).map(p => p.installments ? { ...p, installments: { ...p.installments, amount: p.price / p.installments.quantity } } : p);
    state.query = q; state.offset = 0; state.total = state.products.length; state.source = 'demo';
    setStatus('demo');
    $('#resultTitle').textContent = `Exemplo para “${q}”`;
    $('#resultMeta').textContent = 'Dados fictícios para demonstrar a ferramenta — não são anúncios reais.';
    showNotice('<b>Você está vendo dados de exemplo.</b> Preços, vendedores e descontos são fictícios. Configure a conexão para pesquisar anúncios reais.', {
      info: true,
      actions: [{ label: 'Abrir configurações', onClick: openSettings }]
    });
    render();
  }

  // ---------- Histórico e URL ----------
  function remember(q) {
    recent = [q, ...recent.filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 6);
    store.set('history', recent);
    renderHistory();
  }

  function renderHistory() {
    const box = $('#history');
    box.replaceChildren();
    if (!recent.length) { box.classList.add('hidden'); return; }
    const label = document.createElement('span'); label.textContent = 'RECENTES';
    box.appendChild(label);
    for (const q of recent) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = q; b.addEventListener('click', () => search(q));
      box.appendChild(b);
    }
    box.classList.remove('hidden');
  }

  function updateUrl(q) {
    try {
      const u = new URL(location.href);
      u.searchParams.set('q', q);
      history.replaceState(null, '', u);
    } catch { /* ignore */ }
  }

  // ---------- CSV ----------
  function exportCsv() {
    const rows = visibleProducts();
    if (!rows.length) return;
    const head = ['id', 'titulo', 'preco', 'preco_antigo', 'desconto_pct', 'frete_gratis', 'full', 'vendedor', 'comissao_estimada', 'indice', 'link_anuncio', 'link_afiliado'];
    const cell = v => {
      const s = v == null ? '' : typeof v === 'number' ? String(Math.round(v * 100) / 100).replace('.', ',') : String(v);
      return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [head.join(';')].concat(rows.map(p => [
      p.id, p.title, p.price, p.original_price, Math.round(p.discount), p.free_shipping ? 'sim' : 'não', p.full ? 'sim' : 'não',
      p.seller_nick || '', p.commission, p.score, p.permalink, links[p.id] || ''
    ].map(cell).join(';')));
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(blob),
      download: `ofertas-${state.query.toLowerCase().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'busca'}.csv`
    });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`${rows.length} anúncios exportados.`);
  }

  // ---------- Configurações ----------
  const dialog = $('#settings');

  function openSettings() {
    $('#cfgProxy').value = cfg.proxy;
    $('#cfgToken').value = cfg.token;
    $('#cfgTemplate').value = cfg.template;
    updateSavedCount();
    dialog.returnValue = '';
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  }
  function updateSavedCount() {
    const n = Object.keys(links).length;
    $('#savedLinksCount').textContent = n === 0 ? 'Nenhum link de afiliado salvo neste navegador.'
      : n === 1 ? '1 link de afiliado salvo neste navegador.'
      : `${n} links de afiliado salvos neste navegador.`;
  }
  const closeSettings = v => (typeof dialog.close === 'function' ? dialog.close(v) : dialog.removeAttribute('open'));

  $('#settingsForm').addEventListener('submit', e => {
    const proxy = $('#cfgProxy').value.trim().replace(/\/+$/, '');
    if (proxy && !isUrl(proxy)) { e.preventDefault(); $('#cfgProxy').focus(); toast('A URL do proxy não é válida.'); return; }
    cfg.proxy = proxy;
    cfg.token = $('#cfgToken').value.trim().replace(/^Bearer\s+/i, '');
    cfg.template = $('#cfgTemplate').value.trim() || DEFAULT_TEMPLATE;
    saveConfig();
    toast('Configurações salvas.');
    if (state.query && (state.source === 'demo' || !state.products.length)) setTimeout(() => search(state.query), 50);
  });
  $$('#settings [data-close]').forEach(b => b.addEventListener('click', () => closeSettings('cancel')));
  $('#resetTemplate').addEventListener('click', () => { $('#cfgTemplate').value = DEFAULT_TEMPLATE; });
  $('#clearLinks').addEventListener('click', e => {
    const b = e.currentTarget;
    if (b.dataset.armed) {
      for (const k of Object.keys(links)) delete links[k];
      store.set('links', links);
      updateSavedCount();
      b.textContent = 'Apagar links salvos'; delete b.dataset.armed;
      render(); toast('Links apagados.');
    } else {
      b.dataset.armed = '1'; b.textContent = 'Clique de novo para confirmar';
      setTimeout(() => { if (b.dataset.armed) { delete b.dataset.armed; b.textContent = 'Apagar links salvos'; } }, 3000);
    }
  });

  // ---------- Toast ----------
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  // ---------- Eventos ----------
  $('#searchForm').addEventListener('submit', e => { e.preventDefault(); search($('#query').value); });
  $$('[data-q]').forEach(b => b.addEventListener('click', () => search(b.dataset.q)));
  $('#openSettings').addEventListener('click', openSettings);
  $('#loadMore').addEventListener('click', () => search(state.query, { more: true }));
  $('#exportCsv').addEventListener('click', exportCsv);

  $('#sort').value = cfg.sort;
  $('#sort').addEventListener('change', e => { cfg.sort = e.target.value; saveConfig(); if (state.products.length) render(); });

  $('#commission').value = cfg.commission;
  $('#commission').addEventListener('input', debounce(e => {
    const v = parseFloat(String(e.target.value).replace(',', '.'));
    if (isNaN(v)) return;
    cfg.commission = Math.max(0, Math.min(50, v)); saveConfig();
    if (state.products.length) render();
  }, 200));

  const rerender = () => { if (state.products.length) render(); };
  ['#fFree', '#fDiscount', '#fFull', '#fNew'].forEach(id => $(id).addEventListener('change', rerender));
  ['#fMin', '#fMax'].forEach(id => $(id).addEventListener('input', debounce(rerender, 300)));

  // ---------- Início ----------
  renderHistory();
  const initial = new URLSearchParams(location.search).get('q');
  if (initial) search(initial);
  else if (new URLSearchParams(location.search).has('demo')) loadDemo('Air fryer');

  // Exposto para testes no console
  window.OfertaFinder = { state, cfg, loadDemo, buildMessage };
})();
