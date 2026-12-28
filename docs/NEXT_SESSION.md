# Next session

How to pick this project up quickly, for you or another developer.

## First 10 minutes

```bash
cd C:/Users/labeebu/Desktop/store     # project folder
node -v                               # must be 24 or newer
npm test                              # expect 57 passing tests
npm run build                         # builds the storefront
npm start                             # http://127.0.0.1:4000
```

Open `http://127.0.0.1:4000` for the store and `/admin` for the control centre. If there is no administrator yet, set `ADMIN_EMAIL` in `.env` and start once; the bootstrap prints a one-time password or uses `ADMIN_BOOTSTRAP_PASSWORD`.

## Where things live

- `server/app.js` — middleware order, security headers, static storefront, SEO injection.
- `server/routes/` — public, auth/account, admin core, admin orders, admin content, admin system.
- `server/services/` — business logic. Start with `orders.js` (state machine), `checkout.js`, `payments.js`, `pricing.js`.
- `server/schema.sql` — all tables and indexes.
- `client/src/pages/` — storefront pages; `client/src/pages/admin/` — admin pages.
- `client/src/lib/` — API client, store context, formatting.
- `tests/` — backend test suite and helpers.

## Read first

1. `docs/PROJECT_STATE.md` — what works and what needs keys.
2. `docs/ARCHITECTURE.md` — request flow and services.
3. `docs/DATABASE.md` — tables and conventions.
4. `docs/DECISIONS.md` — why the system is shaped this way.

## Current status

- Version 1.0.0. Backend complete and tested. Frontend built and browser-checked.
- No known failing tests, no known runtime errors.
- Pending work is external: accounts, keys, real content, domain and legal review (see REMAINING_TASKS.md).

## Safe rules for changes

- Run `npm test` before and after a change; run `npm run build` for frontend changes.
- Do not put secrets in the database or in commits.
- Add new tables to `server/schema.sql` with `CREATE TABLE IF NOT EXISTS`; existing installs apply the file on every start, so keep statements idempotent.
- Do not change order statuses without updating `ORDER_TRANSITIONS` and the tests.
- Keep the demo seed idempotent; it runs on every start and must never overwrite real data.
- New admin endpoints go behind `requirePermission(...)`.
- Test money paths with the mock provider before touching Stripe.

## If something is broken

Check `docs/TROUBLESHOOTING.md`, then the admin **System → Overview** page (health, jobs, webhooks, alerts, errors). Server errors are in the error log under **Security → Error log** and in the terminal output.
