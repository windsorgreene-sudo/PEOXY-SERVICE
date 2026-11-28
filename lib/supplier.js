'use strict';
// Client for the ProxyUniverse partner API (https://api.proxyuniverse.org/docs).
// The token is read only from the environment and is never logged or sent to the browser.
//
//   PROXYUNIVERSE_TOKEN   partner API key (Bearer uuid)            required
//   PU_INR_RATE           INR per 1 unit of the API's currency     required (check the currency in the Swagger docs)
//   PU_MARKUP_PCT         your margin on top of cost, default 25
//   PROXYUNIVERSE_URL     default https://api.proxyuniverse.org/v1

const BASE = (process.env.PROXYUNIVERSE_URL || 'https://api.proxyuniverse.org/v1').replace(/\/+$/, '');
const TOKEN = process.env.PROXYUNIVERSE_TOKEN || '';
const RATE = Number(process.env.PU_INR_RATE || 0);
const MARKUP = Number.isFinite(Number(process.env.PU_MARKUP_PCT)) && process.env.PU_MARKUP_PCT !== undefined && process.env.PU_MARKUP_PCT !== ''
  ? Number(process.env.PU_MARKUP_PCT) : 25;

class SupplierError extends Error {
  constructor(message, { status = 0, code = '', data = null, retryable = false, sample = '' } = {}) {
    super(message);
    this.status = status; this.code = code || message; this.data = data; this.retryable = retryable; this.sample = sample;
  }
}

const configured = () => !!TOKEN && RATE > 0;
const missingConfig = () => [!TOKEN && 'PROXYUNIVERSE_TOKEN', !(RATE > 0) && 'PU_INR_RATE'].filter(Boolean);

async function call(method, path, { body, idem, timeoutMs = 20000, auth = true } = {}) {
  if (auth && !TOKEN) throw new SupplierError('Supplier is not configured', { code: 'NOT_CONFIGURED' });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res, text;
  try {
    const headers = {};
    if (auth) headers.Authorization = 'Bearer ' + TOKEN;
    if (body) headers['Content-Type'] = 'application/json';
    if (idem) headers['Idempotency-Key'] = idem;
    res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ctrl.signal });
    text = await res.text();
  } catch {
    throw new SupplierError('Supplier unreachable', { code: 'NETWORK', retryable: true });
  } finally { clearTimeout(timer); }
  let j = null;
  try { j = JSON.parse(text); } catch { /* not json */ }
  if (!res.ok) {
    let code = j && j.error;
    if (code && typeof code === 'object') code = code.code || code.message;
    code = typeof code === 'string' && code ? code : 'HTTP_' + res.status;
    throw new SupplierError(code, { status: res.status, code, data: j && j.data, retryable: res.status >= 500 || res.status === 429 });
  }
  if (j === null) throw new SupplierError('Unexpected response from supplier', { code: 'BAD_RESPONSE', sample: String(text).slice(0, 200) });
  return j;
}

// Find the array inside a response, whether it is bare, under `data`, or under a named key.
function findArray(j, names) {
  if (Array.isArray(j)) return j;
  const holders = [j, j && j.data];
  for (const h of holders) {
    if (!h || typeof h !== 'object') continue;
    if (Array.isArray(h)) return h;
    for (const n of names) if (Array.isArray(h[n])) return h[n];
  }
  throw new SupplierError('Unexpected response from supplier', { code: 'BAD_RESPONSE', sample: JSON.stringify(j).slice(0, 200) });
}
const text = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? String(v.en || v.ru || v.zh || '') : v == null ? '' : String(v));

async function ping() { return call('GET', '/ping', { auth: false, timeoutMs: 8000 }); }
async function balance() { const j = await call('GET', '/balance', { timeoutMs: 8000 }); const b = j.data && typeof j.data === 'object' ? j.data : j; return Number(b.partnerBalance); }

async function categories() {
  return findArray(await call('GET', '/categories'), ['categories', 'items']).map((c) => ({
    id: Number(c.id), name: text(c.name), section: text(c.section), format: text(c.format), provider: text(c.provider), count: Number(c.count ?? 0),
  })).filter((c) => Number.isInteger(c.id));
}
async function subcategories(catId) {
  return findArray(await call('GET', `/categories/${encodeURIComponent(catId)}/subcategories`), ['subcategories', 'items']).map((s) => {
    const p = s.price;
    const final = Number(p && typeof p === 'object' ? p.final : p);
    return { id: Number(s.id), amount: s.amount ?? null, count: Number(s.count ?? 0), final };
  }).filter((s) => Number.isInteger(s.id) && Number.isFinite(s.final) && s.final > 0);
}
/** body: {subId, amount, code?, ipv4?, elusive?}. Same idem key + same body returns the first response. */
async function purchase(body, idem) {
  const j = await call('POST', '/purchase', { body, idem, timeoutMs: 25000 });
  const r = j.data && typeof j.data === 'object' && !Array.isArray(j.data) ? j.data : j;
  if (!Array.isArray(r.products)) throw new SupplierError('Unexpected response from supplier', { code: 'BAD_RESPONSE', sample: JSON.stringify(j).slice(0, 200) });
  return { operationId: String(r.operationId ?? ''), charge: Number(r.charge), products: r.products };
}

// ----- pricing -----
const costPaise = (final) => Math.round(final * RATE * 100);
// Sell price: cost plus markup, rounded UP to a whole rupee so we never round below margin.
const sellPaise = (final) => Math.ceil((costPaise(final) * (1 + MARKUP / 100)) / 100) * 100;

// ----- mapping to our categories -----
function mapCategory(c) {
  const t = `${c.name} ${c.section} ${c.format}`.toLowerCase();
  if (/vpn/.test(t)) return 'vpn';
  if (/socks/.test(t)) return 'socks5';
  if (/mobile|4g|5g|lte/.test(t)) return 'mobile';
  if (/resid/.test(t)) return 'residential';
  if (/isp|static/.test(t)) return 'isp';
  if (/datacent|data cent|\bdc\b|ipv4|ipv6|server/.test(t)) return 'datacenter';
  return 'other';
}

module.exports = { SupplierError, configured, missingConfig, ping, balance, categories, subcategories, purchase, costPaise, sellPaise, mapCategory, MARKUP, RATE, BASE };
