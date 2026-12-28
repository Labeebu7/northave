# Changelog

All notable changes to NORTHAVE Commerce.

## 1.1.0 — 2026-12-28

### Added

- Serverless hosting on Vercel with MongoDB: `api/index.js` function entry, `vercel.json` (routing, build, daily cron), `server/lib/cloudStore.js` (snapshot store with a write lease in MongoDB).
- Product image uploads to Vercel Blob when `BLOB_READ_WRITE_TOKEN` is set.
- Cron endpoint accepts `GET /api/cron/run` with `Authorization: Bearer $CRON_SECRET` (Vercel Cron) and runs recurring jobs first.
- Tests: `tests/cloud.test.js` (5 tests) covers bootstrap, snapshot save, second instance, failed request, cron and busy lease with a stand-in MongoDB driver.
- `.env.example` and docs: Vercel + MongoDB section in DEPLOYMENT, ENVIRONMENT and ARCHITECTURE.

### Changed

- `server/db.js` can swap the SQLite file at runtime (reopen, change counter, checkpoint) without changing call sites.
- `server/config.js` uses `/tmp/northave` on Vercel and reads `MONGODB_URI`, `MONGODB_DB`, `BLOB_READ_WRITE_TOKEN`.
- Break-glass: `engines.node` is now `24.x`.

## 1.0.0 — 2026-12-27

First complete release.

### Added

- Storefront: home with CMS sections, shop with search/filter/sort, categories, collections, product pages, bag, checkout, guest order confirmation, order tracking, support centre and tickets, account area (orders, returns, wishlist, addresses, profile, consent, data export, deletion), CMS pages, newsletter, cookie consent, currency display.
- Admin centre: dashboard, products, categories, collections, orders with state machine and shipping, cases and returns, refunds, customers, support tickets, promotions, suppliers, content (pages, menus, homepage), staff and roles with invitations, expenses, analytics, AI studio, settings, system, security.
- Commerce engine: server-side pricing, shipping zones and methods, tax rules, promotions, stock reservation and inventory movements, idempotent checkout, risk scoring and duplicate detection.
- Payments: mock (test mode), Stripe PaymentIntents with signed webhooks and refunds, manual offline payments.
- Suppliers: mock, manual and Printful adapters, order submission, inventory sync, signed webhooks.
- Reliability: job queue and worker, retries, recurring jobs, cron endpoint, backups with retention and restore, reconciliation with safe auto-repair, alerts, audit/error/email logs.
- AI: status, product content, SEO suggestions, support drafts, business brief, request log; research providers and deterministic scoring.
- SEO: sitemap, robots, per-route titles, descriptions, canonical links, Open Graph, Twitter cards, JSON-LD, indexing switch.
- Security: bcrypt passwords, sessions, permission-based roles, invite-only staff, CSRF origin check, rate limits, security headers and CSP, webhook signatures.
- Deployment: Dockerfile, docker-compose, `.dockerignore`, build scripts, health check.
- Documentation: 15 documents covering state, progress, decisions, architecture, database, security, deployment, environment, integrations, testing, troubleshooting and this changelog.

### Fixed during final verification

- `formatDateTime` was missing from the frontend format helpers, which broke the build.
- `index.html` linked a stylesheet that the build did not produce.
- The order page's test-payment button sent an invented payment reference, so the server returned 404 instead of confirming the payment.
- Guest order lookup showed an empty delivery address instead of the city and country.

### Known limitations

- SQLite single-server design.
- Stripe is the only real payment adapter.
- Tax uses the configured rate table only.
- No automated frontend tests.
- External integrations require the owner's accounts and keys.
