# Keyport: proxy key marketplace

A multi-seller marketplace for proxy access keys. No npm dependencies. Node 22.

- **Buyers:** browse, search and filter listings, pay from a wallet, receive keys instantly, leave verified reviews.
- **Sellers:** apply for a shop (admin approves), create listings, upload keys, track sales, request payouts.
- **Admin:** approve wallet deposits, seller applications and payouts, remove listings, see platform revenue.
- **Money flow:** buyer wallet is debited, seller balance is credited minus the platform fee (`COMMISSION_PCT`, default 10%).
- **3D:** hand-written WebGL globe in the hero (drag to rotate), CSS 3D tilt on cards, perspective reveal on scroll. No libraries.

Database: **SQLite** locally (built into Node 22), **Neon Postgres over HTTP** when `DATABASE_URL` is set (for Vercel).

## Run the demo locally

```bash
export ADMIN_EMAIL=admin@keyport.test ADMIN_PASSWORD='adminpass123' DEMO_MODE=1
npm run seed     # 6 sellers, 16 listings, ~590 keys, past orders and reviews
npm start        # http://localhost:3000
```

| Role | Login |
|---|---|
| Buyer (wallet pre-loaded) | `demo@keyport.test` / `demo12345` |
| Seller (Nimbus Proxies) | `seller@keyport.test` / `demo12345` |
| Admin | your `ADMIN_EMAIL` / `ADMIN_PASSWORD` |

`DEMO_MODE=1` adds an "Add demo funds" button and auto-approves new sellers. **Never enable it in production.**

## Deploy on Vercel

1. Push this repo to GitHub and import it at vercel.com/new. Framework preset **Other**, no build command.
2. Storage → Create → **Neon (Postgres)** and connect it to the project. This sets `DATABASE_URL`.
3. Environment variables:

   | Variable | Value |
   |---|---|
   | `ADMIN_EMAIL`, `ADMIN_PASSWORD` | your admin login (password 8+ characters) |
   | `SITE_NAME` | brand name (default Keyport) |
   | `PAYMENT_INSTRUCTIONS` | e.g. `Pay to shop@upi and enter the UTR below` |
   | `COMMISSION_PCT` | platform fee, default 10 |

4. Deploy. Tables are created on the first request.
5. **Optional demo on Vercel:** also set `DEMO_MODE=1`, then once from your own machine run
   `DATABASE_URL='<neon connection string>' npm run seed`. Remove `DEMO_MODE` before going live.

## How real money works

Payments are manual by design (no gateway needed):
1. Buyer pays you by UPI, then submits amount and UTR under **Wallet**.
2. You verify the transfer in **Admin → Deposits** and click Approve. The wallet is credited.
3. Sellers request a payout (**Seller dashboard → Payouts**). You pay them by UPI/bank and click **Mark paid**. Rejecting a payout refunds their balance.

Automatic payments can be added later by calling the same credit logic from a Razorpay/Stripe webhook.

## Limits and honest notes

- The Postgres path was tested against a simulated Neon endpoint, not a live Neon database. Do one test signup, deposit, purchase and payout after deploying.
- Login rate-limiting is per serverless instance, so best-effort only on Vercel.
- Not included yet: disputes/refunds on delivered keys, email notifications, password reset, seller payout holds.
- You are responsible for what is sold. Check the terms of the proxy providers whose keys sellers list.

## Docker (alternative host)

`docker build -t keyport . && docker run -p 3000:3000 -v shopdata:/data -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... keyport` (SQLite stored in `/data`).
