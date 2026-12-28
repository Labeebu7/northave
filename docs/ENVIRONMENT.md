# Environment variables

Copy `.env.example` to `.env`. The server loads `.env` at start but never overrides variables already set by the shell. Defaults shown are what the code uses when a variable is missing.

## Core

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | `production` enables Secure cookies, CSP, HSTS and static storefront serving |
| `PORT` | `4000` | HTTP port |
| `HOST` | `127.0.0.1` | Interface to bind. Use `0.0.0.0` in a container |
| `APP_URL` | `http://127.0.0.1:4000` | Public URL used for canonical links, sitemap, emails and invite links |
| `TRUST_PROXY` | `0` | Set `1` only behind a trusted reverse proxy |
| `DATABASE_PATH` | `./data/northave.db` | SQLite file (absolute or relative to the project) |

## Secrets and administrator

| Variable | Default | Purpose |
| --- | --- | --- |
| `SESSION_SECRET` | dev placeholder | Session signing/pepper; set a long random value |
| `ADMIN_INVITE_PEPPER` | dev placeholder | Extra secret for invitation token hashes |
| `CRON_SECRET` | dev placeholder | Shared secret for `POST /api/cron/run` |
| `ADMIN_EMAIL` | empty | Email for the first administrator |
| `ADMIN_BOOTSTRAP_PASSWORD` | empty | Password for the first administrator; empty = generated and printed once |

## Serverless hosting (Vercel + MongoDB)

Leave these empty for local, Docker and plain-server hosting.

| Variable | Default | Purpose |
| --- | --- | --- |
| `MONGODB_URI` | empty | MongoDB connection string. When set, `api/index.js` stores the database as snapshots in MongoDB |
| `MONGODB_DB` | `northave` | MongoDB database name |
| `BLOB_READ_WRITE_TOKEN` | empty | Vercel Blob token for uploaded product images; Vercel adds it when a Blob store is connected |

Vercel sets `VERCEL=1`. In that mode the database, uploads and backup folders default to `/tmp/northave` because the project folder is read-only.

## Payments

| Variable | Default | Purpose |
| --- | --- | --- |
| `PAYMENT_PROVIDER` | `mock` | `mock`, `stripe` or `manual` (the admin setting can override) |
| `PAYMENT_TEST_MODE` | `true` | Test mode never moves real money |
| `PAYMENT_WEBHOOK_SECRET` | dev placeholder | HMAC secret for mock/provider webhooks |
| `STRIPE_SECRET_KEY` | empty | Stripe secret key (`sk_test_...` or `sk_live_...`) |
| `STRIPE_WEBHOOK_SECRET` | empty | Stripe webhook signing secret (`whsec_...`) |
| `STRIPE_PUBLISHABLE_KEY` | empty | Publishable key (`pk_...`); can also be set in the admin |

## Suppliers

| Variable | Default | Purpose |
| --- | --- | --- |
| `SUPPLIER_DEFAULT_ADAPTER` | `mock` | Adapter used for new supplier defaults |
| `SUPPLIER_WEBHOOK_SECRET` | dev placeholder | HMAC secret for supplier webhooks (`x-supplier-signature`) |
| `PRINTFUL_API_KEY` | empty | Printful API token |
| `PRINTFUL_STORE_ID` | empty | Printful store identifier |

## AI and research

| Variable | Default | Purpose |
| --- | --- | --- |
| `AI_API_KEY` | empty | OpenAI-compatible API key; without it AI reports unavailable |
| `AI_BASE_URL` | `https://api.openai.com/v1` | Compatible endpoint |
| `AI_MODEL` | empty | Model ID, for example `gpt-4o-mini` |
| `EBAY_CLIENT_ID` / `EBAY_CLIENT_SECRET` | empty | eBay Browse API research |
| `SERPAPI_KEY` | empty | SerpApi Google Shopping research |
| `KEEPA_API_KEY` | empty | Keepa product data research |
| `DATAFORSEO_LOGIN` / `DATAFORSEO_PASSWORD` | empty | DataForSEO Labs research |
| `PRINTFUL_CATALOG_TOKEN` | empty | Printful catalogue data (optional) |

## Email

| Variable | Default | Purpose |
| --- | --- | --- |
| `EMAIL_PROVIDER` | `console` | `console` (log only) or `resend` |
| `EMAIL_FROM` | `hello@example.com` | Sender address; must be verified with your provider |
| `RESEND_API_KEY` | empty | Resend API key |

## Jobs and reliability

| Variable | Default | Purpose |
| --- | --- | --- |
| `JOBS_ENABLED` | `true` | Run the in-process job worker |
| `JOBS_INTERVAL_MS` | `15000` | Worker poll interval |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| `BACKUP_RETENTION_DAYS` | `14` | Delete backups older than this |

## Notes

- The admin Settings page controls behaviour that is safe to store in the database (store details, appearance, provider choice, AI on/off, automation thresholds, tax and shipping rules, maintenance mode, SEO). Credentials stay in the environment.
- Changing a secret requires a restart. Changing a setting applies immediately.
- Running `npm test` sets its own test environment and a temporary database; it never touches your real data.
