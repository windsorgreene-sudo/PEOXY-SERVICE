'use strict';
const crypto = require('node:crypto');
const { query, batch, migrate } = require('./db');
const sup = require('./supplier');

// ---------- config ----------
const SITE_NAME = process.env.SITE_NAME || 'Keyport';
const PAYMENT_INSTRUCTIONS =
  process.env.PAYMENT_INSTRUCTIONS || 'Pay via UPI to yourname@upi, then enter the transaction ID (UTR).';
const COMMISSION_PCT = Math.min(50, Math.max(0, Number(process.env.COMMISSION_PCT ?? 10)));
const SELLERS_ENABLED = process.env.SELLERS_ENABLED === '1'; // third-party seller shops. Off = single-vendor store.
const DEMO_MODE = process.env.DEMO_MODE === '1'; // free demo funds + auto-approved sellers. Testing only.
const ON_VERCEL = !!process.env.VERCEL;
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || ON_VERCEL;
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1' || process.env.NODE_ENV === 'production' || ON_VERCEL;
const SESSION_DAYS = 14;
const MIN_DEPOSIT = 10000;    // paise
const MIN_WITHDRAW = 10000;   // paise
const DISPUTE_DAYS = 7;
const CATEGORIES = {
  residential: 'Residential', datacenter: 'Datacenter', mobile: 'Mobile', isp: 'ISP / Static', socks5: 'SOCKS5', vpn: 'VPN', other: 'Other',
};
const RATE_LIMITS = { auth: 10, buy: 30, dispute: 10 };

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------- helpers ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return salt.toString('hex') + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function verifyPassword(pw, stored) {
  if (!stored || stored.startsWith('disabled')) return false;
  const [s, h] = stored.split(':');
  const calc = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64);
  const real = Buffer.from(h, 'hex');
  return calc.length === real.length && crypto.timingSafeEqual(calc, real);
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const rid = () => crypto.randomBytes(12).toString('hex');
const rupees = (paise) => '₹' + (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
function iso(v) {
  let s = String(v).replace(' ', 'T');
  if (/[+-]\d\d$/.test(s)) s += ':00';
  else if (!/(Z|[+-]\d\d:\d\d)$/.test(s)) s += 'Z';
  const d = new Date(s);
  return isNaN(d) ? String(v) : d.toISOString();
}
const str = (v, max, field, optional = false) => {
  if (typeof v !== 'string' || !v.trim()) {
    if (optional) return '';
    throw new HttpError(400, `${field} is required`);
  }
  const t = v.trim();
  if (t.length > max) throw new HttpError(400, `${field} is too long`);
  return t;
};
const toPaise = (v, min = 100, max = 100000000) => {
  const n = Math.round(Number(v) * 100);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `Amount must be between ${min / 100} and ${(max / 100).toLocaleString('en-IN')}`);
  return n;
};
const int = (v, field, min, max) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${field} must be a whole number from ${min} to ${max}`);
  return n;
};
const sidFrom = (req) => (/(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '') || [])[1];

function setCookie(res, value, maxAge) {
  res.setHeader('Set-Cookie',
    `sid=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${COOKIE_SECURE ? '; Secure' : ''}`);
}
async function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const maxAge = SESSION_DAYS * 86400;
  await query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)',
    [sha(token), userId, Math.floor(Date.now() / 1000) + maxAge]);
  setCookie(res, token, maxAge);
}
const publicUser = (r) => ({
  id: Number(r.id), email: r.email, name: r.name, isAdmin: Number(r.is_admin) === 1,
  sellerStatus: r.seller_status, shopName: r.shop_name, balance: Number(r.balance), sellerBalance: Number(r.seller_balance),
});
async function getUser(req) {
  const sid = sidFrom(req);
  if (!sid) return null;
  const [row] = await query(`SELECT u.id,u.email,u.name,u.is_admin,u.seller_status,u.shop_name,u.balance,u.seller_balance,s.expires_at
    FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1`, [sha(sid)]);
  if (!row) return null;
  if (Number(row.expires_at) < Date.now() / 1000) {
    await query('DELETE FROM sessions WHERE token_hash=$1', [sha(sid)]);
    return null;
  }
  return publicUser(row);
}

// Per-instance rate limit (best effort on serverless).
const hits = new Map();
function rateLimit(req, key, windowMs = 60000) {
  const max = RATE_LIMITS[key] || 10;
  const ip = TRUST_PROXY
    ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress
    : req.socket.remoteAddress;
  const k = key + '|' + ip;
  const now = Date.now();
  if (hits.size > 5000) for (const [kk, v] of hits) if (v.reset < now) hits.delete(kk);
  const rec = hits.get(k);
  if (!rec || rec.reset < now) { hits.set(k, { n: 1, reset: now + windowMs }); return; }
  if (++rec.n > max) throw new HttpError(429, 'Too many requests. Try again in a minute.');
}

// ---------- starter catalog ----------
async function insertCatalog() {
  const catalog = require('./catalog');
  let created = 0;
  for (const [category, provider, title, description, price] of catalog) {
    const r = await query(`INSERT INTO listings(seller_id,title,category,description,price_paise,provider)
      SELECT CAST($1 AS INTEGER), CAST($2 AS TEXT), CAST($3 AS TEXT), CAST($4 AS TEXT), CAST($5 AS INTEGER), CAST($6 AS TEXT)
      WHERE NOT EXISTS (SELECT 1 FROM listings WHERE LOWER(title)=LOWER($2) AND status<>'removed') RETURNING id`,
      [houseId, title, category, description, price * 100, provider]);
    created += r.length;
  }
  return { created, skipped: catalog.length - created };
}

// ---------- init (schema, admin, house account), once per instance ----------
let ready = null;
let houseId = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await migrate();
      // "House" seller owns every listing imported from the supplier API. It cannot log in.
      const houseEmail = 'house@platform.invalid';
      let [h] = await query('SELECT id FROM users WHERE email=$1', [houseEmail]);
      if (!h) {
        await query(`INSERT INTO users(email,name,pass_hash,seller_status,shop_name,bio) VALUES($1,'House','disabled:disabled','approved',$2,$3) ON CONFLICT (email) DO NOTHING`,
          [houseEmail, SITE_NAME, 'Sold and supported directly by ' + SITE_NAME + '.']);
        [h] = await query('SELECT id FROM users WHERE email=$1', [houseEmail]);
      }
      houseId = Number(h.id);
      await query("UPDATE users SET shop_name=$1 WHERE id=$2 AND shop_name<>$1", [SITE_NAME, houseId]);
      // Brand-new store: create the starter catalog so the shop is not empty. Disable with AUTO_CATALOG=0.
      if (process.env.AUTO_CATALOG !== '0') {
        const [{ n }] = await query('SELECT COUNT(*) AS n FROM listings');
        if (Number(n) === 0) await insertCatalog();
      }
      const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
      const pw = process.env.ADMIN_PASSWORD || '';
      if (!email || !pw) { console.warn('ADMIN_EMAIL / ADMIN_PASSWORD not set: no admin account will be created.'); return; }
      if (pw.length < 8) { console.warn('ADMIN_PASSWORD must be at least 8 characters.'); return; }
      const [ex] = await query('SELECT id FROM users WHERE email=$1', [email]);
      if (ex) await query('UPDATE users SET is_admin=1 WHERE id=$1', [ex.id]);
      else await query('INSERT INTO users(email,name,pass_hash,is_admin) VALUES($1,$2,$3,1) ON CONFLICT (email) DO NOTHING',
        [email, 'Admin', hashPassword(pw)]);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

// ---------- shared SQL ----------
const STOCK = `(CASE WHEN l.supplier_sub_id IS NULL THEN (SELECT COUNT(*) FROM keys k WHERE k.listing_id=l.id AND k.order_id IS NULL) ELSE l.ext_stock END)`;
// The published catalogue: what customers can see. Home counts, Browse results and summaries all start from this.
const PUBLISHED = "l.status='active'";
/** Builds the WHERE clause for catalogue filters (category, provider, seller, text). Stock is NOT part of it. */
function catalogFilter(q) {
  const where = [PUBLISHED]; const params = [];
  const cat = q.get('cat');
  if (cat && CATEGORIES[cat]) { params.push(cat); where.push(`l.category=$${params.length}`); }
  const provider = (q.get('provider') || '').slice(0, 60);
  if (provider) { params.push(provider); where.push(`l.provider=$${params.length}`); }
  const seller = Number(q.get('seller'));
  if (Number.isInteger(seller) && seller > 0) { params.push(seller); where.push(`l.seller_id=$${params.length}`); }
  const text = (q.get('q') || '').trim().slice(0, 60).toLowerCase();
  if (text) {
    params.push('%' + text.replace(/[\\%_]/g, (c) => '\\' + c) + '%');
    where.push(`(LOWER(l.title) LIKE $${params.length} ESCAPE '\\' OR LOWER(l.description) LIKE $${params.length} ESCAPE '\\' OR LOWER(l.provider) LIKE $${params.length} ESCAPE '\\')`);
  }
  return { where, params };
}
// plans = published plans; available = plans with stock > 0 (purchasable now); units = keys/IPs in stock
const COUNTS = `COUNT(*) AS plans, COALESCE(SUM(CASE WHEN ${STOCK} > 0 THEN 1 ELSE 0 END),0) AS available, COALESCE(SUM(${STOCK}),0) AS units`;
const toCounts = (r) => ({ plans: Number(r.plans), available: Number(r.available), units: Number(r.units) });

const LISTING_SELECT = `SELECT l.id,l.title,l.category,l.description,l.price_paise,l.status,l.provider,l.created_at,
  (CASE WHEN l.supplier_sub_id IS NULL THEN 0 ELSE 1 END) AS official,
  (CASE WHEN l.image IS NULL THEN 0 ELSE l.image_v END) AS image_v,
  u.id AS seller_id, u.shop_name AS seller,
  ${STOCK} AS stock,
  (SELECT COALESCE(SUM(o.qty),0) FROM orders o WHERE o.listing_id=l.id AND o.status='completed') AS sold,
  (SELECT ROUND(AVG(r.rating),1) FROM reviews r WHERE r.listing_id=l.id) AS rating,
  (SELECT COUNT(*) FROM reviews r WHERE r.listing_id=l.id) AS reviews
  FROM listings l JOIN users u ON u.id=l.seller_id`;
const fixListing = (r) => ({ ...r, official: Number(r.official) === 1, created_at: iso(r.created_at), rating: r.rating === null ? null : Number(r.rating) });

async function orderRowsFor(where, params, withItems) {
  const rows = await query(`SELECT o.id,o.ref,o.qty,o.total_paise,o.fee_paise,o.status,o.created_at,o.listing_id,
      l.title AS listing, l.category, l.provider, s.shop_name AS seller, b.name AS buyer,
      (SELECT r.rating FROM reviews r WHERE r.order_id=o.id) AS my_rating,
      (SELECT d.status FROM disputes d WHERE d.order_id=o.id) AS dispute
    FROM orders o JOIN listings l ON l.id=o.listing_id JOIN users s ON s.id=o.seller_id JOIN users b ON b.id=o.buyer_id
    ${where} ORDER BY o.id DESC LIMIT 200`, params);
  const items = new Map();
  const push = (id, it) => { if (!items.has(id)) items.set(id, []); items.get(id).push(it); };
  if (withItems && rows.length) {
    const ids = rows.map((r) => r.id);
    const ph = ids.map((_, i) => '$' + (i + 1)).join(',');
    for (const k of await query(`SELECT order_id, code FROM keys WHERE order_id IN (${ph}) ORDER BY id`, ids)) push(k.order_id, { code: k.code, extra: '', endDate: '' });
    for (const d of await query(`SELECT order_id, code, extra, end_date FROM deliveries WHERE order_id IN (${ph}) ORDER BY id`, ids)) push(d.order_id, { code: d.code, extra: d.extra, endDate: d.end_date });
  }
  return rows.map((r) => ({ ...r, created_at: iso(r.created_at), items: items.get(r.id) || [] }));
}

const requireSeller = (u) => { if (u.sellerStatus !== 'approved') throw new HttpError(403, 'Seller account required'); };
async function ownListing(user, id) {
  const [l] = await query('SELECT id,seller_id,status FROM listings WHERE id=$1', [id]);
  if (!l) throw new HttpError(404, 'Listing not found');
  if (l.seller_id !== user.id && !user.isAdmin) throw new HttpError(403, 'Not your listing');
  return l;
}

// ---------- supplier fulfilment ----------
const SUPPLIER_MESSAGES = {
  SUB_ALREADY_SOLD: 'Someone just bought the last one. You were not charged.',
  PIA_NO_FREE_ACCOUNT: 'No free account is available right now. You were not charged.',
  FREE_VPN_ALREADY_USED: 'The free plan was already used on this account. You were not charged.',
  IPV4_ITEM_REQUIRED: 'This plan needs extra options (country and type). Fill in "Plan options" and try again. You were not charged.',
  COUNTRY_NOT_AVAILABLE: 'That country is not available for this plan. You were not charged.',
  VALIDATION_ERROR: 'The supplier rejected the quantity or options you chose. You were not charged.',
  WRONG_AMOUNT: 'The supplier rejected the quantity you chose. You were not charged.',
};
const supplierMessage = (code) => SUPPLIER_MESSAGES[code] || 'This item is temporarily unavailable. You were not charged.';

function cleanOptions(o) {
  if (!o || typeof o !== 'object') return {};
  const out = {};
  if (o.code !== undefined && o.code !== '') {
    if (typeof o.code !== 'string' || o.code.trim().length < 2 || o.code.trim().length > 3) throw new HttpError(400, 'Country code must be 2 or 3 letters');
    out.code = o.code.trim();
  }
  if (o.ipv4 && typeof o.ipv4 === 'object' && (o.ipv4.countryId || o.ipv4.type)) {
    const countryId = int(o.ipv4.countryId, 'Country ID', 1, 100000);
    const type = str(o.ipv4.type, 20, 'IPv4 type');
    out.ipv4 = { countryId, type };
    if (o.ipv4.trafficGb !== undefined && o.ipv4.trafficGb !== '') {
      const t = Number(o.ipv4.trafficGb);
      if (!Number.isFinite(t) || t <= 0 || t > 100000) throw new HttpError(400, 'Traffic must be a positive number');
      out.ipv4.trafficGb = t;
    }
  }
  if (o.elusive && typeof o.elusive === 'object' && o.elusive.proxyId) out.elusive = { proxyId: int(o.elusive.proxyId, 'Proxy ID', 1, 2147483647) };
  return out;
}

async function refundOrder(o, code) {
  const note = `${code}|${rid()}`;
  await batch([
    { sql: "UPDATE orders SET status='failed', note=$2 WHERE ref=$1 AND status IN ('processing','review')", params: [o.ref, note] },
    { sql: `UPDATE users SET balance=balance+(SELECT total_paise FROM orders WHERE ref=$1 AND status='failed' AND note=$2)
            WHERE id=(SELECT buyer_id FROM orders WHERE ref=$1 AND status='failed' AND note=$2)`, params: [o.ref, note] },
  ]);
}

async function completeOrder(o, r) {
  const stmts = r.products.map((p) => {
    const hasKey = p && p.key !== undefined && p.key !== null;
    const extra = p && p.payload !== undefined && p.payload !== null ? (typeof p.payload === 'string' ? p.payload : JSON.stringify(p.payload)) : (hasKey ? '' : JSON.stringify(p));
    return {
      sql: `INSERT INTO deliveries(order_id,code,extra,end_date) SELECT CAST($1 AS INTEGER), CAST($2 AS TEXT), CAST($3 AS TEXT), CAST($4 AS TEXT)
            WHERE EXISTS (SELECT 1 FROM orders WHERE id=$1 AND status IN ('processing','review'))`,
      params: [o.id, hasKey ? String(p.key) : '', extra.slice(0, 4000), p && p.endDate ? String(p.endDate).slice(0, 40) : ''],
    };
  });
  stmts.push({ sql: "UPDATE orders SET status='completed', op_id=$2, note='' WHERE id=$1 AND status IN ('processing','review')", params: [o.id, r.operationId] });
  stmts.push({ sql: 'UPDATE listings SET ext_stock=(CASE WHEN ext_stock>$2 THEN ext_stock-$2 ELSE 0 END) WHERE id=$1', params: [o.listing_id, o.qty] });
  await batch(stmts);
}

/** Calls the supplier for an order that already holds the buyer's money. Safe to call again (idempotency key = order ref). */
async function fulfil(o, attempt = 1) {
  let r;
  try {
    r = await sup.purchase(JSON.parse(o.req), o.ref);
  } catch (e) {
    if (!(e instanceof sup.SupplierError)) throw e;
    const definitive = !e.retryable && e.code !== 'IDEMPOTENCY_CONFLICT' && e.code !== 'BAD_RESPONSE';
    console.error('supplier purchase', o.ref, e.code, e.status);
    if (definitive) { await refundOrder(o, e.code); return { state: 'failed', message: supplierMessage(e.code), code: e.code }; }
    if (e.retryable && attempt < 2) return fulfil(o, attempt + 1);
    await query("UPDATE orders SET status='review', note=$2 WHERE ref=$1 AND status='processing'", [o.ref, e.code]);
    return { state: 'review', message: 'Your order is being confirmed with the supplier. The key will appear in Orders shortly, or your money will be refunded.', code: e.code };
  }
  if (!r.products.length) {
    await query("UPDATE orders SET status='review', note='EMPTY_RESPONSE' WHERE ref=$1 AND status='processing'", [o.ref]);
    return { state: 'review', message: 'Your order is being confirmed with the supplier. The key will appear in Orders shortly, or your money will be refunded.', code: 'EMPTY_RESPONSE' };
  }
  await completeOrder(o, r);
  return { state: 'completed' };
}

async function purchaseSupplier(ctx, l, qty) {
  if (!sup.configured()) throw new HttpError(503, 'This item is temporarily unavailable.');
  const opts = cleanOptions(ctx.body.options);
  let subs;
  try { subs = await sup.subcategories(l.supplier_cat_id); }
  catch (e) { console.error('supplier lookup', e.code); throw new HttpError(503, 'The supplier is unreachable right now. You were not charged. Try again shortly.'); }
  const sub = subs.find((s) => s.id === l.supplier_sub_id);
  if (!sub || sub.count < qty) {
    await query('UPDATE listings SET ext_stock=$1 WHERE id=$2', [sub ? sub.count : 0, l.id]);
    throw new HttpError(409, sub && sub.count ? `Only ${sub.count} available right now` : 'Out of stock');
  }
  const unit = sup.sellPaise(sub.final);
  await query('UPDATE listings SET price_paise=$1, cost_paise=$2, ext_stock=$3 WHERE id=$4', [unit, sup.costPaise(sub.final), sub.count, l.id]);
  if (unit > l.price_paise) throw new HttpError(409, `The price changed to ${rupees(unit)}. Reload the page and confirm.`);
  const total = unit * qty;
  if (ctx.user.balance < total) throw new HttpError(402, 'Not enough wallet balance. Add funds first.');
  const ref = rid();
  const req = JSON.stringify({ subId: l.supplier_sub_id, amount: qty, ...opts });
  try {
    await batch([
      { sql: 'UPDATE users SET balance=balance-$1, last_ref=$2 WHERE id=$3 AND balance>=$1', params: [total, ref, ctx.user.id] },
      { sql: 'INSERT INTO guard(x) SELECT NULL WHERE NOT EXISTS (SELECT 1 FROM users WHERE id=$1 AND last_ref=$2)', params: [ctx.user.id, ref] },
      { sql: `INSERT INTO orders(ref,buyer_id,listing_id,seller_id,qty,total_paise,fee_paise,status,cost_paise,req) VALUES($1,$2,$3,$4,$5,$6,0,'processing',$7,$8)`,
        params: [ref, ctx.user.id, l.id, l.seller_id, qty, total, sup.costPaise(sub.final) * qty, req] },
    ]);
  } catch (e) { console.error('reserve failed', e.message); throw new HttpError(409, 'Could not place the order. You were not charged. Try again.'); }
  const [o] = await query('SELECT id,ref,listing_id,qty,req FROM orders WHERE ref=$1', [ref]);
  const result = await fulfil(o);
  if (result.state === 'failed') throw new HttpError(409, result.message);
  return { orderId: o.id, status: result.state, message: result.message || '' };
}

// ---------- routes ----------
const routes = [];
const route = (method, pattern, opts, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
  routes.push({ method, re, keys, opts, handler });
};

route('GET', '/api/config', {}, async () => ({
  siteName: SITE_NAME, paymentInstructions: PAYMENT_INSTRUCTIONS, demoMode: DEMO_MODE, commissionPct: COMMISSION_PCT,
  categories: CATEGORIES, minDeposit: MIN_DEPOSIT, minWithdraw: MIN_WITHDRAW, disputeDays: DISPUTE_DAYS, sellersEnabled: SELLERS_ENABLED,
}));

route('GET', '/api/health', {}, async () => { await query('SELECT 1 AS ok'); return { ok: true, time: new Date().toISOString() }; });

route('GET', '/api/public-stats', {}, async () => {
  const one = async (sql) => Number((await query(sql))[0].v);
  return {
    listings: await one("SELECT COUNT(*) AS v FROM listings WHERE status='active'"),
    sellers: await one("SELECT COUNT(*) AS v FROM users WHERE seller_status='approved' AND email<>'house@platform.invalid'"),
    keysSold: await one("SELECT COALESCE(SUM(qty),0) AS v FROM orders WHERE status='completed'"),
    inStock: await one(`SELECT COALESCE(SUM(${STOCK}),0) AS v FROM listings l WHERE l.status='active'`),
    providers: await one("SELECT COUNT(DISTINCT provider) AS v FROM listings WHERE status='active' AND provider<>''"),
  };
});

// One call for the homepage: per-category counts from the same published catalogue Browse uses.
route('GET', '/api/catalog-summary', {}, async () => {
  const rows = await query(`SELECT l.category AS category, ${COUNTS} FROM listings l WHERE ${PUBLISHED} GROUP BY l.category`);
  const byCat = {}; for (const k of Object.keys(CATEGORIES)) byCat[k] = { plans: 0, available: 0, units: 0 };
  for (const r of rows) if (byCat[r.category]) byCat[r.category] = toCounts(r);
  const [tot] = await query(`SELECT ${COUNTS} FROM listings l WHERE ${PUBLISHED}`);
  const [sales] = await query("SELECT COUNT(*) AS orders, COALESCE(SUM(qty),0) AS units FROM orders WHERE status='completed'");
  const [prov] = await query(`SELECT COUNT(DISTINCT l.provider) AS n FROM listings l WHERE ${PUBLISHED} AND l.provider<>''`);
  return { categories: byCat, totals: toCounts(tot), providers: Number(prov.n), completedOrders: Number(sales.orders), keysDelivered: Number(sales.units) };
});

route('GET', '/api/providers', {}, async () => ({
  providers: await query(`SELECT provider, COUNT(*) AS listings, MIN(price_paise) AS from_paise FROM listings
    WHERE status='active' AND provider<>'' GROUP BY provider ORDER BY COUNT(*) DESC, provider LIMIT 30`),
}));

route('GET', '/api/me', {}, async (ctx) => ({ user: ctx.user }));

// ----- auth -----
route('POST', '/api/signup', { rl: 'auth' }, async (ctx, res) => {
  const email = str(ctx.body.email, 254, 'Email').toLowerCase();
  const name = str(ctx.body.name, 80, 'Name');
  const pw = typeof ctx.body.password === 'string' ? ctx.body.password : '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Enter a valid email');
  if (pw.length < 8 || pw.length > 200) throw new HttpError(400, 'Password must be 8+ characters');
  const [u] = await query('INSERT INTO users(email,name,pass_hash) VALUES($1,$2,$3) ON CONFLICT (email) DO NOTHING RETURNING id',
    [email, name, hashPassword(pw)]);
  if (!u) throw new HttpError(409, 'Email already registered');
  await createSession(res, u.id);
  return { ok: true };
});
route('POST', '/api/login', { rl: 'auth' }, async (ctx, res) => {
  const email = str(ctx.body.email, 254, 'Email').toLowerCase();
  const pw = typeof ctx.body.password === 'string' ? ctx.body.password : '';
  const [u] = await query('SELECT id,pass_hash FROM users WHERE email=$1', [email]);
  if (!u || !verifyPassword(pw, u.pass_hash)) throw new HttpError(401, 'Wrong email or password');
  await createSession(res, u.id);
  return { ok: true };
});
route('POST', '/api/logout', {}, async (ctx, res) => {
  const sid = sidFrom(ctx.req);
  if (sid) await query('DELETE FROM sessions WHERE token_hash=$1', [sha(sid)]);
  setCookie(res, '', 0);
  return { ok: true };
});
route('POST', '/api/account/password', { auth: true, rl: 'auth' }, async (ctx, res) => {
  const cur = typeof ctx.body.current === 'string' ? ctx.body.current : '';
  const next = typeof ctx.body.next === 'string' ? ctx.body.next : '';
  if (next.length < 8 || next.length > 200) throw new HttpError(400, 'New password must be 8+ characters');
  const [u] = await query('SELECT pass_hash FROM users WHERE id=$1', [ctx.user.id]);
  if (!verifyPassword(cur, u.pass_hash)) throw new HttpError(401, 'Current password is wrong');
  await query('UPDATE users SET pass_hash=$1 WHERE id=$2', [hashPassword(next), ctx.user.id]);
  await query('DELETE FROM sessions WHERE user_id=$1', [ctx.user.id]); // sign out everywhere, then sign this device back in
  await createSession(res, ctx.user.id);
  return { ok: true };
});

// ----- public catalogue -----
route('GET', '/api/listings', {}, async (ctx) => {
  const q = ctx.url.searchParams;
  const { where, params } = catalogFilter(q);
  const [tot] = await query(`SELECT ${COUNTS} FROM listings l WHERE ${where.join(' AND ')}`, params);
  if (q.get('instock') === '1') where.push(`${STOCK} > 0`);
  const order = {
    newest: 'l.id DESC', price_asc: 'l.price_paise ASC', price_desc: 'l.price_paise DESC',
    popular: 'sold DESC, l.id DESC', rating: 'COALESCE((SELECT AVG(r.rating) FROM reviews r WHERE r.listing_id=l.id),0) DESC, l.id DESC',
  }[q.get('sort')] || 'sold DESC, l.id DESC';
  const limit = 24; const offset = Math.max(0, Math.min(5000, Number(q.get('offset')) || 0));
  const rows = await query(`${LISTING_SELECT} WHERE ${where.join(' AND ')} ORDER BY (CASE WHEN ${STOCK} > 0 THEN 0 ELSE 1 END), ${order} LIMIT ${limit + 1} OFFSET ${offset}`, params);
  return { listings: rows.slice(0, limit).map(fixListing), more: rows.length > limit, totals: toCounts(tot) };
});

route('GET', '/api/listings/:id', {}, async (ctx) => {
  const id = Number(ctx.params.id);
  if (!Number.isInteger(id)) throw new HttpError(404, 'Listing not found');
  const [l] = await query(`${LISTING_SELECT} WHERE l.id=$1 AND l.status<>'removed'`, [id]);
  if (!l) throw new HttpError(404, 'Listing not found');
  const reviews = await query(`SELECT r.rating,r.body,r.created_at,u.name FROM reviews r JOIN users u ON u.id=r.buyer_id
    WHERE r.listing_id=$1 ORDER BY r.id DESC LIMIT 30`, [id]);
  const [sel] = await query(`SELECT u.id,u.shop_name,u.bio,u.created_at,
    (SELECT COALESCE(SUM(o.qty),0) FROM orders o WHERE o.seller_id=u.id AND o.status='completed') AS sold,
    (SELECT ROUND(AVG(r.rating),1) FROM reviews r JOIN listings x ON x.id=r.listing_id WHERE x.seller_id=u.id) AS rating
    FROM users u WHERE u.id=$1`, [l.seller_id]);
  return {
    listing: fixListing(l),
    reviews: reviews.map((r) => ({ ...r, created_at: iso(r.created_at), name: r.name.split(' ')[0] })),
    seller: { ...sel, created_at: iso(sel.created_at), rating: sel.rating === null ? null : Number(sel.rating) },
  };
});

route('GET', '/api/sellers/:id', {}, async (ctx) => {
  if (!SELLERS_ENABLED) throw new HttpError(404, 'Seller not found');
  const id = Number(ctx.params.id);
  if (!Number.isInteger(id)) throw new HttpError(404, 'Seller not found');
  const [s] = await query(`SELECT u.id,u.shop_name,u.bio,u.created_at,
    (SELECT COALESCE(SUM(o.qty),0) FROM orders o WHERE o.seller_id=u.id AND o.status='completed') AS sold,
    (SELECT COUNT(*) FROM reviews r JOIN listings x ON x.id=r.listing_id WHERE x.seller_id=u.id) AS reviews,
    (SELECT ROUND(AVG(r.rating),1) FROM reviews r JOIN listings x ON x.id=r.listing_id WHERE x.seller_id=u.id) AS rating
    FROM users u WHERE u.id=$1 AND u.seller_status='approved'`, [id]);
  if (!s) throw new HttpError(404, 'Seller not found');
  return { seller: { ...s, created_at: iso(s.created_at), rating: s.rating === null ? null : Number(s.rating) } };
});

route('GET', '/api/top-sellers', {}, async () => (!SELLERS_ENABLED ? { sellers: [] } : {
  sellers: (await query(`SELECT u.id,u.shop_name,u.bio,
    (SELECT COALESCE(SUM(o.qty),0) FROM orders o WHERE o.seller_id=u.id AND o.status='completed') AS sold,
    (SELECT ROUND(AVG(r.rating),1) FROM reviews r JOIN listings x ON x.id=r.listing_id WHERE x.seller_id=u.id) AS rating,
    (SELECT COUNT(*) FROM listings x WHERE x.seller_id=u.id AND x.status='active') AS listings
    FROM users u WHERE u.seller_status='approved' AND u.email<>'house@platform.invalid' ORDER BY sold DESC, u.id LIMIT 6`))
    .map((s) => ({ ...s, rating: s.rating === null ? null : Number(s.rating) })),
}));

// ----- buying -----
route('POST', '/api/purchase', { auth: true, rl: 'buy' }, async (ctx) => {
  const listingId = int(ctx.body.listingId, 'Listing', 1, 2147483647);
  const qty = int(ctx.body.qty, 'Quantity', 1, 50);
  const [l] = await query(`SELECT l.id,l.title,l.price_paise,l.status,l.seller_id,l.supplier_sub_id,l.supplier_cat_id,${STOCK} AS stock
    FROM listings l WHERE l.id=$1`, [listingId]);
  if (!l || l.status !== 'active') throw new HttpError(404, 'Listing not available');
  if (l.seller_id === ctx.user.id) throw new HttpError(400, 'You cannot buy your own listing');
  if (l.supplier_sub_id != null) return purchaseSupplier(ctx, l, qty);
  if (l.stock < qty) throw new HttpError(409, l.stock ? `Only ${l.stock} in stock` : 'Out of stock');
  const total = l.price_paise * qty;
  if (ctx.user.balance < total) throw new HttpError(402, 'Not enough wallet balance. Add funds first.');
  // Store-owned listings: the store keeps 100%. Third-party seller listings: platform keeps COMMISSION_PCT.
  const fee = l.seller_id === houseId ? total : Math.floor((total * COMMISSION_PCT) / 100);
  const ref = rid();
  try {
    await batch([
      // 1. charge buyer, only if balance and stock still hold (row lock serialises concurrent purchases)
      { sql: `UPDATE users SET balance=balance-$1, last_ref=$2 WHERE id=$3 AND balance>=$1
              AND EXISTS (SELECT 1 FROM listings l WHERE l.id=$4 AND l.status='active' AND l.seller_id<>$3
                AND (SELECT COUNT(*) FROM keys k WHERE k.listing_id=l.id AND k.order_id IS NULL)>=$5)`,
        params: [total, ref, ctx.user.id, listingId, qty] },
      { sql: 'INSERT INTO guard(x) SELECT NULL WHERE NOT EXISTS (SELECT 1 FROM users WHERE id=$1 AND last_ref=$2)', params: [ctx.user.id, ref] },
      // 2. create order and hand over keys
      { sql: `INSERT INTO orders(ref,buyer_id,listing_id,seller_id,qty,total_paise,fee_paise,status)
              SELECT CAST($1 AS TEXT), CAST($2 AS INTEGER), l.id, l.seller_id, CAST($4 AS INTEGER), CAST($5 AS BIGINT), CAST($6 AS BIGINT), 'completed'
              FROM listings l WHERE l.id=CAST($3 AS INTEGER)`,
        params: [ref, ctx.user.id, listingId, qty, total, fee] },
      { sql: `UPDATE keys SET order_id=(SELECT id FROM orders WHERE ref=$1) WHERE order_id IS NULL
              AND id IN (SELECT id FROM keys WHERE listing_id=$2 AND order_id IS NULL ORDER BY id LIMIT $3)`,
        params: [ref, listingId, qty] },
      // 3. all-or-nothing: if fewer keys were assigned than requested, abort everything (buyer is not charged)
      { sql: 'INSERT INTO guard(x) SELECT NULL WHERE (SELECT COUNT(*) FROM keys WHERE order_id=(SELECT id FROM orders WHERE ref=$1)) <> $2',
        params: [ref, qty] },
      // 4. credit seller
      { sql: 'UPDATE users SET seller_balance=seller_balance+$1 WHERE id=(SELECT seller_id FROM orders WHERE ref=$2)', params: [total - fee, ref] },
    ]);
  } catch (e) {
    console.error('purchase failed', e.message);
    throw new HttpError(409, 'Could not complete the purchase (stock changed). You were not charged. Try again.');
  }
  const [o] = await query('SELECT id FROM orders WHERE ref=$1', [ref]);
  return { orderId: o.id, status: 'completed' };
});

route('GET', '/api/orders', { auth: true }, async (ctx) => ({ orders: await orderRowsFor('WHERE o.buyer_id=$1', [ctx.user.id], true) }));

route('POST', '/api/reviews', { auth: true }, async (ctx) => {
  const orderId = int(ctx.body.orderId, 'Order', 1, 2147483647);
  const rating = int(ctx.body.rating, 'Rating', 1, 5);
  const body = str(ctx.body.body, 600, 'Review', true);
  const [o] = await query("SELECT id,listing_id FROM orders WHERE id=$1 AND buyer_id=$2 AND status='completed'", [orderId, ctx.user.id]);
  if (!o) throw new HttpError(404, 'Order not found');
  const r = await query('INSERT INTO reviews(order_id,listing_id,buyer_id,rating,body) VALUES($1,$2,$3,$4,$5) ON CONFLICT (order_id) DO NOTHING RETURNING id',
    [o.id, o.listing_id, ctx.user.id, rating, body]);
  if (!r.length) throw new HttpError(409, 'You already reviewed this order');
  return { ok: true };
});

route('POST', '/api/disputes', { auth: true, rl: 'dispute' }, async (ctx) => {
  const orderId = int(ctx.body.orderId, 'Order', 1, 2147483647);
  const reason = str(ctx.body.reason, 600, 'Please describe the problem');
  const [o] = await query('SELECT id,status,created_at FROM orders WHERE id=$1 AND buyer_id=$2', [orderId, ctx.user.id]);
  if (!o) throw new HttpError(404, 'Order not found');
  if (o.status !== 'completed') throw new HttpError(409, 'Only delivered orders can be disputed');
  if (Date.now() - new Date(iso(o.created_at)).getTime() > DISPUTE_DAYS * 86400000) throw new HttpError(409, `Problems must be reported within ${DISPUTE_DAYS} days`);
  const r = await query('INSERT INTO disputes(order_id,user_id,reason) VALUES($1,$2,$3) ON CONFLICT (order_id) DO NOTHING RETURNING id', [o.id, ctx.user.id, reason]);
  if (!r.length) throw new HttpError(409, 'You already reported this order');
  return { ok: true };
});

// ----- wallet -----
route('POST', '/api/wallet/deposit', { auth: true }, async (ctx) => {
  const amount = toPaise(ctx.body.amount, MIN_DEPOSIT, 5000000);
  const utr = str(ctx.body.utr, 60, 'Transaction ID');
  const [{ c }] = await query("SELECT COUNT(*) AS c FROM deposits WHERE user_id=$1 AND status='pending'", [ctx.user.id]);
  if (Number(c) >= 5) throw new HttpError(429, 'You have too many pending deposits. Wait for approval.');
  await query('INSERT INTO deposits(user_id,amount_paise,utr) VALUES($1,$2,$3)', [ctx.user.id, amount, utr]);
  return { ok: true };
});
route('POST', '/api/wallet/demo-funds', { auth: true }, async (ctx) => {
  if (!DEMO_MODE) throw new HttpError(404, 'Not found');
  await query('UPDATE users SET balance=balance+500000 WHERE id=$1 AND balance<2000000', [ctx.user.id]);
  return { ok: true };
});
route('GET', '/api/wallet', { auth: true }, async (ctx) => ({
  deposits: (await query('SELECT id,amount_paise,utr,status,created_at FROM deposits WHERE user_id=$1 ORDER BY id DESC LIMIT 50', [ctx.user.id]))
    .map((d) => ({ ...d, created_at: iso(d.created_at) })),
}));

// ----- seller -----
route('POST', '/api/seller/apply', { auth: true }, async (ctx) => {
  if (!SELLERS_ENABLED) throw new HttpError(403, 'Seller shops are not available on this store');
  if (ctx.user.sellerStatus === 'approved') throw new HttpError(409, 'Already a seller');
  const shop = str(ctx.body.shopName, 40, 'Shop name');
  const bio = str(ctx.body.bio, 300, 'About', true);
  const taken = await query('SELECT 1 AS x FROM users WHERE LOWER(shop_name)=LOWER($1) AND id<>$2', [shop, ctx.user.id]);
  if (taken.length) throw new HttpError(409, 'That shop name is taken');
  await query('UPDATE users SET seller_status=$1, shop_name=$2, bio=$3 WHERE id=$4', [DEMO_MODE ? 'approved' : 'pending', shop, bio, ctx.user.id]);
  return { status: DEMO_MODE ? 'approved' : 'pending' };
});
route('GET', '/api/seller/listings', { auth: true }, async (ctx) => {
  requireSeller(ctx.user);
  return { listings: (await query(`${LISTING_SELECT} WHERE l.seller_id=$1 AND l.status<>'removed' ORDER BY l.id DESC`, [ctx.user.id])).map(fixListing) };
});
route('POST', '/api/seller/listings', { auth: true }, async (ctx) => {
  requireSeller(ctx.user);
  const category = ctx.body.category;
  if (!CATEGORIES[category]) throw new HttpError(400, 'Choose a category');
  const [{ c }] = await query("SELECT COUNT(*) AS c FROM listings WHERE seller_id=$1 AND status<>'removed'", [ctx.user.id]);
  if (Number(c) >= 100) throw new HttpError(400, 'Listing limit reached');
  const [r] = await query('INSERT INTO listings(seller_id,title,category,description,price_paise,provider) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
    [ctx.user.id, str(ctx.body.title, 90, 'Title'), category, str(ctx.body.description, 800, 'Description', true), toPaise(ctx.body.price), str(ctx.body.provider, 40, 'Provider', true)]);
  return { id: r.id };
});
route('PUT', '/api/seller/listings/:id', { auth: true }, async (ctx) => {
  const id = Number(ctx.params.id);
  const l = await ownListing(ctx.user, id);
  if (l.status === 'removed') throw new HttpError(403, 'This listing was removed by an admin');
  if (ctx.body.price !== undefined) await query('UPDATE listings SET price_paise=$1 WHERE id=$2', [toPaise(ctx.body.price), id]);
  if (ctx.body.status !== undefined) {
    if (!['active', 'paused'].includes(ctx.body.status)) throw new HttpError(400, 'Invalid status');
    await query('UPDATE listings SET status=$1 WHERE id=$2', [ctx.body.status, id]);
  }
  return { ok: true };
});
route('POST', '/api/seller/listings/:id/keys', { auth: true }, async (ctx) => {
  const id = Number(ctx.params.id);
  await ownListing(ctx.user, id);
  const [sub] = await query('SELECT supplier_sub_id AS s FROM listings WHERE id=$1', [id]);
  if (sub.s != null) throw new HttpError(400, 'Official listings are fulfilled by the supplier. You cannot upload keys to them.');
  const all = str(ctx.body.keys, 1000000, 'Keys').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (all.some((l) => l.length > 200)) throw new HttpError(400, 'A key is longer than 200 characters');
  const lines = [...new Set(all)];
  const stmts = [];
  for (let i = 0; i < lines.length; i += 200) {
    const chunk = lines.slice(i, i + 200);
    stmts.push({
      sql: `INSERT INTO keys(listing_id,code) VALUES ${chunk.map((_, j) => `($1,$${j + 2})`).join(',')} ON CONFLICT (code) DO NOTHING RETURNING id`,
      params: [id, ...chunk],
    });
  }
  const results = await batch(stmts);
  const added = results.reduce((a, r) => a + r.length, 0);
  return { added, skippedDuplicates: all.length - added };
});
route('GET', '/api/seller/sales', { auth: true }, async (ctx) => {
  requireSeller(ctx.user);
  const [t] = await query("SELECT COALESCE(SUM(total_paise-fee_paise),0) AS earned, COALESCE(SUM(qty),0) AS units FROM orders WHERE seller_id=$1 AND status='completed'", [ctx.user.id]);
  const w = await query('SELECT id,amount_paise,payout,status,created_at FROM withdrawals WHERE user_id=$1 ORDER BY id DESC LIMIT 30', [ctx.user.id]);
  const sales = await orderRowsFor('WHERE o.seller_id=$1', [ctx.user.id], false);
  return {
    earned: Number(t.earned), units: Number(t.units),
    withdrawals: w.map((x) => ({ ...x, created_at: iso(x.created_at) })),
    sales: sales.map(({ items, buyer, ...s }) => ({ ...s, buyer: buyer.split(' ')[0] })),
  };
});
route('POST', '/api/seller/withdraw', { auth: true }, async (ctx) => {
  requireSeller(ctx.user);
  const amount = toPaise(ctx.body.amount, MIN_WITHDRAW, 100000000);
  const payout = str(ctx.body.payout, 120, 'Payout details (UPI ID or bank)');
  if (ctx.user.sellerBalance < amount) throw new HttpError(402, 'Amount is more than your available balance');
  const ref = rid();
  try {
    await batch([
      { sql: 'UPDATE users SET seller_balance=seller_balance-$1, last_ref=$2 WHERE id=$3 AND seller_balance>=$1', params: [amount, ref, ctx.user.id] },
      { sql: 'INSERT INTO guard(x) SELECT NULL WHERE NOT EXISTS (SELECT 1 FROM users WHERE id=$1 AND last_ref=$2)', params: [ctx.user.id, ref] },
      { sql: 'INSERT INTO withdrawals(user_id,amount_paise,payout) VALUES($1,$2,$3)', params: [ctx.user.id, amount, payout] },
    ]);
  } catch (e) { console.error('withdraw failed', e.message); throw new HttpError(409, 'Could not create the withdrawal. Try again.'); }
  return { ok: true };
});

// ----- admin -----
const adminCount = async (sql) => Number((await query(sql))[0].v);
route('GET', '/api/admin/overview', { admin: true }, async () => ({
  gmv_paise: await adminCount("SELECT COALESCE(SUM(total_paise),0) AS v FROM orders WHERE status='completed'"),
  fees_paise: await adminCount("SELECT COALESCE(SUM(fee_paise),0) AS v FROM orders WHERE status='completed'"),
  revenue30_paise: Number((await query("SELECT COALESCE(SUM(total_paise),0) AS v FROM orders WHERE status='completed' AND created_at >= $1",
    [new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)]))[0].v),
  stock: await adminCount(`SELECT COALESCE(SUM(${STOCK}),0) AS v FROM listings l WHERE l.status='active'`),
  margin_paise: await adminCount("SELECT COALESCE(SUM(total_paise-cost_paise),0) AS v FROM orders WHERE status='completed' AND cost_paise>0"),
  orderCount: await adminCount("SELECT COUNT(*) AS v FROM orders WHERE status='completed'"),
  users: await adminCount('SELECT COUNT(*) AS v FROM users'),
  pendingDeposits: await adminCount("SELECT COUNT(*) AS v FROM deposits WHERE status='pending'"),
  pendingWithdrawals: await adminCount("SELECT COUNT(*) AS v FROM withdrawals WHERE status='pending'"),
  pendingSellers: await adminCount("SELECT COUNT(*) AS v FROM users WHERE seller_status='pending'"),
  stuckOrders: await adminCount("SELECT COUNT(*) AS v FROM orders WHERE status IN ('processing','review')"),
  openDisputes: await adminCount("SELECT COUNT(*) AS v FROM disputes WHERE status='open'"),
  deposits: (await query(`SELECT d.id,d.amount_paise,d.utr,d.status,d.created_at,u.email FROM deposits d JOIN users u ON u.id=d.user_id
    ORDER BY (CASE WHEN d.status='pending' THEN 0 ELSE 1 END), d.id DESC LIMIT 60`)).map((d) => ({ ...d, created_at: iso(d.created_at) })),
  withdrawals: (await query(`SELECT w.id,w.amount_paise,w.payout,w.status,w.created_at,u.email,u.shop_name FROM withdrawals w JOIN users u ON u.id=w.user_id
    ORDER BY (CASE WHEN w.status='pending' THEN 0 ELSE 1 END), w.id DESC LIMIT 60`)).map((d) => ({ ...d, created_at: iso(d.created_at) })),
  sellers: await query(`SELECT id,email,name,shop_name,bio,seller_status FROM users WHERE seller_status IN ('pending','approved','rejected') AND email<>'house@platform.invalid'
    ORDER BY (CASE WHEN seller_status='pending' THEN 0 ELSE 1 END), id DESC LIMIT 60`),
  listings: (await query(`${LISTING_SELECT} ORDER BY l.id DESC LIMIT 80`)).map(fixListing),
  orders: (await query(`SELECT o.id,o.ref,o.status,o.note,o.qty,o.total_paise,o.cost_paise,o.created_at,l.title,b.email FROM orders o
    JOIN listings l ON l.id=o.listing_id JOIN users b ON b.id=o.buyer_id
    ORDER BY (CASE WHEN o.status IN ('processing','review') THEN 0 ELSE 1 END), o.id DESC LIMIT 60`)).map((o) => ({ ...o, created_at: iso(o.created_at) })),
  disputes: (await query(`SELECT d.id,d.order_id,d.reason,d.status,d.admin_note,d.created_at,o.total_paise,l.title,b.email,s.shop_name
    FROM disputes d JOIN orders o ON o.id=d.order_id JOIN listings l ON l.id=o.listing_id JOIN users b ON b.id=d.user_id JOIN users s ON s.id=o.seller_id
    ORDER BY (CASE WHEN d.status='open' THEN 0 ELSE 1 END), d.id DESC LIMIT 60`)).map((d) => ({ ...d, created_at: iso(d.created_at) })),
}));
route('POST', '/api/admin/deposits/:id/approve', { admin: true }, async (ctx) => {
  const id = Number(ctx.params.id); const tag = rid();
  const [d] = await query('SELECT status FROM deposits WHERE id=$1', [id]);
  if (!d) throw new HttpError(404, 'Deposit not found');
  if (d.status !== 'pending') throw new HttpError(409, 'Deposit is already ' + d.status);
  await batch([
    { sql: "UPDATE deposits SET status='approved', tag=$2 WHERE id=$1 AND status='pending'", params: [id, tag] },
    { sql: `UPDATE users SET balance=balance+(SELECT amount_paise FROM deposits WHERE id=$1 AND tag=$2)
            WHERE id=(SELECT user_id FROM deposits WHERE id=$1 AND tag=$2)`, params: [id, tag] },
  ]);
  return { ok: true };
});
route('POST', '/api/admin/deposits/:id/reject', { admin: true }, async (ctx) => {
  const r = await query("UPDATE deposits SET status='rejected' WHERE id=$1 AND status='pending' RETURNING id", [Number(ctx.params.id)]);
  if (!r.length) throw new HttpError(409, 'Deposit is not pending');
  return { ok: true };
});
route('POST', '/api/admin/withdrawals/:id/paid', { admin: true }, async (ctx) => {
  const r = await query("UPDATE withdrawals SET status='paid' WHERE id=$1 AND status='pending' RETURNING id", [Number(ctx.params.id)]);
  if (!r.length) throw new HttpError(409, 'Withdrawal is not pending');
  return { ok: true };
});
route('POST', '/api/admin/withdrawals/:id/reject', { admin: true }, async (ctx) => {
  const id = Number(ctx.params.id); const tag = rid();
  const [w] = await query('SELECT status FROM withdrawals WHERE id=$1', [id]);
  if (!w) throw new HttpError(404, 'Withdrawal not found');
  if (w.status !== 'pending') throw new HttpError(409, 'Withdrawal is already ' + w.status);
  await batch([
    { sql: "UPDATE withdrawals SET status='rejected', tag=$2 WHERE id=$1 AND status='pending'", params: [id, tag] },
    { sql: `UPDATE users SET seller_balance=seller_balance+(SELECT amount_paise FROM withdrawals WHERE id=$1 AND tag=$2)
            WHERE id=(SELECT user_id FROM withdrawals WHERE id=$1 AND tag=$2)`, params: [id, tag] },
  ]);
  return { ok: true };
});
route('POST', '/api/admin/sellers/:id', { admin: true }, async (ctx) => {
  const status = ctx.body.status;
  if (!['approved', 'rejected'].includes(status)) throw new HttpError(400, 'Invalid status');
  const r = await query("UPDATE users SET seller_status=$1 WHERE id=$2 AND seller_status<>'none' RETURNING id", [status, Number(ctx.params.id)]);
  if (!r.length) throw new HttpError(404, 'Seller not found');
  return { ok: true };
});
route('POST', '/api/admin/listings/:id', { admin: true }, async (ctx) => {
  const status = ctx.body.status;
  if (!['active', 'removed'].includes(status)) throw new HttpError(400, 'Invalid status');
  const r = await query('UPDATE listings SET status=$1 WHERE id=$2 RETURNING id', [status, Number(ctx.params.id)]);
  if (!r.length) throw new HttpError(404, 'Listing not found');
  return { ok: true };
});

// disputes: refund the buyer from the seller's balance (or from the platform for official listings), or reject
route('POST', '/api/admin/disputes/:id/refund', { admin: true }, async (ctx) => {
  const id = Number(ctx.params.id); const tag = rid();
  const [d] = await query('SELECT status FROM disputes WHERE id=$1', [id]);
  if (!d) throw new HttpError(404, 'Dispute not found');
  if (d.status !== 'open') throw new HttpError(409, 'Dispute is already ' + d.status);
  const J = 'FROM orders o JOIN disputes d ON d.order_id=o.id WHERE d.id=$1 AND d.tag=$2 AND o.status=\'refunded\'';
  await batch([
    { sql: "UPDATE disputes SET status='refunded', tag=$2, admin_note=$3 WHERE id=$1 AND status='open'", params: [id, tag, str(ctx.body.note, 300, 'Note', true)] },
    { sql: "UPDATE orders SET status='refunded' WHERE status='completed' AND id=(SELECT order_id FROM disputes WHERE id=$1 AND tag=$2)", params: [id, tag] },
    { sql: `UPDATE users SET balance=balance+(SELECT o.total_paise ${J}) WHERE id=(SELECT o.buyer_id ${J})`, params: [id, tag] },
    { sql: `UPDATE users SET seller_balance=seller_balance-(SELECT o.total_paise-o.fee_paise ${J} AND o.cost_paise=0)
            WHERE id=(SELECT o.seller_id ${J} AND o.cost_paise=0)`, params: [id, tag] },
  ]);
  return { ok: true };
});
route('POST', '/api/admin/disputes/:id/reject', { admin: true }, async (ctx) => {
  const r = await query("UPDATE disputes SET status='rejected', admin_note=$2 WHERE id=$1 AND status='open' RETURNING id", [Number(ctx.params.id), str(ctx.body.note, 300, 'Note', true)]);
  if (!r.length) throw new HttpError(409, 'Dispute is not open');
  return { ok: true };
});

// store products (single-vendor): admin creates listings owned by the store, then uses the key/price/status endpoints
route('GET', '/api/admin/products', { admin: true }, async () => ({
  products: (await query(`${LISTING_SELECT} WHERE l.status<>'removed' ORDER BY (CASE WHEN l.supplier_sub_id IS NULL THEN 0 ELSE 1 END), l.id DESC LIMIT 500`)).map(fixListing),
}));
route('POST', '/api/admin/products', { admin: true }, async (ctx) => {
  const category = ctx.body.category;
  if (!CATEGORIES[category]) throw new HttpError(400, 'Choose a category');
  const [r] = await query('INSERT INTO listings(seller_id,title,category,description,price_paise,provider) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
    [houseId, str(ctx.body.title, 90, 'Title'), category, str(ctx.body.description, 800, 'Description', true), toPaise(ctx.body.price), str(ctx.body.provider, 40, 'Provider', true)]);
  return { id: r.id };
});

route('POST', '/api/admin/products/starter', { admin: true }, async () => insertCatalog());

// product images: stored as a data URL, served as a cacheable binary
route('POST', '/api/admin/products/:id/image', { admin: true }, async (ctx) => {
  const id = Number(ctx.params.id);
  if (!(await query('SELECT 1 AS x FROM listings WHERE id=$1', [id])).length) throw new HttpError(404, 'Product not found');
  const img = ctx.body.image;
  if (img === null || img === '') { await query('UPDATE listings SET image=NULL, image_v=0 WHERE id=$1', [id]); return { ok: true }; }
  if (typeof img !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img)) throw new HttpError(400, 'Upload a JPG, PNG or WebP image');
  if (img.length > 700000) throw new HttpError(413, 'Image is too large. Use a smaller picture.');
  await query('UPDATE listings SET image=$1, image_v=image_v+1 WHERE id=$2', [img, id]);
  return { ok: true };
});
route('GET', '/api/images/:id', { raw: true }, async (ctx, res) => {
  const [r] = await query("SELECT image FROM listings WHERE id=$1 AND status<>'removed'", [Number(ctx.params.id)]);
  const m = r && r.image && /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(r.image);
  if (!m) throw new HttpError(404, 'Not found');
  send(res, 200, Buffer.from(m[2], 'base64'), { 'Content-Type': m[1], 'Cache-Control': 'public, max-age=31536000, immutable' });
  return undefined;
});

// stuck supplier orders
route('POST', '/api/admin/orders/:ref/retry', { admin: true }, async (ctx) => {
  const [o] = await query("SELECT id,ref,listing_id,qty,req,status FROM orders WHERE ref=$1 AND req<>''", [ctx.params.ref]);
  if (!o) throw new HttpError(404, 'Supplier order not found');
  if (!['processing', 'review'].includes(o.status)) throw new HttpError(409, 'Order is already ' + o.status);
  const r = await fulfil(o);
  return { state: r.state, message: r.message || '' };
});
route('POST', '/api/admin/orders/:ref/refund', { admin: true }, async (ctx) => {
  const [o] = await query("SELECT id,ref,status FROM orders WHERE ref=$1 AND req<>''", [ctx.params.ref]);
  if (!o) throw new HttpError(404, 'Supplier order not found');
  if (!['processing', 'review'].includes(o.status)) throw new HttpError(409, 'Order is already ' + o.status);
  await refundOrder(o, 'ADMIN_REFUND');
  return { ok: true };
});

// supplier (ProxyUniverse)
route('GET', '/api/admin/supplier', { admin: true }, async () => {
  const out = { configured: sup.configured(), missing: sup.missingConfig(), baseUrl: sup.BASE, markupPct: sup.MARKUP, rate: sup.RATE, ping: null, balance: null, error: '' };
  if (!process.env.PROXYUNIVERSE_TOKEN) return out;
  try { out.ping = !!(await sup.ping()).ok; } catch (e) { out.ping = false; out.error = e.code; }
  try { out.balance = await sup.balance(); } catch (e) { out.error = out.error || e.code; }
  const [c] = await query('SELECT COUNT(*) AS n FROM listings WHERE supplier_sub_id IS NOT NULL');
  out.imported = Number(c.n);
  return out;
});
route('POST', '/api/admin/supplier/sync', { admin: true }, async (ctx) => {
  if (!sup.configured()) throw new HttpError(400, 'Set ' + sup.missingConfig().join(' and ') + ' in the environment first.');
  const offset = Math.max(0, Number(ctx.body.offset) || 0);
  const tag = typeof ctx.body.tag === 'string' && /^[a-f0-9]{24}$/.test(ctx.body.tag) ? ctx.body.tag : rid();
  const STEP = 5;
  let cats;
  try { cats = await sup.categories(); }
  catch (e) { throw new HttpError(502, `Supplier error: ${e.code}${e.sample ? ' (unexpected response: ' + e.sample + ')' : ''}`); }
  let upserted = 0;
  for (const c of cats.slice(offset, offset + STEP)) {
    let subs;
    try { subs = await sup.subcategories(c.id); }
    catch (e) { throw new HttpError(502, `Supplier error on category ${c.id}: ${e.code}${e.sample ? ' (' + e.sample + ')' : ''}`); }
    const category = sup.mapCategory(c);
    for (const s of subs) {
      const cost = sup.costPaise(s.final), price = sup.sellPaise(s.final);
      const [ex] = await query('SELECT id FROM listings WHERE supplier_sub_id=$1', [s.id]);
      if (ex) {
        await query('UPDATE listings SET price_paise=$1, cost_paise=$2, ext_stock=$3, sync_tag=$4, supplier_cat_id=$5 WHERE id=$6', [price, cost, s.count, tag, c.id, ex.id]);
      } else {
        const title = (c.name || `Plan ${s.id}`) + (s.amount != null && s.amount !== '' ? ` (${s.amount})` : '');
        const desc = [c.section, c.format].filter(Boolean).join(' · ') + (c.provider ? ` · via ${c.provider}` : '');
        await query(`INSERT INTO listings(seller_id,title,category,description,price_paise,provider,supplier_sub_id,supplier_cat_id,ext_stock,cost_paise,sync_tag)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (supplier_sub_id) DO NOTHING`,
          [houseId, title.slice(0, 90), category, desc.slice(0, 800), price, (c.provider || '').slice(0, 40), s.id, c.id, s.count, cost, tag]);
      }
      upserted++;
    }
  }
  const next = offset + STEP < cats.length ? offset + STEP : null;
  if (next === null) await query('UPDATE listings SET ext_stock=0 WHERE supplier_sub_id IS NOT NULL AND (sync_tag IS NULL OR sync_tag<>$1)', [tag]);
  return { total: cats.length, next, tag, upserted };
});

// ---------- request handler ----------
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': CSP,
    ...(COOKIE_SECURE ? { 'Strict-Transport-Security': 'max-age=63072000; includeSubDomains' } : {}),
    ...headers,
  });
  res.end(body);
}
const sendJson = (res, status, obj) =>
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });

function readBody(req, limit = 1100000) {
  // On Vercel the runtime parses the body for us (and consumes the stream).
  if (ON_VERCEL) {
    let b;
    try { b = req.body; } catch { throw new HttpError(400, 'Invalid JSON'); }
    if (typeof b === 'string') { try { b = JSON.parse(b); } catch { throw new HttpError(400, 'Invalid JSON'); } }
    return Promise.resolve(b && typeof b === 'object' && !Buffer.isBuffer(b) ? b : {});
  }
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Request too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(v && typeof v === 'object' ? v : {}); }
      catch { reject(new HttpError(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

/** Handles /api/* requests. */
async function handle(req, res) {
  try {
    const url = new URL(req.url, 'http://x');
    // On Vercel the rewrite passes the original path as ?__p=..., in case the function sees the rewritten URL.
    const p = url.searchParams.get('__p');
    if (p !== null && (url.pathname === '/api' || url.pathname === '/api/' || url.pathname === '/api/index' || url.pathname === '/api/index.js')) {
      url.pathname = '/api/' + p.replace(/^\/+/, '');
    }
    url.searchParams.delete('__p');
    let matched = null; const params = {};
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(url.pathname);
      if (m) { matched = r; r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]))); break; }
    }
    if (!matched) throw new HttpError(404, 'Not found');
    await init();
    const user = await getUser(req);
    if ((matched.opts.auth || matched.opts.admin) && !user) throw new HttpError(401, 'Please log in');
    if (matched.opts.admin && !user.isAdmin) throw new HttpError(403, 'Admins only');
    if (matched.opts.rl) rateLimit(req, matched.opts.rl);
    let body = {};
    if (req.method !== 'GET') {
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'JSON required');
      body = await readBody(req);
    }
    const out = await matched.handler({ req, url, user, body, params }, res);
    if (!matched.opts.raw) sendJson(res, 200, out);
  } catch (e) {
    if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message });
    console.error(e);
    // Configuration problems (missing database, unreachable host) are safe to show. Other details only when DEBUG_ERRORS=1.
    const show = e && (e.name === 'ConfigError' || process.env.DEBUG_ERRORS === '1');
    sendJson(res, 500, { error: show ? String(e.message).slice(0, 300) : 'Something went wrong' });
  }
}

module.exports = { handle, init, send, hashPassword, SITE_NAME, DEMO_MODE, CSP, houseIdP: () => init().then(() => houseId) };
