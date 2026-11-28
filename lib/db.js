'use strict';
// Database layer with two backends behind one async API:
//   - Postgres over Neon's HTTP SQL endpoint (when DATABASE_URL / POSTGRES_URL is set). No npm packages needed.
//   - Local SQLite via node:sqlite (otherwise). Used for local development and tests.
// All SQL is written to run on both. Placeholders are $1, $2, ...

const fs = require('node:fs');
const path = require('node:path');

const PG_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
const isPg = !!PG_URL;

class ConfigError extends Error {
  constructor(message) { super(message); this.name = 'ConfigError'; }
}

// Postgres type OIDs that must become JS numbers (the HTTP endpoint returns text values).
const NUMERIC_OIDS = new Set([20, 21, 23, 700, 701, 1700]);

let sqlite = null;
function sqliteDb() {
  if (sqlite) return sqlite;
  if (process.env.VERCEL) {
    throw new ConfigError('DATABASE_URL is not set. In Vercel open Storage, connect a Neon Postgres database to this project, then redeploy.');
  }
  const { DatabaseSync } = require('node:sqlite');
  const file = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'app.db');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  sqlite = new DatabaseSync(file);
  sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  return sqlite;
}
const toSqliteSql = (sql) => sql.replace(/\$(\d+)/g, '?$1');

// ----- Neon HTTP -----
let neonHost = null;
async function neonCall(payload, isBatch) {
  if (!neonHost) {
    try { neonHost = new URL(PG_URL).host; } catch { throw new ConfigError('DATABASE_URL is not a valid Postgres connection string.'); }
  }
  // Same headers the official Neon driver sends: raw text values and array rows. We parse them ourselves below.
  const headers = { 'Content-Type': 'application/json', 'Neon-Connection-String': PG_URL, 'Neon-Raw-Text-Output': 'true', 'Neon-Array-Mode': 'true' };
  if (isBatch) headers['Neon-Batch-isolation-level'] = 'ReadCommitted';
  const endpoint = process.env.NEON_SQL_ENDPOINT || `https://${neonHost}/sql`; // override is for local protocol tests
  let res;
  try { res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(payload) }); }
  catch (e) { throw new ConfigError('Cannot reach the database host from this server: ' + (e.cause && e.cause.code ? e.cause.code : e.message)); }
  let data = {};
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new Error('Database error: ' + (data.message || res.status));
  return data;
}
// Rows may arrive as arrays (with fields[]) or as objects. Numeric column types become JS numbers; the rest stay as text.
function neonRows(result) {
  const fields = result.fields || [];
  const names = fields.map((f) => f.name);
  const numeric = fields.map((f) => NUMERIC_OIDS.has(f.dataTypeID));
  const conv = (v, i) => (v !== null && v !== undefined && i >= 0 && numeric[i] ? Number(v) : v);
  return (result.rows || []).map((row) => {
    const out = {};
    if (Array.isArray(row)) names.forEach((n, i) => { out[n] = conv(row[i], i); });
    else for (const [k, v] of Object.entries(row)) out[k] = conv(v, names.indexOf(k));
    return out;
  });
}
const neonParams = (params) => params.map((p) => (p === null || p === undefined ? null : String(p)));

// ----- public API -----
/** Run one statement, return an array of row objects. */
async function query(sql, params = []) {
  if (isPg) {
    const r = await neonCall({ query: sql, params: neonParams(params) }, false);
    return neonRows(r);
  }
  const rows = sqliteDb().prepare(toSqliteSql(sql)).all(...params);
  return rows.map((r) => ({ ...r }));
}

