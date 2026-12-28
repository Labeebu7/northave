# Testing

## Run the tests

```bash
npm test
```

The suite uses Node's built-in `node:test` runner. It runs one file at a time (`--test-concurrency=1`) on Windows. Each test file creates a temporary database in the OS temp folder, starts the real Express app on an ephemeral port, and uses `fetch` with a cookie jar. `NODE_ENV=test` sets bcrypt to 4 rounds and disables job workers.

Current result: **57 tests, 57 passing** in 6 files.

```bash
npm run lint   # node --check on every server-side module
npm run build  # Vite production build of the storefront
```

## What is covered

- `tests/auth.test.js` — customer registration, login, logout, password rules, password reset, profile, admin login, admin access control, staff invites and acceptance, permissions, session revocation.
- `tests/catalog.test.js` — products, search, filters, sort, pagination, categories, collections, pages, navigation, SEO payloads, admin catalogue CRUD and stock adjustments.
- `tests/checkout.test.js` — cart add/update/remove, stock guards, shipping and tax by destination, promotions, validation, idempotent checkout, order creation, totals.
- `tests/orders.test.js` — order state machine, invalid transitions, shipping and delivery, cancellation and stock release, notes, customer orders, returns/RMA, cases and case events, refunds, duplicate detection, risk scoring.
- `tests/payments.test.js` — mock payment flow, test payment, Stripe webhook signature rejection and acceptance, duplicate webhook handling, manual payment, refunds through providers, reconciliation of stuck paid orders.
- `tests/system.test.js` — health, jobs and retries, webhooks list and reprocess, alerts, backups, reconciliation runs, security audit and error logs, sessions, settings groups and permissions, currencies/shipping/tax validation, expenses, analytics, AI unavailable responses, research status.

`tests/helpers.js` provides the environment setup, cookie-jar client, test app start, admin login, customer registration, addresses and the mock checkout helper.

## Manual checks performed on the final build

- Production server with the built frontend on `127.0.0.1:4100`.
- 107 HTTP checks: storefront HTML and assets, title/canonical/OG/JSON-LD injection, robots and sitemap, public API, cart estimate, checkout, mock payment, order lookup, customer account endpoints, all admin GET endpoints, settings save, AI "unavailable" responses, backup create and download, reconciliation, logout.
- Browser (Chromium): home, product, bag, checkout submitted as a guest, order confirmation, test payment to Confirmed/Paid, admin sign-in, dashboard, all 22 admin pages and their tabs, settings saved from the UI. No console errors.

## What is not covered

- Automated frontend tests (component or end-to-end).
- Real Stripe calls and real supplier calls (no accounts in this environment); adapter behaviour is tested with signatures and mocked events.
- Load or performance tests.

## Adding a test

1. Add a file `tests/<area>.test.js`.
2. Import helpers and call `setupEnv('<name>')` before importing server modules.
3. Start the app with `startTestApp(dir, config)` in `before`, stop it in `after`.
4. Use `makeClient(base)` for guest and customer sessions and `loginAdmin(client)` for staff.
5. Test through HTTP, not by calling services directly, so routes, validation and permissions are covered.

Keep tests independent: each test should set up the data it needs. Avoid depending on demo IDs where possible; fetch products by slug.
