# Project state

Last updated: 2026-12-28 · Version 1.1.0

## Summary

NORTHAVE Commerce is a single-service ecommerce platform: an Express 5 API on SQLite (Node's built-in `node:sqlite`), a React 19 storefront and an admin control centre. All business data comes from database records. External services report an honest "awaiting configuration / unavailable" state when credentials are missing.

## Built and verified

| Area | State | Evidence |
| --- | --- | --- |
| Backend and business services | Built | 62 tests pass (`npm test`) |
| Database (58 tables) | Built | Applied on start; tests use a fresh database |
| Storefront | Built | Build succeeds; browser walkthrough home → product → bag → checkout → test payment → confirmed order |
| Admin centre | Built | Build succeeds; signed in, every admin page and tab rendered with no console errors; settings saved from the UI |
| SEO injection, sitemap, robots | Built | Checked over HTTP on the production server |
| Security controls | Built | Covered by tests |
| Jobs, backups, reconciliation, alerts | Built | Tested and exercised on the running server |
| Docker / Compose | Written | Not built here (no Docker in this environment) |
| Vercel + MongoDB deployment | Live | https://northave.vercel.app — health, catalogue, admin login and dashboard, page routes, sitemap, robots and a full mock-payment order checked over HTTPS; MongoDB snapshots v6; 5 cloud tests pass (`tests/cloud.test.js`) |
| Documentation | Written | 15 documents |

Verification on the final code (production mode with the built storefront):

- `npm test` → 57 tests, 57 passed.
- `npm run lint` → all server-side modules pass `node --check`.
- `npm run build` → Vite build succeeds.
- HTTP smoke test on the running server → 107/107 checks passed (pages, assets, SEO, robots/sitemap, public API, cart, checkout, mock payment, customer account, all admin GET endpoints, settings save, AI unavailable responses, backup create/download, reconciliation, logout).
- Browser check → storefront and admin pages and tabs, no console errors.

## Integrations

| Integration | Default | Works with no setup? | To switch on |
| --- | --- | --- | --- |
| Payments: mock | On (test mode) | Yes — "Pay now (test)" confirms orders with no money moving | Nothing (testing only) |
| Payments: Stripe | Off | No | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, publishable key, choose Stripe in Settings → Payments |
| Payments: manual | Available | Yes — records offline payment when staff confirm | Nothing |
| Email: console | On | Logs emails only | `EMAIL_PROVIDER=resend` + `RESEND_API_KEY`, verified sender |
| Suppliers: mock / manual | On | Yes, with demo suppliers | Nothing |
| Suppliers: Printful | Off | No | `PRINTFUL_API_KEY`, store ID, supplier with adapter `printful` |
| AI drafting | Off | No — clear reason, request logged | `AI_API_KEY` (+ optional base URL, model), enable in Settings → AI |
| Research (eBay, SerpApi, Keepa, DataForSEO) | Off | No — per-source status, no invented data | Provider credentials |
| Search indexing | Allowed | Yes | Submit `sitemap.xml` after launch |
| Domain, TLS, legal text | — | — | Your provider; review policy pages |

## Data honesty

- The application invents no products, reviews, orders, revenue or customers. Admin numbers come from recorded rows.
- The first-start catalogue (5 products, categories, collections, pages, 6 shipping zones, 9 tax rates, 5 currencies, demo suppliers, roles) is an idempotent **demo seed** that fills empty tables only.
- AI tools use stored facts only, and return "not available" when unconfigured. Research reports only fetched observations.

## Known limits

- Tests cover the API and services. The React frontend has no automated unit tests (verified by build, HTTP checks and browser checks).
- Tax uses your rate table (country/region/default, inclusive or exclusive). Special schemes such as US state nexus or EU OSS filings are not automated.
- Currencies convert display prices using rates you maintain. Orders are stored and charged in the base currency (USD by default).
- SQLite suits a single server with modest write traffic.
- The Docker image was not built here.
