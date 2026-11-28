# CDK Key Marketplace

A store for selling proxy-service CDK (redeem) keys. No npm dependencies. Node 22.

- **Local:** SQLite (built into Node 22). Zero setup.
- **Vercel:** Neon Postgres, queried over HTTP with `fetch`.

The backend picks the database automatically: if `DATABASE_URL` is set it uses Postgres, otherwise SQLite.

## Deploy on Vercel

1. **Push this folder to GitHub.**
2. **Create a database.** In the Vercel dashboard: Storage → Create → **Neon (Postgres)**, and connect it to your project. This sets `DATABASE_URL` for you. (Or create a Neon project yourself and paste its connection string as `DATABASE_URL`.)
3. **Import the repo** at vercel.com/new. Framework preset: **Other**. Leave build settings empty (`vercel.json` already sets the output directory).
4. **Set environment variables** (Project → Settings → Environment Variables):

   | Variable | Value |
   |---|---|
   | `ADMIN_EMAIL` | your login email |
   | `ADMIN_PASSWORD` | a strong password, 8+ characters |
   | `SITE_NAME` | your brand name |
   | `PAYMENT_INSTRUCTIONS` | e.g. `Pay to shop@upi and enter the UTR below` |

   Do **not** set `DEMO_MODE`.
5. **Deploy.** Tables are created automatically on the first request. Open the site, log in with the admin email, go to **Admin**, create products and upload keys.
6. Add your domain under Project → Settings → Domains.

## How orders work

1. Customer picks a plan, pays via your UPI/bank details, and enters the transaction ID.
2. Order shows as **pending** in Admin. After you confirm the money arrived, click **Approve**.
3. Keys are assigned in one transaction and appear in the customer's **My orders**.

## Run locally

```bash
export ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a-strong-password'
npm run seed        # optional: sample products and fake keys (testing only)
npm start           # http://localhost:3000
```

## Environment variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` / `POSTGRES_URL` | Neon connection string. If unset, local SQLite is used |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Creates/promotes the admin account on start |
| `SITE_NAME`, `PAYMENT_INSTRUCTIONS` | Branding and checkout text |
| `DB_PATH` | SQLite file (local/Docker only) |
| `DEMO_MODE=1` | **Testing only.** Delivers keys with no payment |

## Docker (alternative to Vercel)

`docker build -t shop . && docker run -p 3000:3000 -v shopdata:/data -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... shop`. Data is stored in SQLite under `/data`.

## Limitations

- Login rate-limiting is per serverless instance, so it is only best-effort on Vercel. Add Vercel's WAF/rate-limit rules for stronger protection.
- No automatic payments, email delivery, password reset, or multi-seller support yet.
- Postgres mode was tested against a simulated Neon endpoint, not a live database. Check the first signup, order and approve flow after deploying.
