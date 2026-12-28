# Architecture

## Shape

```
Browser ──> Express 5 (server/app.js)
              ├─ security headers, request id, access log
              ├─ cookie parser, JSON body, CSRF origin check
              ├─ attachAuth (customer + admin session resolution)
              ├─ /robots.txt, /sitemap.xml
              ├─ /uploads (static files)
              ├─ /api  ──> public, auth/account, admin routers ──> services ──> SQLite
              └─ client/dist (static + SPA shell with injected SEO tags)
```

One process serves the API and the built React app. Node's built-in `node:sqlite` stores data in one file (`data/northave.db` by default) with WAL mode.

## Serverless mode (Vercel + MongoDB)

On Vercel there is no long-running process and no permanent disk. `api/index.js` wraps the same Express app and `server/lib/cloudStore.js` moves the database file to MongoDB:

- `store_meta` (one document) holds the snapshot version and a 12-second write lease. `findOneAndUpdate` makes the lease atomic across function instances.
- `northave_snapshots` GridFS bucket holds gzip-compressed snapshots. Only the latest is used; the last five are kept.
- Each request: take the lease → download the snapshot if the version is newer than the local copy → run the Express app on a local SQLite file in `/tmp` → if rows changed, checkpoint, compress, upload, bump the version, release the lease → send the response. A failed save sends a 500 and does not confirm the action. A held lease returns `503 store_busy` after a short wait.
- The first request on an empty MongoDB seeds the demo data and the first administrator, then saves snapshot 1.
- Uploaded images go to Vercel Blob when `BLOB_READ_WRITE_TOKEN` is set. Vercel Cron calls `GET /api/cron/run` daily with `Authorization: Bearer $CRON_SECRET`.
- `client/dist` is served by Vercel as static files; SPA routes rewrite to `/index.html`. The Express server still serves everything in local and Docker mode.

This keeps every service and route unchanged: the storefront, admin, checkout, jobs and tests run on the same SQLite SQL code.

## Request lifecycle

1. Security headers and a request ID are set. In production a strict CSP allows only the app, Stripe.js and Stripe frames.
2. JSON is parsed. `/api/webhooks/*` keeps the raw body for signature verification.
3. State-changing `/api` calls with a foreign `Origin` are rejected (CSRF defence).
4. `attachAuth` loads `req.customer` and `req.admin` from signed-in session cookies.
5. Rate limits apply to sensitive routes (login, register, password reset, checkout, lookup, webhooks, cron).
6. Route handlers validate input with zod, call a service, and return JSON or a structured error `{ error: { code, message, details } }`.
7. The SPA shell is served for page paths with injected title, meta, canonical, Open Graph, Twitter and JSON-LD tags for that route.

## Backend layers

- **Routes** (`server/routes/`): input validation, permissions, HTTP shape.
  - `public.js` — storefront, cart, checkout, orders lookup, support, newsletter, consent, webhooks, cron.
  - `auth.js` — customer auth and account.
  - `adminAuth.js` — admin login, logout, me, invites.
  - `adminCore.js` — dashboard, uploads, products, categories, collections.
  - `adminOrders.js` — orders, cases, refunds, customers, tickets.
  - `adminContent.js` — promotions, pages, menus, homepage, settings, currencies, shipping, tax, suppliers, staff, roles, invites, expenses.
  - `adminSystem.js` — AI, analytics, system health/jobs/webhooks/alerts/backups/reconciliation, security logs, password.
- **Services** (`server/services/`):
  - `cart.js`, `pricing.js` — cart view, discounts, shipping, tax, totals.
  - `checkout.js` — validate cart, create order, reserve stock, start payment.
  - `orders.js` — state machine, events, shipping, cancellation, fulfilment.
  - `payments.js` — adapter interface (mock, Stripe, manual), webhook handling, test payment.
  - `inventory.js` — stock reservation, release, adjustments, movements.
  - `refunds.js`, `cases.js` — refunds, returns/RMA, cases and events.
  - `suppliers.js`, `fulfillment.js` — adapters, order submission, inventory sync.
  - `fraud.js` — risk scoring and duplicate detection.
  - `emails.js` — console and Resend adapters and templates.
  - `ai.js`, `research.js` — AI tools, BI summary, research providers, deterministic scoring.
  - `jobs.js`, `jobHandlers.js` — queue, worker, retries, recurring jobs.
  - `backup.js`, `reconciliation.js`, `health.js` — reliability.
  - `seo.js` — sitemap, robots, per-route meta injection.
  - `seed.js`, `bootstrap.js` — idempotent demo data and first administrator.
- **Libraries** (`server/lib/`): auth and sessions, HTTP errors, zod helpers, settings groups and defaults, audit log, logger, rate limiter.
- **Database** (`server/db.js`): thin helpers (`get`, `all`, `run`, `tx`), WAL, foreign keys, busy timeout, nested transactions.

## Frontend

- React 19 + react-router-dom 7, hand-written CSS design system (`client/src/styles.css`).
- `client/src/lib/store.jsx` holds settings, cart, admin state, currencies and toasts; `useApi(path)` fetches and reloads data.
- `client/src/lib/api.js` is a fetch wrapper (`get/post/put/patch/del`) with error parsing and image upload.
- Storefront pages live in `client/src/pages/`, admin pages in `client/src/pages/admin/`.
- Admin navigation is filtered by permissions (`can(admin, perm)`), and the API enforces the same permissions.

## SEO

`server/services/seo.js` builds sitemap and robots from the database, and injects per-route metadata into `client/dist/index.html`: title, description, canonical, Open Graph, Twitter card and JSON-LD (Organization, WebSite, Product, Breadcrumb). Indexing follows the `seo.index_enabled` setting.

## Background work

- `jobs` table plus an in-process worker started by `server/index.js` (interval `JOBS_INTERVAL_MS`).
- Handlers: supplier submission, inventory sync, reconciliation, backup, abandoned carts, cleanup. Failed jobs retry with backoff; admins can retry from the System page.
- Recurring jobs: reconciliation and abandoned carts hourly; backup and cleanup daily.
- `POST /api/cron/run` (header `x-cron-secret`) runs due jobs on demand, optionally with reconciliation.

## Data and money flow

1. Cart rows reference products; stock is checked against reserved quantities.
2. Checkout recomputes totals on the server (never trusts the client), creates the order and items in one transaction and reserves stock.
3. Payment adapter creates a payment record (mock reference or Stripe PaymentIntent).
4. A signed webhook (or the test-pay simulation) confirms the payment; the order moves to confirmed and a confirmation email is logged or sent.
5. Fulfilment submits to a supplier or waits for staff; shipment and delivery write events and emails.
6. Refunds go through the payment adapter, update order/refund totals and optionally restock; cases record the reason and history.

## Trust boundaries

- The client never sees secrets. Amounts, stock and permissions are always checked server-side.
- Webhooks are untrusted until the HMAC signature verifies.
- AI output is untrusted text; a person applies it.
