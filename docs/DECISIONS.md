# Decisions

## D1 — One Node service with SQLite (`node:sqlite`)

Express 5 API and built storefront in one process. Data in a local SQLite file with WAL and foreign keys. Why: no external infrastructure, single-file backups, transactional order and stock logic, no native build. Consequence: ideal for one store on one server; very high concurrency would need another database.

## D2 — React 19 + Vite 7, hand-written CSS

No UI framework. Why: control of the editorial look and a small dependency tree. The built SPA is served by Express with server-injected SEO tags, so crawlers get real titles and JSON-LD without a server-rendering framework.

## D3 — Money in integer cents; one base currency

All amounts are integer cents in the base currency (USD). Other currencies convert display prices only; orders are charged in the base currency. Why: no floating-point errors, no exchange-rate settlement complexity.

## D4 — Explicit order state machine

`ORDER_TRANSITIONS` in `server/services/orders.js` lists allowed moves; anything else is a 409. Every change writes an order event. Why: safe fulfilment and a complete history.

## D5 — Idempotent checkout

`POST /api/checkout` accepts an `Idempotency-Key`; responses are stored 24 hours and replayed. Why: prevents duplicate orders from double clicks or retries.

## D6 — Payment adapters, mock is the safe default

`mock`, `stripe` and `manual` share one interface. Default is mock in test mode. "Pay now (test)" shows only for mock + test mode. Why: full lifecycle testing with no keys and no real charges.

## D7 — Webhooks stored raw, verified, processed once

Every event is stored with signature validity. Invalid signatures are rejected. Duplicate IDs are ignored. Valid failed events can be reprocessed. Why: auditability and safe recovery.

## D8 — Suppliers as adapters with honest status

`mock`, `manual`, `printful`. A supplier without credentials shows "needs configuration". Why: end-to-end fulfilment testing without faking real shipments.

## D9 — AI is optional, logged and never acts alone

OpenAI-compatible chat client. Every action returns `{ ok: false, available: false, reason }` when unconfigured or disabled, and every request is logged. Output is a draft for a human; nothing is published or sent. Business numbers are computed from the database; research and scoring are deterministic. Why: useful help without invented facts.

## D10 — Secrets in the environment, behaviour in settings

Credentials live only in environment variables, never the database. Editable business settings live in the `settings` table with defaults in `server/lib/settings.js`. Why: safe backups and validated, permission-checked changes.

## D11 — Roles, permissions, invite-only staff

27 permission keys; admin has `*`; seeded roles cover common jobs. Staff join only by invitation; customers register themselves. Why: least privilege and no open staff sign-up.

## D12 — In-app file backups

SQLite `VACUUM INTO` files in `data/backups`, recorded, pruned by retention, downloadable, restorable by CLI. Why: consistent copies with no external service. Off-site copies are a deployment task.

## D13 — Jobs with an in-process worker

The worker polls the `jobs` table; recurring jobs are created idempotently per hour or day. `POST /api/cron/run` with a secret lets an external scheduler trigger the same work. Why: no Redis or external queue.

## D14 — Email defaults to console

Console mode writes to the email log. Resend is the first real provider. Why: nothing is sent to customers by accident during setup.

## D15 — Currency, tax and shipping are data

Admin-managed tables with sensible seeded defaults for international sales. Why: rules change and should not need code changes.

## D16 — Tests use the real app

`node:test` on an ephemeral port with a fresh temporary database, real cookies and webhook signatures. Why: fast, dependency-free and realistic.
