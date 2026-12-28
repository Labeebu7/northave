# NORTHAVE Commerce

A complete, self-hosted ecommerce platform: a public storefront, an admin control centre, and the business operations behind them (orders, payments, suppliers, returns, refunds, support, expenses, analytics, AI assistants and system tools).

One Node.js service serves the API and the built storefront. Data lives in a local SQLite file (Node's built-in `node:sqlite`), so there is no separate database server. On Vercel the same app runs as one serverless function and keeps its database snapshots in MongoDB (see **Deployment** below).

> **Status:** storefront, admin centre, business logic and test suite are built and working. Real card payments, a live supplier API, AI text, real email delivery, research data and search-engine indexing need **your accounts and API keys**. Until you set them, each area shows a clear "awaiting configuration / unavailable" state. It never pretends to work. The five products and other content you see at first start are a **demo seed** so you can explore; replace them before launch.

## Quick start

Requires **Node.js 24 or newer** (uses `node:sqlite`).

```bash
npm install
cp .env.example .env        # edit secrets and ADMIN_EMAIL
npm run build               # build the storefront
npm start                   # http://127.0.0.1:4000
```

On first start the server creates the database, seeds demo data and creates the first administrator from `ADMIN_EMAIL`. If `ADMIN_BOOTSTRAP_PASSWORD` is empty, a one-time password is printed once in the server output. Sign in at `/account/login` with the admin email and password; the store opens the control centre for you. Change the password under **Security → Your password**.

Development (API on :4000, Vite on :5173): `npm run dev`.

## Live deployment (Vercel + MongoDB)

- Store: https://northave.vercel.app
- Admin: https://northave.vercel.app/admin
- Code: https://github.com/Labeebu7/northave (Vercel project `northave`)

How it runs: `api/index.js` is the single Vercel function. `server/lib/cloudStore.js` stores the SQLite database as compressed snapshots in MongoDB (`store_meta` + `northave_snapshots` bucket) under a short write lease. `vercel.json` sets the build, the `/api` rewrite, the SPA fallback and a daily cron call to `/api/cron/run`. Uploaded product images go to Vercel Blob when `BLOB_READ_WRITE_TOKEN` is set. Vercel environment variables hold the secrets; `.env` is not used there. Full steps and limits: `docs/DEPLOYMENT.md`, Option C.

## Verify

```bash
npm test      # backend tests (node:test)
npm run lint  # syntax-check server modules
npm run build # build the storefront
```

## What is included

- **Storefront** — home, shop with filters and search, categories, collections, product pages, bag, checkout with shipping, tax, promo codes and currencies, order confirmation and test payment (or Stripe), order tracking, support centre, account area (orders, returns, wishlist, addresses, profile, consent, data export, account deletion), CMS pages, newsletter, cookie consent.
- **Admin centre** (`/admin`) — dashboard, products, categories, collections, orders (state machine, shipping, notes, cases, refunds), returns and cases, refunds, customers, support tickets, promotions, suppliers, content, staff and roles, expenses, analytics, AI studio, settings, system (health, jobs, webhooks, alerts, backups, reconciliation), security (audit, sessions, errors, password).
- **Business logic** — order state machine, idempotent checkout, signed webhooks, risk scoring, duplicate detection, stock reservation, refunds, returns, cases, reconciliation, alerts, backups, job queue, audit and error logs.
- **SEO and accessibility** — server-injected titles, descriptions, canonical links, Open Graph, JSON-LD, sitemap, robots, indexing switch; landmarks, skip link, labelled forms.
- **Deployment** — Vercel + MongoDB serverless mode (`vercel.json`, `api/index.js`, `server/lib/cloudStore.js`), Dockerfile, docker-compose, production server, security headers, environment configuration.

## Structure

```
server/        Express 5 API, services, SQLite schema, CLI scripts
client/        React 19 + Vite 7 storefront and admin SPA
tests/         Backend tests (node:test) on a temporary database
docs/          Documentation
Dockerfile, docker-compose.yml, .env.example
```

## Documentation

[PROJECT_STATE](docs/PROJECT_STATE.md) · [DEVELOPMENT_PROGRESS](docs/DEVELOPMENT_PROGRESS.md) · [DECISIONS](docs/DECISIONS.md) · [REMAINING_TASKS](docs/REMAINING_TASKS.md) · [NEXT_SESSION](docs/NEXT_SESSION.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [DATABASE](docs/DATABASE.md) · [SECURITY](docs/SECURITY.md) · [DEPLOYMENT](docs/DEPLOYMENT.md) · [ENVIRONMENT](docs/ENVIRONMENT.md) · [INTEGRATIONS](docs/INTEGRATIONS.md) · [TESTING](docs/TESTING.md) · [TROUBLESHOOTING](docs/TROUBLESHOOTING.md) · [CHANGELOG](docs/CHANGELOG.md)

## Commands

| Command | Purpose |
| --- | --- |
| `npm start` | Start the production server (API + built storefront) |
| `npm run dev` | API watch + Vite dev server |
| `npm run build` | Build storefront into `client/dist` |
| `npm test` | Run backend tests |
| `npm run lint` | Syntax-check server, scripts and tests |
| `npm run seed` | Re-run demo seed (fills empty tables only) |
| `npm run admin:bootstrap` | Create or repair the initial administrator |
| `npm run backup` | Create a SQLite backup file |
| `npm run restore -- <file>` | Restore a backup (stop the server first) |
| `npm run reconcile` | Run reconciliation from the command line |
