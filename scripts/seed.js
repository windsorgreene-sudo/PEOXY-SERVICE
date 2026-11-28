'use strict';
// Demo data: sellers, listings, keys, past orders and reviews. Do NOT run this against a real store.
//   npm run seed
// Logins created:
//   buyer   demo@keyport.test   / demo12345   (wallet pre-loaded)
//   seller  seller@keyport.test / demo12345   (shop "Nimbus Proxies")
const crypto = require('node:crypto');
const { query, migrate } = require('../lib/db');
const { hashPassword } = require('../lib/app');

const PW = 'demo12345';
const COMMISSION = 10;
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (arr) => arr[rnd(0, arr.length - 1)];
const code = (prefix) => `${prefix}-${crypto.randomBytes(10).toString('hex').toUpperCase().match(/.{5}/g).join('-')}`;
const daysAgo = (d) => new Date(Date.now() - d * 86400000 - rnd(0, 80000000)).toISOString();

const sellers = [
  { email: 'seller@keyport.test', name: 'Arjun Mehta', shop: 'Nimbus Proxies', bio: 'Residential and mobile pools since 2021. Replacement within 24 hours if a key fails on first use.' },
  { email: 'gridline@keyport.test', name: 'Priya Nair', shop: 'Gridline Networks', bio: 'Datacenter ranges on our own ASN. Unmetered ports, clean subnets.' },
  { email: 'cobalt@keyport.test', name: 'Rohan Das', shop: 'Cobalt Mobile', bio: 'Real 4G/5G device farm across India. Rotating and sticky sessions.' },
  { email: 'orbit@keyport.test', name: 'Sana Qureshi', shop: 'Orbit ISP', bio: 'Static ISP proxies on native residential ASNs. Long-lived, low-fraud IPs.' },
  { email: 'tessera@keyport.test', name: 'Vikram Rao', shop: 'Tessera Labs', bio: 'SOCKS5 and developer-friendly pools with a documented API.' },
  { email: 'northwind@keyport.test', name: 'Meera Iyer', shop: 'Northwind IPs', bio: 'Budget bandwidth bundles for scraping and testing.' },
];

// [seller index, category, title, description, price (rupees), keys, popularity weight]
const listings = [
  [0, 'residential', 'Residential Rotating 1 GB', '190+ countries, city and ASN targeting, HTTP and SOCKS5. Bandwidth never expires.', 199, 60, 9],
  [0, 'residential', 'Residential Rotating 10 GB', 'Same pool as the 1 GB plan at a lower per-GB price. Sticky sessions up to 30 minutes.', 1499, 40, 7],
  [0, 'residential', 'Residential Rotating 50 GB', 'High-volume pack for large scraping jobs. Priority support included.', 6499, 15, 3],
  [0, 'mobile', 'Mobile 4G Dedicated Port, 7 days', 'One dedicated 4G device, unlimited bandwidth, IP rotation via API call.', 1299, 25, 5],
  [1, 'datacenter', 'Datacenter Shared, 100 IPs, 30 days', 'Shared pool of 100 IPv4 addresses, unmetered, US/EU/IN.', 799, 50, 8],
  [1, 'datacenter', 'Datacenter Dedicated IPv4 x10', 'Ten dedicated IPv4 addresses on a private /28. Whitelisting supported.', 1999, 30, 5],
  [1, 'datacenter', 'IPv6 Rotating Unlimited, 30 days', 'Huge IPv6 pool with per-request rotation. Check target IPv6 support first.', 349, 70, 4],
  [2, 'mobile', 'Mobile 5G Rotating 5 GB', 'Real carrier IPs from Jio, Airtel and Vi. Rotates every request or on timer.', 899, 35, 6],
  [2, 'mobile', 'Mobile 4G Sticky 30 days', 'Sticky mobile session with 24 hour IP hold. One concurrent thread per key.', 2499, 18, 4],
  [3, 'isp', 'Static ISP Single IP, 30 days', 'One static residential-ASN IP. Great for account management and long sessions.', 449, 45, 7],
  [3, 'isp', 'Static ISP x5 Bundle, 30 days', 'Five static ISP addresses in different /24 subnets.', 1899, 22, 4],
  [3, 'isp', 'Static ISP, India city-level, 30 days', 'City-level targeting across Mumbai, Delhi, Bengaluru and Hyderabad.', 599, 28, 3],
  [4, 'socks5', 'SOCKS5 Private Pool, 30 days', 'Private SOCKS5 with username/password auth and UDP support.', 699, 40, 5],
  [4, 'socks5', 'SOCKS5 + API Access, 90 days', 'Includes REST API for list and rotate. 90 days validity.', 1799, 20, 3],
  [5, 'other', 'Starter Bandwidth Pack 500 MB', 'Small pack to test integration before you buy more. Valid for 14 days.', 79, 80, 6],
  [5, 'datacenter', 'Datacenter Unlimited Threads, 7 days', 'Unlimited concurrent threads on shared datacenter pool, one week.', 249, 12, 2],
];

