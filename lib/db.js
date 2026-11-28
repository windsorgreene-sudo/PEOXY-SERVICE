'use strict';
// Database layer with two backends behind one async API:
//   - Postgres over Neon's HTTP SQL endpoint (when DATABASE_URL / POSTGRES_URL is set). No npm packages needed.
//   - Local SQLite via node:sqlite (otherwise). Used for local development and tests.
// All SQL is written to run on both. Placeholders are $1, $2, ...

const fs = require('node:fs');
const path = require('node:path');

const PG_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
const isPg = !!PG_URL;

// Postgres type OIDs that must become JS numbers (the HTTP endpoint returns text values).
const NUMERIC_OIDS = new Set([20, 21, 23, 700, 701, 1700]);

let sqlite = null;
function sqliteDb() {
  if (sqlite) return sqlite;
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
  if (!neonHost) neonHost = new URL(PG_URL).host;
  const headers = { 'Content-Type': 'application/json', 'Neon-Connection-String': PG_URL };
  if (isBatch) headers['Neon-Batch-isolation-level'] = 'ReadCommitted';
  const endpoint = process.env.NEON_SQL_ENDPOINT || `https://${neonHost}/sql`; // override is for local protocol tests
  const res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(payload) });
  let data = {};
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new Error('Database error: ' + (data.message || res.status));
  return data;
}
function neonRows(result) {
  const numericCols = new Set((result.fields || []).filter((f) => NUMERIC_OIDS.has(f.dataTypeID)).map((f) => f.name));
  return (result.rows || []).map((row) => {
    const out = {};
    for (const [k, v] of Object.entries(row)) out[k] = v !== null && numericCols.has(k) ? Number(v) : v;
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
    status TEXT NOT NULL DEFAULT 'active', created_at ${TS})`,
  `CREATE TABLE IF NOT EXISTS orders(id ${ID}, ref TEXT UNIQUE NOT NULL, buyer_id INTEGER NOT NULL REFERENCES users(id),
    listing_id INTEGER NOT NULL REFERENCES listings(id), seller_id INTEGER NOT NULL REFERENCES users(id),
    qty INTEGER NOT NULL, total_paise BIGINT NOT NULL, fee_paise BIGINT NOT NULL, status TEXT NOT NULL DEFAULT 'completed',
    created_at ${TS})`,
  `CREATE TABLE IF NOT EXISTS keys(id ${ID}, listing_id INTEGER NOT NULL REFERENCES listings(id), code TEXT UNIQUE NOT NULL,
    order_id INTEGER REFERENCES orders(id), created_at ${TS})`,
  `CREATE TABLE IF NOT EXISTS reviews(id ${ID}, order_id INTEGER UNIQUE NOT NULL REFERENCES orders(id),
    listing_id INTEGER NOT NULL REFERENCES listings(id), buyer_id INTEGER NOT NULL REFERENCES users(id),
    rating INTEGER NOT NULL, body TEXT NOT NULL DEFAULT '', created_at ${TS})`,
  `CREATE TABLE IF NOT EXISTS deposits(id ${ID}, user_id INTEGER NOT NULL REFERENCES users(id), amount_paise BIGINT NOT NULL,
    utr TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', tag TEXT, created_at ${TS})`,
  `CREATE TABLE IF NOT EXISTS withdrawals(id ${ID}, user_id INTEGER NOT NULL REFERENCES users(id), amount_paise BIGINT NOT NULL,
    payout TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', tag TEXT, created_at ${TS})`,
  // Inserting NULL here aborts the surrounding transaction. Used as an "assert" inside batches.
  'CREATE TABLE IF NOT EXISTS guard(x INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS idx_keys_free ON keys(listing_id, order_id)',
  'CREATE INDEX IF NOT EXISTS idx_keys_order ON keys(order_id)',
  'CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(buyer_id)',
  'CREATE INDEX IF NOT EXISTS idx_orders_seller ON orders(seller_id)',
  'CREATE INDEX IF NOT EXISTS idx_reviews_listing ON reviews(listing_id)',
  'CREATE INDEX IF NOT EXISTS idx_listings_seller ON listings(seller_id)',
];
async function migrate() {
  await batch(SCHEMA.map((sql) => ({ sql })));
}

module.exports = { query, batch, migrate, isPg };
