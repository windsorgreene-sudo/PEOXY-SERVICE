'use strict';
const crypto = require('node:crypto');
const { query, batch, migrate } = require('./db');

// ---------- config ----------
const SITE_NAME = process.env.SITE_NAME || 'Keyport';
const PAYMENT_INSTRUCTIONS =
  process.env.PAYMENT_INSTRUCTIONS || 'Pay via UPI to yourname@upi, then enter the transaction ID (UTR).';
const COMMISSION_PCT = Math.min(50, Math.max(0, Number(process.env.COMMISSION_PCT ?? 10)));
const DEMO_MODE = process.env.DEMO_MODE === '1'; // enables free demo funds + auto-approved sellers. Testing only.
const ON_VERCEL = !!process.env.VERCEL;
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || ON_VERCEL;
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1' || process.env.NODE_ENV === 'production' || ON_VERCEL;
const SESSION_DAYS = 14;
const MIN_DEPOSIT = 10000;    // paise
const MIN_WITHDRAW = 10000;   // paise
const CATEGORIES = {
  residential: 'Residential', datacenter: 'Datacenter', mobile: 'Mobile', isp: 'ISP / Static', socks5: 'SOCKS5', other: 'Other',
};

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
const rid = () => crypto.randomBytes(12).toString('hex');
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

// ---------- shared SQL ----------
const LISTING_SELECT = `SELECT l.id,l.title,l.category,l.description,l.price_paise,l.status,l.created_at,
  u.id AS seller_id, u.shop_name AS seller,
  (SELECT COUNT(*) FROM keys k WHERE k.listing_id=l.id AND k.order_id IS NULL) AS stock,
  (SELECT COALESCE(SUM(o.qty),0) FROM orders o WHERE o.listing_id=l.id) AS sold,
  (SELECT ROUND(AVG(r.rating),1) FROM reviews r WHERE r.listing_id=l.id) AS rating,
  (SELECT COUNT(*) FROM reviews r WHERE r.listing_id=l.id) AS reviews
  FROM listings l JOIN users u ON u.id=l.seller_id`;
const fixListing = (r) => ({ ...r, created_at: iso(r.created_at), rating: r.rating === null ? null : Number(r.rating) });

async function orderRowsFor(where, params, withKeys) {
  const rows = await query(`SELECT o.id,o.ref,o.qty,o.total_paise,o.fee_paise,o.status,o.created_at,o.listing_id,
      l.title AS listing, l.category, s.shop_name AS seller, b.name AS buyer,
      (SELECT r.rating FROM reviews r WHERE r.order_id=o.id) AS my_rating
    FROM orders o JOIN listings l ON l.id=o.listing_id JOIN users s ON s.id=o.seller_id JOIN users b ON b.id=o.buyer_id
    ${where} ORDER BY o.id DESC LIMIT 200`, params);
  const byOrder = new Map();
  if (withKeys && rows.length) {
    const ids = rows.map((r) => r.id);
    const keys = await query(`SELECT order_id, code FROM keys WHERE order_id IN (${ids.map((_, i) => '$' + (i + 1)).join(',')}) ORDER BY id`, ids);
    for (const k of keys) { if (!byOrder.has(k.order_id)) byOrder.set(k.order_id, []); byOrder.get(k.order_id).push(k.code); }
  }
  return rows.map((r) => ({ ...r, created_at: iso(r.created_at), keys: byOrder.get(r.id) || [] }));
}

const requireSeller = (u) => { if (u.sellerStatus !== 'approved') throw new HttpError(403, 'Seller account required'); };
async function ownListing(user, id) {
  const [l] = await query('SELECT id,seller_id,status FROM listings WHERE id=$1', [id]);
  if (!l) throw new HttpError(404, 'Listing not found');
  if (l.seller_id !== user.id && !user.isAdmin) throw new HttpError(403, 'Not your listing');
  return l;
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
  categories: CATEGORIES, minDeposit: MIN_DEPOSIT, minWithdraw: MIN_WITHDRAW,
}));

route('GET', '/api/public-stats', {}, async () => {
  const one = async (sql) => Number((await query(sql))[0].v);
  return {
    listings: await one("SELECT COUNT(*) AS v FROM listings WHERE status='active'"),
    sellers: await one("SELECT COUNT(*) AS v FROM users WHERE seller_status='approved'"),
    keysSold: await one('SELECT COUNT(*) AS v FROM keys WHERE order_id IS NOT NULL'),
    inStock: await one('SELECT COUNT(*) AS v FROM keys WHERE order_id IS NULL'),
  };
});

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

