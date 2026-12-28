# Development progress

Version 1.0.0 · completed 2026-12-27

## Phase 1 — Foundation and database

- [x] Node 24 + Express 5 + `node:sqlite` + zod + bcryptjs; React 19 + Vite 7.
- [x] `server/schema.sql` — 58 tables: settings, roles, users, sessions, invites, password resets, catalogue, suppliers, stock, carts, orders, items, events, payments, refunds, webhook events, idempotency keys, promotions, shipping, tax, currencies, wishlist, support, cases, returns, expenses, pages, menus, homepage, newsletter, consent, data requests, AI requests, research, jobs, backups, audit, errors, emails, alerts, reconciliation.
- [x] Database layer with WAL, foreign keys and transactions.
- [x] Config loader with `.env` support.
- [x] Idempotent demo seed (roles, currencies, tax rates, shipping zones, suppliers, 5 products, categories, collections, pages, menus, homepage).
- [x] Initial admin bootstrap and `npm run admin:bootstrap`.

## Phase 2 — Security and identity

- [x] Customer register, login, logout, me, forgot/reset password, profile, password change.
- [x] Admin login with separate cookie; invite-only staff accounts.
- [x] 27 permission keys; seeded roles (owner, store_manager, support_agent, content_editor, analyst).
- [x] Sessions with revocation, admin session list and revoke.
- [x] CSRF origin check, security headers, CSP, rate limits, signature checks.
- [x] Audit log, error log, email log.
- [x] Data export, account deletion, consent log, newsletter unsubscribe.

## Phase 3 — Storefront and commerce

- [x] Catalogue browsing, search, filters, sort, pages, navigation.
- [x] Cart with stock checks, promo codes, shipping estimates.
- [x] Pricing: discounts, shipping, tax, totals.
- [x] Checkout with idempotency, stock reservation, risk scoring, duplicate detection.
- [x] Order state machine, events, notes, shipping, cancellation.
- [x] Payments: mock, Stripe (PaymentIntents, refunds, webhook), manual.
- [x] Refunds: request, approve/reject, provider refund, restock.
- [x] Returns/RMA and cases with events and notifications.

## Phase 4 — Operations

- [x] Suppliers: mock, manual, Printful; submit, sync, test, logs, signed webhook.
- [x] Fulfilment and shipment emails.
- [x] Fraud and risk scoring.
- [x] Support tickets with public replies and internal notes.
- [x] Promotions, expenses, analytics, BI summary.
- [x] Emails: console and Resend; 9 templates.
- [x] AI studio: status, product content, SEO, support drafts, business brief, logs; research and scoring.

## Phase 5 — Reliability

- [x] Job queue and handlers: supplier_submit, inventory_sync, reconcile, backup, abandoned_cart, cleanup; retries; recurring jobs; worker; cron endpoint.
- [x] Backups with retention, admin download, CLI backup and restore.
- [x] Reconciliation with safe auto-repair, run history and alerts.

## Phase 6 — Frontend

- [x] Design system, shared components, API client, store context, icons, markdown.
- [x] Storefront pages: home, shop, collections, product, cart, checkout (Stripe element), order confirmation, tracking, support, pages, auth, account.
- [x] Admin pages: layout, login, invite, dashboard, catalogue, orders, cases, refunds, customers, tickets, promotions, suppliers, content, staff, expenses, analytics, AI studio, system, security, settings.
- [x] Header/footer, currency picker, cookie consent, maintenance gate.

## Phase 7 — Verification and delivery

- [x] 57 backend tests pass.
- [x] Syntax check and production build pass.
- [x] Production smoke run (107 HTTP checks) and browser walkthrough.
- [x] Fixed during verification: missing `formatDateTime` export, stale `/app.css` link, test-pay sending a wrong payment reference, empty delivery address on guest lookup.
- [x] 15 documents, `.env.example`, Dockerfile, compose file, archive.

## Not done

- Your external accounts and keys.
- Real content and legal text review.
- Docker image build here.
- Automated frontend tests.
