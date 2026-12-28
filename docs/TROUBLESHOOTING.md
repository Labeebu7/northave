# Troubleshooting

## The server exits at start

- Check Node version: `node -v` must be 24 or newer (`node:sqlite`).
- Read the first error in the terminal. A missing `SESSION_SECRET`, `ADMIN_INVITE_PEPPER` or `CRON_SECRET` uses a development default and logs a warning; a bad `DATABASE_PATH` directory or file permission stops it.
- Port in use: change `PORT` or stop the other process. On Windows: `netstat -ano | findstr :4000`.

## The storefront shows JSON or "Frontend not built"

- Run `npm run build`, then restart. The server serves `client/dist` only when it exists. In development use `npm run dev` and open `http://127.0.0.1:5173`.

## I cannot sign in to /admin

- Confirm `ADMIN_EMAIL` was set before the first start. The one-time password is printed once; if you missed it, run `npm run admin:bootstrap`.
- Too many attempts trigger a temporary rate limit. Wait 15 minutes or restart the server (limits are in memory).
- Sessions die after the admin session length (8 hours by default by settings).
- If cookies are blocked, the browser will not keep you signed in. Check that `APP_URL` uses the same host you browse, and that HTTPS is used when `NODE_ENV=production` (Secure cookies).

## Payment stays pending

- Mock provider: the order page shows "Pay now (test)" only when the provider is mock and test mode is on. Click it, or check Admin → Orders and confirm manually.
- Stripe: check the webhook endpoint and secret, then Admin → System → Webhooks for failed deliveries and reprocess them. The Stripe dashboard shows delivery attempts and errors.
- Reconciliation (System → Reconciliation) confirms paid orders that were left pending.

## Emails are not received

- The default provider is console: emails only appear in Admin → System (email log) and the server output. Set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` and a verified sender.
- Check the sender domain verification and the email log for the provider error.

## AI says "not available"

- Add `AI_API_KEY` (optionally `AI_BASE_URL`, `AI_MODEL`) and enable AI in Settings → AI. The AI studio shows exactly which variable is missing.
- A 401 or 429 from the provider appears in the AI request log with the reason.

## Research returns nothing

- Each research source shows `requires_credentials` and the missing environment variables. Add them, restart, and run the search again. Research never invents data.

## Images do not show

- Uploaded images are in `uploads/` and served at `/uploads/...`. Check the file exists and the folder is writable by the service user.
- Seed images live in `client/public/images` and are copied into the build; run `npm run build` after adding files there.
- In Docker, uploads are in the `northave-uploads` volume.

## Jobs are not running

- `JOBS_ENABLED` must be true. Check Admin → System → Jobs for queued or failed jobs, and retry failures.
- If you use an external scheduler, call `/api/cron/run` with the right secret.
- Recurring jobs appear once per hour or day; a fresh install may show none yet.

## "Maintenance mode" page

Admin → Settings → Maintenance. Signed-in staff can still preview the store while it is on.

## Disk or database errors

- SQLite needs free space for WAL files. Check disk space.
- Keep the database on a local disk, not a network share.
- Restore from a backup if the file is damaged; stop the server first.

## The build fails

- Delete `node_modules` and `client/dist`, then `npm ci && npm run build`.
- On Windows, make sure paths use forward slashes in scripts.
- If you see an esbuild install warning, run `npm rebuild esbuild`.

## Something else

Look at the server output, Admin → Security → Error log, and Admin → System → Overview. Every API error has a code and message; the browser network tab shows the status and response. No secrets or stack traces are sent to the browser by design.