// ----- public catalogue -----
route('GET', '/api/listings', {}, async (ctx) => {
  const q = ctx.url.searchParams;
  const where = ["l.status='active'"]; const params = [];
  const cat = q.get('cat');
  if (cat && CATEGORIES[cat]) { params.push(cat); where.push(`l.category=$${params.length}`); }
  const seller = Number(q.get('seller'));
  if (Number.isInteger(seller) && seller > 0) { params.push(seller); where.push(`l.seller_id=$${params.length}`); }
  const text = (q.get('q') || '').trim().slice(0, 60).toLowerCase();
  if (text) {
    params.push('%' + text.replace(/[\\%_]/g, (c) => '\\' + c) + '%');
    where.push(`(LOWER(l.title) LIKE $${params.length} ESCAPE '\\' OR LOWER(l.description) LIKE $${params.length} ESCAPE '\\')`);
  }
  if (q.get('instock') === '1') where.push('(SELECT COUNT(*) FROM keys k WHERE k.listing_id=l.id AND k.order_id IS NULL) > 0');
  const order = {
    newest: 'l.id DESC', price_asc: 'l.price_paise ASC', price_desc: 'l.price_paise DESC',
    popular: 'sold DESC, l.id DESC', rating: 'COALESCE((SELECT AVG(r.rating) FROM reviews r WHERE r.listing_id=l.id),0) DESC, l.id DESC',
  }[q.get('sort')] || 'sold DESC, l.id DESC';
  const rows = await query(`${LISTING_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT 60`, params);
  return { listings: rows.map(fixListing) };
});

route('GET', '/api/listings/:id', {}, async (ctx) => {
  const id = Number(ctx.params.id);
  if (!Number.isInteger(id)) throw new HttpError(404, 'Listing not found');
  const [l] = await query(`${LISTING_SELECT} WHERE l.id=$1 AND l.status<>'removed'`, [id]);
  if (!l) throw new HttpError(404, 'Listing not found');
  const reviews = await query(`SELECT r.rating,r.body,r.created_at,u.name FROM reviews r JOIN users u ON u.id=r.buyer_id
    WHERE r.listing_id=$1 ORDER BY r.id DESC LIMIT 30`, [id]);
  const [sel] = await query(`SELECT u.id,u.shop_name,u.bio,u.created_at,
    (SELECT COALESCE(SUM(o.qty),0) FROM orders o WHERE o.seller_id=u.id) AS sold,
    (SELECT ROUND(AVG(r.rating),1) FROM reviews r JOIN listings x ON x.id=r.listing_id WHERE x.seller_id=u.id) AS rating
    FROM users u WHERE u.id=$1`, [l.seller_id]);
  return {
    listing: fixListing(l),
    reviews: reviews.map((r) => ({ ...r, created_at: iso(r.created_at), name: r.name.split(' ')[0] })),
    seller: { ...sel, created_at: iso(sel.created_at), rating: sel.rating === null ? null : Number(sel.rating) },
  };
});

route('GET', '/api/sellers/:id', {}, async (ctx) => {
  const id = Number(ctx.params.id);
  if (!Number.isInteger(id)) throw new HttpError(404, 'Seller not found');
  const [s] = await query(`SELECT u.id,u.shop_name,u.bio,u.created_at,
    (SELECT COALESCE(SUM(o.qty),0) FROM orders o WHERE o.seller_id=u.id) AS sold,
    (SELECT COUNT(*) FROM reviews r JOIN listings x ON x.id=r.listing_id WHERE x.seller_id=u.id) AS reviews,
    (SELECT ROUND(AVG(r.rating),1) FROM reviews r JOIN listings x ON x.id=r.listing_id WHERE x.seller_id=u.id) AS rating
    FROM users u WHERE u.id=$1 AND u.seller_status='approved'`, [id]);
  if (!s) throw new HttpError(404, 'Seller not found');
  return { seller: { ...s, created_at: iso(s.created_at), rating: s.rating === null ? null : Number(s.rating) } };
});

route('GET', '/api/top-sellers', {}, async () => ({
  sellers: (await query(`SELECT u.id,u.shop_name,u.bio,
    (SELECT COALESCE(SUM(o.qty),0) FROM orders o WHERE o.seller_id=u.id) AS sold,
    (SELECT ROUND(AVG(r.rating),1) FROM reviews r JOIN listings x ON x.id=r.listing_id WHERE x.seller_id=u.id) AS rating,
    (SELECT COUNT(*) FROM listings x WHERE x.seller_id=u.id AND x.status='active') AS listings
    FROM users u WHERE u.seller_status='approved' ORDER BY sold DESC, u.id LIMIT 6`))
    .map((s) => ({ ...s, rating: s.rating === null ? null : Number(s.rating) })),
}));

