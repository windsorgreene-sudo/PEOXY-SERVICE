'use strict';
// Adds sample products and fake keys for testing. Do NOT run this against production.
const crypto = require('node:crypto');
const { query, migrate } = require('../lib/db');

const plans = [
  ['Residential Proxy 1GB', 'Rotating residential IPs, 190+ countries.', '30 days', 199, 30],
  ['Residential Proxy 10GB', 'Best value for scraping and automation.', '30 days', 1499, 20],
  ['Datacenter Proxy Unlimited', 'Fast, unlimited-bandwidth datacenter IPs.', '30 days', 799, 15],
];
const rand = () => crypto.randomBytes(8).toString('hex').toUpperCase().match(/.{4}/g).join('-');

(async () => {
  await migrate();
  for (const [name, desc, dur, price, n] of plans) {
    let [p] = await query('SELECT id FROM products WHERE name=$1', [name]);
    if (!p) [p] = await query('INSERT INTO products(name,description,duration,price_paise) VALUES($1,$2,$3,$4) RETURNING id', [name, desc, dur, price * 100]);
    for (let i = 0; i < n; i++) await query('INSERT INTO keys(product_id,code) VALUES($1,$2) ON CONFLICT (code) DO NOTHING', [p.id, 'DEMO-' + rand()]);
  }
  console.log('Seeded sample products and keys.');
})().catch((e) => { console.error(e); process.exit(1); });
