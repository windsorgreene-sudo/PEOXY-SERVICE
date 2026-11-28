# Keyport: proxy and VPN key store

**Single-vendor by default:** only the admin sells. Every product belongs to the store and the store keeps 100% of each sale.
Add products in **Admin → Products** (your own keys) or import them with **Admin → Supplier → Sync catalog** (ProxyUniverse, fulfilled automatically).
A brand-new (empty) store creates a 47-product starter catalog on first start (VPN and proxy plans, no keys, placeholder prices). Set `AUTO_CATALOG=0` to disable. Upload product photos with **Admin → Products → Image**.
Set `SELLERS_ENABLED=1` to turn the old multi-seller marketplace back on (seller shops, applications, payouts, commission).


A multi-seller marketplace for proxy and VPN access keys, plus "Official" listings fulfilled live through the ProxyUniverse partner API. No npm dependencies. Node 22.

**Buyers:** browse by category or provider, search, filter, pay from a wallet, get keys instantly, download keys as .txt, review purchases, report a faulty key within 7 days.
**Sellers:** apply for a shop (admin approves), create listings, upload keys, track sales, request payouts.
**Official listings:** imported from ProxyUniverse. Price and stock are re-checked live on every purchase, the supplier is called with an idempotency key, and the buyer is refunded automatically if the supplier cannot deliver.
**Admin:** deposits, payouts, seller applications, listings, stuck supplier orders (retry or refund), disputes (refund or reject), supplier status and catalog sync.
**3D and art:** WebGL globe in the hero, CSS 3D tilt, generated SVG cover art for every provider and category. No libraries, no image files, no brand logos.

Database: **SQLite** locally, **Neon Postgres over HTTP** when `DATABASE_URL` is set. Existing databases are upgraded in place on start.

## Run the demo locally

```bash
export ADMIN_EMAIL=admin@keyport.test ADMIN_PASSWORD='adminpass123' DEMO_MODE=1
npm run seed     # 20 store products across providers, keys, orders, reviews
npm start        # http://localhost:3000
```

| Role | Login |
|---|---|
| Buyer (wallet pre-loaded) | `demo@keyport.test` / `demo12345` |
| Admin | your `ADMIN_EMAIL` / `ADMIN_PASSWORD` |

`DEMO_MODE=1` adds free demo funds and auto-approves sellers. Seed data uses fake keys and provider names as labels only. **Never enable demo mode or run the seed on a live store.**

## Connect ProxyUniverse (official listings)

1. In your Vercel project (or shell), set these environment variables. The API key goes only here, never in code or chat:

   | Variable | Value |
   |---|---|
   | `PROXYUNIVERSE_TOKEN` | your partner API key (the Bearer uuid) |
   | `PU_INR_RATE` | how many rupees one unit of the API's price currency is worth. Check the currency in the Swagger docs. Required, sync refuses to run without it |
   | `PU_MARKUP_PCT` | your margin on top of cost, default 25 |

2. Open **Admin → Supplier**. Check that status shows configured, reachable, and your supplier balance.
3. Click **Sync catalog**. Every plan becomes an official listing with `price = cost × rate × (1 + margin)`, rounded up to a whole rupee. Categories are mapped to Residential, Datacenter, Mobile, ISP, SOCKS5, VPN or Other from the supplier's category text, and the supplier's `provider` becomes the listing's provider.
4. Keep the supplier wallet funded. If it runs out, buyers see "temporarily unavailable" and are not charged.

How a purchase works:
1. Wallet is debited and an order is created as `processing` in one transaction.
2. Supplier `POST /purchase` is called with `Idempotency-Key = order ref`.
3. Success: keys are stored, order is `completed`. Definite supplier error (for example `SUB_ALREADY_SOLD`): order is `failed` and the buyer is refunded automatically.
4. Timeout, 5xx or unreadable reply: retried once with the same key, then the order moves to `review` with the money held. Use **Admin → Orders → Retry** (safe, same key) or **Refund**.

## Deploy on Vercel

1. Push to GitHub and import at vercel.com/new. Framework preset **Other**, no build command.
2. Storage → **Neon (Postgres)** and connect it. This sets `DATABASE_URL`.
3. Environment variables:

   | Variable | Purpose |
   |---|---|
   | `ADMIN_EMAIL`, `ADMIN_PASSWORD` | admin login (password 8+ characters) |
   | `SITE_NAME` | brand name |
   | `PAYMENT_INSTRUCTIONS` | text shown on the Wallet page, e.g. `Pay to shop@upi and enter the UTR` |
   | `COMMISSION_PCT` | fee on seller sales, default 10 |
   | `PROXYUNIVERSE_TOKEN`, `PU_INR_RATE`, `PU_MARKUP_PCT` | supplier (optional) |

4. Deploy. Tables are created or upgraded on the first request. Health check: `/api/health`.
5. Optional public demo: also set `DEMO_MODE=1` and run `DATABASE_URL='<neon string>' npm run seed` once from your machine. Remove `DEMO_MODE` before going live.

## Real money

Payments are manual: buyer pays by UPI and submits the UTR, you verify and approve under **Admin → Deposits**. Sellers request payouts, you pay them and mark **Paid**. A payment gateway can call the same wallet-credit logic later.

## Before you go live (checklist)

- Change `ADMIN_PASSWORD`, set `PAYMENT_INSTRUCTIONS`, leave `DEMO_MODE` unset, do not run the seed.
- Do one real test: signup, deposit, approve, buy, report problem, refund. The Postgres path was tested against a simulated Neon endpoint, and the supplier path against a simulated ProxyUniverse server, not the live services.
- Compare the first sync with the supplier's Swagger. If the response shape differs, the sync error shows the first 200 characters of what came back.
- Check the supplier's terms allow reselling, and that you have the right to use each provider name. Provider names here are labels, not logos.
- Add terms of service, a refund policy and a privacy policy page for your jurisdiction. Not included.
- Login rate-limiting is per serverless instance. Add Vercel firewall rules for stronger protection.
- Not included: email notifications, password reset by email, payment gateway, seller payout holds.

## Troubleshooting

- **"DATABASE_URL is not set"**: connect Neon under Vercel → Storage, then redeploy (env vars apply only to new deployments).
- **"Server error 404 on /api/..."**: the API function was not deployed. Check that `api/index.js` and `vercel.json` are in the repo root and the Root Directory setting in Vercel is empty.
- **"Something went wrong"** with no detail: open Vercel → Deployments → Functions logs. Set `DEBUG_ERRORS=1` temporarily to show the error text in the browser, then remove it.

## Docker (alternative host)

`docker build -t keyport . && docker run -p 3000:3000 -v shopdata:/data -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... keyport` (SQLite in `/data`).