// ----- buying -----
route('POST', '/api/purchase', { auth: true }, async (ctx) => {
  const listingId = int(ctx.body.listingId, 'Listing', 1, 2147483647);
  const qty = int(ctx.body.qty, 'Quantity', 1, 50);
  const [l] = await query(`SELECT l.id,l.price_paise,l.status,l.seller_id,
    (SELECT COUNT(*) FROM keys k WHERE k.listing_id=l.id AND k.order_id IS NULL) AS stock FROM listings l WHERE l.id=$1`, [listingId]);
  if (!l || l.status !== 'active') throw new HttpError(404, 'Listing not available');
  if (l.seller_id === ctx.user.id) throw new HttpError(400, 'You cannot buy your own listing');
  if (l.stock < qty) throw new HttpError(409, l.stock ? `Only ${l.stock} in stock` : 'Out of stock');
  const total = l.price_paise * qty;
  if (ctx.user.balance < total) throw new HttpError(402, 'Not enough wallet balance. Add funds first.');
  const fee = Math.floor((total * COMMISSION_PCT) / 100);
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
  return { orderId: o.id };
});

route('GET', '/api/orders', { auth: true }, async (ctx) => ({ orders: await orderRowsFor('WHERE o.buyer_id=$1', [ctx.user.id], true) }));

route('POST', '/api/reviews', { auth: true }, async (ctx) => {
  const orderId = int(ctx.body.orderId, 'Order', 1, 2147483647);
  const rating = int(ctx.body.rating, 'Rating', 1, 5);
  const body = str(ctx.body.body, 600, 'Review', true);
  const [o] = await query('SELECT id,listing_id FROM orders WHERE id=$1 AND buyer_id=$2', [orderId, ctx.user.id]);
  if (!o) throw new HttpError(404, 'Order not found');
  const r = await query('INSERT INTO reviews(order_id,listing_id,buyer_id,rating,body) VALUES($1,$2,$3,$4,$5) ON CONFLICT (order_id) DO NOTHING RETURNING id',
    [o.id, o.listing_id, ctx.user.id, rating, body]);
  if (!r.length) throw new HttpError(409, 'You already reviewed this order');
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
  const [r] = await query('INSERT INTO listings(seller_id,title,category,description,price_paise) VALUES($1,$2,$3,$4,$5) RETURNING id',
    [ctx.user.id, str(ctx.body.title, 90, 'Title'), category, str(ctx.body.description, 800, 'Description', true), toPaise(ctx.body.price)]);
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
  const [t] = await query('SELECT COALESCE(SUM(total_paise-fee_paise),0) AS earned, COALESCE(SUM(qty),0) AS units FROM orders WHERE seller_id=$1', [ctx.user.id]);
  const w = await query('SELECT id,amount_paise,payout,status,created_at FROM withdrawals WHERE user_id=$1 ORDER BY id DESC LIMIT 30', [ctx.user.id]);
  const sales = await orderRowsFor('WHERE o.seller_id=$1', [ctx.user.id], false);
  return {
    earned: Number(t.earned), units: Number(t.units),
    withdrawals: w.map((x) => ({ ...x, created_at: iso(x.created_at) })),
    sales: sales.map(({ keys, buyer, ...s }) => ({ ...s, buyer: buyer.split(' ')[0] })),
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
  gmv_paise: await adminCount('SELECT COALESCE(SUM(total_paise),0) AS v FROM orders'),
  fees_paise: await adminCount('SELECT COALESCE(SUM(fee_paise),0) AS v FROM orders'),
  orders: await adminCount('SELECT COUNT(*) AS v FROM orders'),
  users: await adminCount('SELECT COUNT(*) AS v FROM users'),
  pendingDeposits: await adminCount("SELECT COUNT(*) AS v FROM deposits WHERE status='pending'"),
  pendingWithdrawals: await adminCount("SELECT COUNT(*) AS v FROM withdrawals WHERE status='pending'"),
  pendingSellers: await adminCount("SELECT COUNT(*) AS v FROM users WHERE seller_status='pending'"),
  deposits: (await query(`SELECT d.id,d.amount_paise,d.utr,d.status,d.created_at,u.email FROM deposits d JOIN users u ON u.id=d.user_id
    ORDER BY (d.status='pending') DESC, d.id DESC LIMIT 60`)).map((d) => ({ ...d, created_at: iso(d.created_at) })),
  withdrawals: (await query(`SELECT w.id,w.amount_paise,w.payout,w.status,w.created_at,u.email,u.shop_name FROM withdrawals w JOIN users u ON u.id=w.user_id
    ORDER BY (w.status='pending') DESC, w.id DESC LIMIT 60`)).map((d) => ({ ...d, created_at: iso(d.created_at) })),
  sellers: await query(`SELECT id,email,name,shop_name,bio,seller_status FROM users WHERE seller_status IN ('pending','approved','rejected')
    ORDER BY (seller_status='pending') DESC, id DESC LIMIT 60`),
  listings: (await query(`${LISTING_SELECT} ORDER BY l.id DESC LIMIT 80`)).map(fixListing),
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
    sendJson(res, 200, await matched.handler({ req, url, user, body, params }, res));
  } catch (e) {
    if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message });
    console.error(e);
    sendJson(res, 500, { error: 'Something went wrong' });
  }
}

module.exports = { handle, init, send, hashPassword, SITE_NAME, DEMO_MODE };
