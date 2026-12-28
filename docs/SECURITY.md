# Security

## Authentication

- Passwords: minimum 10 characters with at least one letter and one number, hashed with bcrypt (12 rounds; 4 in tests). Login answers are compared in constant time even for unknown emails.
- Customers sign in with `nh_sid`; staff and admins with `nh_admin_sid`. Both cookies are HTTP-only, SameSite=Lax, path `/`, and Secure in production.
- Sessions store only a SHA-256 token hash, with expiry from settings (admin 8 h default, customer 30 days default). Logout revokes the session and clears the cookie.
- Password change, staff invitation acceptance and account deletion revoke existing sessions.
- Staff accounts are invite-only. Invite tokens are random, hashed with a server pepper, expire, and are single use.
- Admin access requires role `admin` or `staff`, plus the exact permission for each endpoint.

## Permissions

27 keys across products, orders, customers, suppliers, promotions, content, settings, staff, operations, expenses, analytics, AI, system and security. The owner role has `*`. Navigation hides what a role cannot use, and the API enforces it independently.

## Request protections

- CSRF: state-changing API calls with a foreign `Origin` header are rejected. Webhooks and cron are exempt because they authenticate with signatures or secrets.
- Rate limits on login, registration, password reset, admin login, checkout, order lookup, support, newsletter, consent, webhook and test-payment routes.
- Input validation with zod on every endpoint; JSON body limit 1 MB; upload limit and type checks for images.
- Security headers: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, HSTS in production, and a strict CSP that allows only self, Stripe.js and Stripe frames.
- `TRUST_PROXY=1` only behind a trusted reverse proxy, so client IPs and rate limits stay correct.
- Errors return a code and message but no stack trace; stacks go to the server log and error log.

## Webhooks

- Payment webhooks: `stripe-signature` is verified with the webhook secret and the raw body; mock webhooks use an HMAC header. Supplier webhooks use `x-supplier-signature` with `SUPPLIER_WEBHOOK_SECRET`.
- Invalid signatures are rejected and recorded. Event IDs are unique, so duplicates are ignored. Valid failed events can be reprocessed.
- Cron requires `x-cron-secret` compared in constant time.

## Money and data integrity

- All prices, discounts, shipping, tax and stock are recomputed on the server. The client cannot set amounts.
- Checkout runs in a transaction with idempotency keys; stock is reserved and released on cancellation or expiry.
- The order state machine blocks invalid transitions.
- Reconciliation repairs only safe conditions and raises alerts for the rest.

## Audit and privacy

- Staff and system actions write `audit_logs` (actor, action, entity, summary, metadata, IP).
- Errors write `error_logs`; emails write `email_logs`; every AI request writes `ai_requests`.
- Customers can download their data as JSON and request account deletion (anonymised, with records kept for legal and accounting needs).
- Consent is logged for terms and marketing, with versions and timestamps. Newsletter unsubscribe works without sign-in.

## Secrets

- Secrets live only in environment variables: session secret, invite pepper, cron secret, webhook secrets, provider keys, database path. They never appear in the database, the admin UI or backups.
- The admin settings page shows whether a key is present, never its value.
- Never commit `.env`. Rotate secrets by changing the variable and restarting; rotate the admin password under Security.

## Deployment checklist

- [ ] Long random `SESSION_SECRET`, `ADMIN_INVITE_PEPPER`, `CRON_SECRET`, webhook secrets.
- [ ] HTTPS only; HSTS on; proxy forwards `X-Forwarded-For` with `TRUST_PROXY=1`.
- [ ] First admin password changed; strong unique passwords for staff.
- [ ] Database file and backups readable only by the service user.
- [ ] Backups tested, and copied off the server.
- [ ] Stripe live keys set; webhook endpoint registered with the correct secret.
- [ ] Admin IP restriction or a VPN in front of `/admin` if you want extra protection (hosting feature).
- [ ] Review staff roles before inviting people.
- [ ] Keep Node updated for security patches.

## Reporting and limits

SQLite suits a single server. There is no built-in two-factor authentication or SSO; if you need them, put the admin behind an identity-aware proxy or add a second factor to `adminAuth`. Email-based password reset depends on a working email provider; in console mode resets appear in the email log only.