/** Run several statements in ONE transaction. stmts = [{sql, params}]. Returns array of row arrays. */
async function batch(stmts) {
  if (isPg) {
    const r = await neonCall({ queries: stmts.map((s) => ({ query: s.sql, params: neonParams(s.params || []) })) }, true);
    return (r.results || []).map(neonRows);
  }
  const db = sqliteDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = stmts.map((s) => db.prepare(toSqliteSql(s.sql)).all(...(s.params || [])).map((x) => ({ ...x })));
    db.exec('COMMIT');
    return out;
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// ----- schema -----
const ID = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY';
const TS = isPg ? 'TIMESTAMPTZ NOT NULL DEFAULT now()' : 'TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP';
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users(id ${ID}, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, pass_hash TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0, seller_status TEXT NOT NULL DEFAULT 'none', shop_name TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '', balance BIGINT NOT NULL DEFAULT 0, seller_balance BIGINT NOT NULL DEFAULT 0,
    last_ref TEXT, created_at ${TS})`,
  `CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS listings(id ${ID}, seller_id INTEGER NOT NULL REFERENCES users(id), title TEXT NOT NULL,
    category TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', price_paise INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active', provider TEXT NOT NULL DEFAULT '', supplier_sub_id INTEGER, supplier_cat_id INTEGER,
    ext_stock INTEGER NOT NULL DEFAULT 0, cost_paise INTEGER NOT NULL DEFAULT 0, sync_tag TEXT, created_at ${TS})`,
  `CREATE TABLE IF NOT EXISTS orders(id ${ID}, ref TEXT UNIQUE NOT NULL, buyer_id INTEGER NOT NULL REFERENCES users(id),
    listing_id INTEGER NOT NULL REFERENCES listings(id), seller_id INTEGER NOT NULL REFERENCES users(id),
    qty INTEGER NOT NULL, total_paise BIGINT NOT NULL, fee_paise BIGINT NOT NULL, status TEXT NOT NULL DEFAULT 'completed',
    cost_paise BIGINT NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', op_id TEXT NOT NULL DEFAULT '', req TEXT NOT NULL DEFAULT '',
    created_at ${TS})`,
  `CREATE TABLE IF NOT EXISTS keys(id ${ID}, listing_id INTEGER NOT NULL REFERENCES listings(id), code TEXT UNIQUE NOT NULL,
    order_id INTEGER REFERENCES orders(id), created_at ${TS})`,
  `CREATE TABLE IF NOT EXISTS deliveries(id ${ID}, order_id INTEGER NOT NULL REFERENCES orders(id), code TEXT NOT NULL DEFAULT '',
    extra TEXT NOT NULL DEFAULT '', end_date TEXT NOT NULL DEFAULT '', created_at ${TS})`,
  `CREATE TABLE IF NOT EXISTS reviews(id ${ID}, order_id INTEGER UNIQUE NOT NULL REFERENCES orders(id),
    listing_id INTEGER NOT NULL REFERENCES listings(id), buyer_id INTEGER NOT NULL REFERENCES users(id),
    rating INTEGER NOT NULL, body TEXT NOT NULL DEFAULT '', created_at ${TS})`,
  `CREATE TABLE IF NOT EXISTS disputes(id ${ID}, order_id INTEGER UNIQUE NOT NULL REFERENCES orders(id),
    user_id INTEGER NOT NULL REFERENCES users(id), reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
    admin_note TEXT NOT NULL DEFAULT '', tag TEXT, created_at ${TS})`,
  `CREATE TABLE IF NOT EXISTS deposits(id ${ID}, user_id INTEGER NOT NULL REFERENCES users(id), amount_paise BIGINT NOT NULL,
    utr TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', tag TEXT, created_at ${TS})`,
  `CREATE TABLE IF NOT EXISTS withdrawals(id ${ID}, user_id INTEGER NOT NULL REFERENCES users(id), amount_paise BIGINT NOT NULL,
    payout TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', tag TEXT, created_at ${TS})`,
  // Inserting NULL here aborts the surrounding transaction. Used as an "assert" inside batches.
  'CREATE TABLE IF NOT EXISTS guard(x INTEGER NOT NULL)',
];
// Columns added after the first release. Applied one by one so existing databases upgrade in place.
const ADD_COLUMNS = [
  ['listings', 'provider', "TEXT NOT NULL DEFAULT ''"], ['listings', 'supplier_sub_id', 'INTEGER'], ['listings', 'supplier_cat_id', 'INTEGER'],
  ['listings', 'ext_stock', 'INTEGER NOT NULL DEFAULT 0'], ['listings', 'cost_paise', 'INTEGER NOT NULL DEFAULT 0'], ['listings', 'sync_tag', 'TEXT'],
  ['listings', 'image', 'TEXT'], ['listings', 'image_v', 'INTEGER NOT NULL DEFAULT 0'],
  ['orders', 'cost_paise', 'BIGINT NOT NULL DEFAULT 0'], ['orders', 'note', "TEXT NOT NULL DEFAULT ''"],
  ['orders', 'op_id', "TEXT NOT NULL DEFAULT ''"], ['orders', 'req', "TEXT NOT NULL DEFAULT ''"],
];
const INDEXES = [
  'CREATE INDEX IF NOT EXISTS idx_keys_free ON keys(listing_id, order_id)',
  'CREATE INDEX IF NOT EXISTS idx_keys_order ON keys(order_id)',
  'CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(buyer_id)',
  'CREATE INDEX IF NOT EXISTS idx_orders_seller ON orders(seller_id)',
  'CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status)',
  'CREATE INDEX IF NOT EXISTS idx_reviews_listing ON reviews(listing_id)',
  'CREATE INDEX IF NOT EXISTS idx_listings_seller ON listings(seller_id)',
  'CREATE INDEX IF NOT EXISTS idx_listings_provider ON listings(provider)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_listings_sub ON listings(supplier_sub_id)',
  'CREATE INDEX IF NOT EXISTS idx_deliveries_order ON deliveries(order_id)',
];
async function migrate() {
  await batch(SCHEMA.map((sql) => ({ sql })));
  for (const [t, c, def] of ADD_COLUMNS) {
    try { await query(`ALTER TABLE ${t} ADD COLUMN ${isPg ? 'IF NOT EXISTS ' : ''}${c} ${def}`); }
    catch (e) { if (!/duplicate column|already exists/i.test(e.message)) throw e; }
  }
  await batch(INDEXES.map((sql) => ({ sql })));
}

module.exports = { query, batch, migrate, isPg, ConfigError };
