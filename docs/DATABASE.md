# Database

Engine: SQLite through Node's built-in `node:sqlite`. File: `DATABASE_PATH` (default `./data/northave.db`). WAL mode, foreign keys on, busy timeout 5 s.

Schema: `server/schema.sql`, applied on every start with `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS`, so it is safe to re-run. There is no separate migration runner; for a schema change, add idempotent statements to the file (or a guarded `ALTER TABLE` block) and document it in CHANGELOG.md.

The entire schema is also the practical migration baseline: a new empty file becomes a complete database on first start, then the seed fills demo content.

## Tables (grouped)

**Identity and access**
- `users` — customers, staff and admins (`role`, `role_id`, `status`, password hash, marketing consent).
- `sessions` — token hashes, kind (`customer`/`admin`), expiry, revocation, IP, user agent.
- `roles` — name, description, JSON permissions, system flag.
- `staff_invites` — hashed token, email, role, expiry, accepted time.
- `password_reset_tokens` — hashed token, expiry, used time.
- `addresses` — customer address book.

**Settings and content**
- `settings` — group and key with JSON value.
- `pages` — CMS pages with template, status, SEO fields, footer flag.
- `menu_items` — navigation entries and order.
- `homepage_sections` — homepage blocks and order.

**Catalogue and stock**
- `categories`, `collections`, `collection_products`.
- `products` — price, cost, SKU, stock, reserved, weight, images, tags, SEO, supplier link, status.
- `suppliers` — adapter, status, config, lead time.
- `inventory_movements` — every stock change with reason, actor and reference.
- `inventory_sync_logs` — supplier sync results.

**Selling**
- `carts`, `cart_items`.
- `orders`, `order_items`, `order_events`.
- `payments` — provider, provider reference, amount, status, test mode.
- `refunds` — amount, reason, status, provider reference, restock flag.
- `webhook_events` — provider, event ID, payload, signature validity, processing status, error.
- `idempotency_keys` — key, scope, response, expiry.
- `promotions`, `promotion_redemptions`.

**Rules**
- `shipping_zones`, `shipping_methods` (rate, free-over, delivery days, active).
- `tax_rates` (country, region, rate, active).
- `currencies` (code, symbol, rate, active, position).

**Customers and service**
- `wishlist_items`.
- `support_tickets`, `ticket_messages` (public or internal).
- `cases`, `case_events`, `return_items` — returns, RMAs, damaged claims, disputes, chargebacks, fraud, duplicates, supplier issues.
- `newsletter_subscribers`, `consent_logs`, `data_requests`.

**Operations and reliability**
- `expenses` — costs by category and date.
- `jobs` — type, payload, status, attempts, run time, errors, idempotency key.
- `backups` — filename, size, kind, existence.
- `audit_logs` — actor, action, entity, summary, metadata, IP.
- `error_logs` — level, message, route, context.
- `email_logs` — provider, template, recipient, status, error.
- `alerts` — type, severity, message, entity, status.
- `reconciliation_runs` — start/finish, issues, repairs, summary.
- `ai_requests` — feature, provider, model, status, latency, error, token counts.
- `research_sources` — research provider catalogue and credentials status.

## Conventions

- Amounts are integer cents. Dates are ISO 8601 strings in UTC. Booleans are 0/1.
- JSON columns (addresses, config, permissions, metadata) hold JSON text, parsed in code.
- Every table has `created_at`; mutable tables add `updated_at`.
- Deletes are rare. Catalogue items use `status`; customers are anonymised rather than hard-deleted when they request deletion; audit and event rows remain.
- Stock changes always write an `inventory_movements` row inside the same transaction.
- Order status changes always write an `order_events` row.

## Backups and restore

- Create: Admin → System → Backups, `npm run backup`, or the daily job. Uses `VACUUM INTO` for a consistent copy under `data/backups/`.
- Retention: `BACKUP_RETENTION_DAYS` (default 14).
- Restore: stop the server, run `npm run restore -- data/backups/<file>.db`. The current database is kept as a safety copy.
- A backup is a single file; copy it off the server regularly.
