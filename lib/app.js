'use strict';
const crypto = require('node:crypto');
const { query, batch, migrate } = require('./db');

// ---------- config ----------
const SITE_NAME = process.env.SITE_NAME || 'ProxyKeys';
const PAYMENT_INSTRUCTIONS =
  process.env.PAYMENT_INSTRUCTIONS || 'Pay via UPI to yourname@upi, then enter the transaction ID below.';
const DEMO_MODE = process.env.DEMO_MODE === '1'; // delivers keys WITHOUT payment. Testing only.
const ON_VERCEL = !!process.env.VERCEL;
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || ON_VERCEL;
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1' || process.env.NODE_ENV === 'production' || ON_VERCEL;
const SESSION_DAYS = 14;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------- helpers ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return salt.toString('hex') + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function verifyPassword(pw, stored) {
  const [s, h] = stored.split(':');
  const calc = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64);
  const real = Buffer.from(h, 'hex');
  return calc.length === real.length && crypto.timingSafeEqual(calc, real);
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function iso(v) {
  let s = String(v).replace(' ', 'T');
  if (/[+-]\d\d$/.test(s)) s += ':00';
  else if (!/(Z|[+-]\d\d:\d\d)$/.test(s)) s += 'Z';
  const d = new Date(s);
  return isNaN(d) ? String(v) : d.toISOString();
}
const str = (v, max, field) => {
  if (typeof v !== 'string') throw new HttpError(400, `${field} is required`);
  const t = v.trim();
  if (!t) throw new HttpError(400, `${field} is required`);
  if (t.length > max) throw new HttpError(400, `${field} is too long`);
  return t;
};
const toPaise = (v) => {
  const n = Math.round(Number(v) * 100);
  if (!Number.isFinite(n) || n < 100 || n > 100000000) throw new HttpError(400, 'Price must be between 1 and 1,000,000');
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
async function getUser(req) {
  const sid = sidFrom(req);
  if (!sid) return null;
  const [row] = await query(`SELECT u.id,u.email,u.name,u.is_admin,s.expires_at FROM sessions s
    JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1`, [sha(sid)]);
  if (!row) return null;
  if (Number(row.expires_at) < Date.now() / 1000) {
    await query('DELETE FROM sessions WHERE token_hash=$1', [sha(sid)]);
    return null;
  }
  return { id: Number(row.id), email: row.email, name: row.name, isAdmin: Number(row.is_admin) === 1 };
}

// Per-instance rate limit. On serverless this is best-effort only (each instance has its own counters).
const hits = new Map();
function rateLimit(req, key, max, windowMs) {
  const ip = TRUST_PROXY
    ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress
    : req.socket.remoteAddress;
  const k = key + '|' + ip;
  const now = Date.now();
  if (hits.size > 5000) for (const [kk, v] of hits) if (v.reset < now) hits.delete(kk);
  const rec = hits.get(k);
  if (!rec || rec.reset < now) { hits.set(k, { n: 1, reset: now + windowMs }); return; }
  if (++rec.n > max) throw new HttpError(429, 'Too many attempts. Try again in a minute.');
}

// ---------- init (schema + admin), once per instance ----------
let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await migrate();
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

// ---------- business logic ----------
const STOCK = `(SELECT COUNT(*) FROM keys k WHERE k.product_id=p.id AND k.order_id IS NULL)`;

/** Assign keys to a pending order and mark it paid, atomically. */
async function deliver(orderId) {
  const [o] = await query('SELECT id,product_id,qty,status FROM orders WHERE id=$1', [orderId]);
  if (!o) throw new HttpError(404, 'Order not found');
  if (o.status !== 'pending') throw new HttpError(409, 'Order is already ' + o.status);
  await batch([
    // no-op update: takes a row lock so concurrent approvals of the same order are serialized
    { sql: "UPDATE orders SET status='pending' WHERE id=$1 AND status='pending'", params: [o.id] },
    { sql: `UPDATE keys SET order_id=$1 WHERE order_id IS NULL
            AND EXISTS (SELECT 1 FROM orders WHERE id=$1 AND status='pending')
            AND id IN (SELECT id FROM keys WHERE product_id=$2 AND order_id IS NULL ORDER BY id LIMIT $3)`,
      params: [o.id, o.product_id, o.qty] },
    { sql: "UPDATE orders SET status='paid' WHERE id=$1 AND status='pending' AND (SELECT COUNT(*) FROM keys WHERE order_id=$1)=$2",
      params: [o.id, o.qty] },
    // if we could not assign the full quantity, release anything we grabbed
    { sql: "UPDATE keys SET order_id=NULL WHERE order_id=$1 AND (SELECT status FROM orders WHERE id=$1)<>'paid'", params: [o.id] },
  ]);
  const [after] = await query('SELECT status FROM orders WHERE id=$1', [o.id]);
  if (after.status !== 'paid') throw new HttpError(409, 'Not enough keys in stock for this order');
}

async function orderRows(where, params) {
  const rows = await query(`SELECT o.id,o.qty,o.total_paise,o.status,o.payment_ref,o.created_at,
      p.name AS product, u.email AS email
    FROM orders o JOIN products p ON p.id=o.product_id JOIN users u ON u.id=o.user_id
    ${where} ORDER BY o.id DESC LIMIT 200`, params);
  const paidIds = rows.filter((r) => r.status === 'paid').map((r) => r.id);
  const byOrder = new Map();
  if (paidIds.length) {
    const keys = await query(`SELECT order_id, code FROM keys WHERE order_id IN (${paidIds.map((_, i) => '$' + (i + 1)).join(',')}) ORDER BY id`, paidIds);
    for (const k of keys) { if (!byOrder.has(k.order_id)) byOrder.set(k.order_id, []); byOrder.get(k.order_id).push(k.code); }
  }
  return rows.map((r) => ({ ...r, created_at: iso(r.created_at), keys: byOrder.get(r.id) || [] }));
}

// ---------- routes ----------
const routes = [];
const route = (method, pattern, opts, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
  routes.push({ method, re, keys, opts, handler });
};

route('GET', '/api/config', {}, async () => ({ siteName: SITE_NAME, paymentInstructions: PAYMENT_INSTRUCTIONS, demoMode: DEMO_MODE }));

route('GET', '/api/products', {}, async () => ({
  products: await query(`SELECT p.id,p.name,p.description,p.duration,p.price_paise,${STOCK} AS stock
    FROM products p WHERE p.active=1 ORDER BY p.price_paise`) }));

route('GET', '/api/me', {}, async (ctx) => ({ user: ctx.user }));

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

route('POST', '/api/orders', { auth: true }, async (ctx) => {
  const productId = Number(ctx.body.productId);
  const qty = Number(ctx.body.qty);
  if (!Number.isInteger(productId)) throw new HttpError(400, 'Invalid product');
  if (!Number.isInteger(qty) || qty < 1 || qty > 50) throw new HttpError(400, 'Quantity must be 1 to 50');
  const ref = DEMO_MODE ? 'demo' : str(ctx.body.paymentRef, 100, 'Payment reference');
  if (!DEMO_MODE) {
    const [{ c }] = await query("SELECT COUNT(*) AS c FROM orders WHERE user_id=$1 AND status='pending'", [ctx.user.id]);
    if (Number(c) >= 5) throw new HttpError(429, 'You have too many pending orders. Wait for approval.');
  }
  // single statement: only inserts if the product is active and enough keys are in stock
  const [o] = await query(`INSERT INTO orders(user_id,product_id,qty,total_paise,payment_ref)
    SELECT CAST($1 AS INTEGER), p.id, CAST($3 AS INTEGER), p.price_paise * CAST($3 AS INTEGER), CAST($4 AS TEXT)
    FROM products p WHERE p.id=CAST($2 AS INTEGER) AND p.active=1
      AND ${STOCK} >= CAST($3 AS INTEGER)
    RETURNING id`, [ctx.user.id, productId, qty, ref]);
  if (!o) {
    const [p] = await query(`SELECT ${STOCK} AS stock FROM products p WHERE p.id=$1 AND p.active=1`, [productId]);
    if (!p) throw new HttpError(404, 'Product not found');
    throw new HttpError(409, `Only ${p.stock} in stock`);
  }
  if (DEMO_MODE) await deliver(o.id);
  return { orderId: o.id };
});

route('GET', '/api/orders', { auth: true }, async (ctx) => ({ orders: await orderRows('WHERE o.user_id=$1', [ctx.user.id]) }));

// admin
const count = async (sql) => Number((await query(sql))[0].v);
route('GET', '/api/admin/stats', { admin: true }, async () => ({
  revenue_paise: await count("SELECT COALESCE(SUM(total_paise),0) AS v FROM orders WHERE status='paid'"),
  pending: await count("SELECT COUNT(*) AS v FROM orders WHERE status='pending'"),
  sold: await count('SELECT COUNT(*) AS v FROM keys WHERE order_id IS NOT NULL'),
  stock: await count('SELECT COUNT(*) AS v FROM keys WHERE order_id IS NULL'),
  users: await count('SELECT COUNT(*) AS v FROM users'),
}));
route('GET', '/api/admin/orders', { admin: true }, async () => ({ orders: await orderRows('', []) }));
route('POST', '/api/admin/orders/:id/approve', { admin: true }, async (ctx) => { await deliver(Number(ctx.params.id)); return { ok: true }; });
route('POST', '/api/admin/orders/:id/reject', { admin: true }, async (ctx) => {
  const r = await query("UPDATE orders SET status='rejected' WHERE id=$1 AND status='pending' RETURNING id", [Number(ctx.params.id)]);
  if (!r.length) throw new HttpError(409, 'Order is not pending');
  return { ok: true };
});
route('GET', '/api/admin/products', { admin: true }, async () => ({
  products: await query(`SELECT p.id,p.name,p.description,p.duration,p.price_paise,p.active,${STOCK} AS stock
    FROM products p ORDER BY p.id DESC`) }));
route('POST', '/api/admin/products', { admin: true }, async (ctx) => {
  const [r] = await query('INSERT INTO products(name,description,duration,price_paise) VALUES($1,$2,$3,$4) RETURNING id', [
    str(ctx.body.name, 100, 'Name'),
    typeof ctx.body.description === 'string' ? ctx.body.description.trim().slice(0, 500) : '',
    typeof ctx.body.duration === 'string' ? ctx.body.duration.trim().slice(0, 50) : '',
    toPaise(ctx.body.price)]);
  return { id: r.id };
});
route('PUT', '/api/admin/products/:id', { admin: true }, async (ctx) => {
  const id = Number(ctx.params.id);
  if (!(await query('SELECT 1 AS x FROM products WHERE id=$1', [id])).length) throw new HttpError(404, 'Product not found');
  if (ctx.body.price !== undefined) await query('UPDATE products SET price_paise=$1 WHERE id=$2', [toPaise(ctx.body.price), id]);
  if (ctx.body.active !== undefined) await query('UPDATE products SET active=$1 WHERE id=$2', [ctx.body.active ? 1 : 0, id]);
  return { ok: true };
});
route('POST', '/api/admin/products/:id/keys', { admin: true }, async (ctx) => {
  const id = Number(ctx.params.id);
  if (!(await query('SELECT 1 AS x FROM products WHERE id=$1', [id])).length) throw new HttpError(404, 'Product not found');
  const all = str(ctx.body.keys, 1000000, 'Keys').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (all.some((l) => l.length > 200)) throw new HttpError(400, 'A key is longer than 200 characters');
  const lines = [...new Set(all)];
  const stmts = [];
  for (let i = 0; i < lines.length; i += 200) {
    const chunk = lines.slice(i, i + 200);
    stmts.push({
      sql: `INSERT INTO keys(product_id,code) VALUES ${chunk.map((_, j) => `($1,$${j + 2})`).join(',')} ON CONFLICT (code) DO NOTHING RETURNING id`,
      params: [id, ...chunk],
    });
  }
  const results = await batch(stmts);
  const added = results.reduce((a, r) => a + r.length, 0);
  return { added, skippedDuplicates: all.length - added };
});

// ---------- request handler ----------
function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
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
    if (matched.opts.rl) rateLimit(req, matched.opts.rl, 10, 60000);
    let body = {};
    if (req.method !== 'GET') {
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'JSON required');
      body = await readBody(req);
    }
    sendJson(res, 200, await matched.handler({ req, user, body, params }, res));
  } catch (e) {
    if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message });
    console.error(e);
    sendJson(res, 500, { error: 'Something went wrong' });
  }
}

module.exports = { handle, init, send, SITE_NAME, DEMO_MODE };