const reviewsBy = {
  5: ['Worked on first try, key redeemed instantly.', 'Fast delivery and the pool is clean. Will buy again.', 'Exactly as described. Support replied within an hour.', 'Great value for the price, no issues in a week of scraping.', 'Seller was responsive and the IPs have been stable.'],
  4: ['Good speeds, a few IPs were already flagged on one site.', 'Solid. Dashboard could be nicer but the proxies are fine.', 'Works well, rotation is a little slow at peak hours.'],
  3: ['Okay for the price. Had to ask for a replacement key once.', 'Average speeds, but the seller sorted it out quickly.'],
};

(async () => {
  await migrate();
  const hash = hashPassword(PW);
  const upsertUser = async (email, name, extra = {}) => {
    const [ex] = await query('SELECT id FROM users WHERE email=$1', [email]);
    if (ex) return ex.id;
    const [u] = await query(
      'INSERT INTO users(email,name,pass_hash,seller_status,shop_name,bio,balance) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [email, name, hash, extra.status || 'none', extra.shop || '', extra.bio || '', extra.balance || 0]);
    return u.id;
  };

  const sellerIds = [];
  for (const s of sellers) sellerIds.push(await upsertUser(s.email, s.name, { status: 'approved', shop: s.shop, bio: s.bio }));
  const demoBuyer = await upsertUser('demo@keyport.test', 'Demo Buyer', { balance: 500000 });
  const buyers = [];
  for (const n of ['Aditya', 'Kavya', 'Imran', 'Neha', 'Karthik', 'Isha', 'Dev', 'Tanvi', 'Yash', 'Pooja']) {
    buyers.push(await upsertUser(`${n.toLowerCase()}@buyers.test`, n + ' S.'));
  }

  const [{ c }] = await query('SELECT COUNT(*) AS c FROM listings');
  if (Number(c) > 0) { console.log('Listings already exist, skipping listing/order seeding.'); process.exit(0); }

  for (const [si, cat, title, desc, price, nKeys, weight] of listings) {
    const sellerId = sellerIds[si];
    const [l] = await query('INSERT INTO listings(seller_id,title,category,description,price_paise,created_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
      [sellerId, title, cat, desc, price * 100, daysAgo(rnd(20, 90))]);
    const prefix = cat.slice(0, 3).toUpperCase();
    const orders = rnd(1, 3) * weight;
    // stock = unsold keys + keys we hand out in historical orders
    const sold = [];
    for (let i = 0; i < orders; i++) sold.push(rnd(1, 3));
    const total = sold.reduce((a, b) => a + b, 0);
    for (let i = 0; i < nKeys + total; i++) {
      await query('INSERT INTO keys(listing_id,code) VALUES($1,$2) ON CONFLICT (code) DO NOTHING', [l.id, code(prefix)]);
    }
    for (const qty of sold) {
      const buyer = pick(buyers);
      const t = price * 100 * qty; const fee = Math.floor((t * COMMISSION) / 100);
      const ref = crypto.randomBytes(12).toString('hex');
      const [o] = await query(`INSERT INTO orders(ref,buyer_id,listing_id,seller_id,qty,total_paise,fee_paise,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [ref, buyer, l.id, sellerId, qty, t, fee, daysAgo(rnd(0, 45))]);
      await query(`UPDATE keys SET order_id=$1 WHERE order_id IS NULL AND id IN (SELECT id FROM keys WHERE listing_id=$2 AND order_id IS NULL ORDER BY id LIMIT $3)`,
        [o.id, l.id, qty]);
      await query('UPDATE users SET seller_balance=seller_balance+$1 WHERE id=$2', [t - fee, sellerId]);
      if (Math.random() < 0.55) {
        const rating = pick([5, 5, 5, 5, 4, 4, 3]);
        await query('INSERT INTO reviews(order_id,listing_id,buyer_id,rating,body,created_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (order_id) DO NOTHING',
          [o.id, l.id, buyer, rating, pick(reviewsBy[rating]), daysAgo(rnd(0, 40))]);
      }
    }
  }
  console.log('Demo data ready.\n  buyer : demo@keyport.test   / ' + PW + '\n  seller: seller@keyport.test / ' + PW + '\n  admin : your ADMIN_EMAIL / ADMIN_PASSWORD');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
