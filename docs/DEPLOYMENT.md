# Deployment

The app is one Node 24 process. It needs a writable directory for the SQLite database and uploads, and HTTPS in front.

## Option A — plain server (systemd example)

```bash
git clone <your repo> /srv/northave
cd /srv/northave
npm ci
cp .env.example .env        # set production values
npm run build
npm start                   # test on 127.0.0.1:4000
```

For a long-running service, create `/etc/systemd/system/northave.service`:

```ini
[Unit]
Description=NORTHAVE Commerce
After=network.target

[Service]
User=northave
WorkingDirectory=/srv/northave
EnvironmentFile=/srv/northave/.env
ExecStart=/usr/bin/node server/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

Then `sudo systemctl enable --now northave`.

## Option B — Docker

```bash
cp .env.example .env        # set production values, including ADMIN_EMAIL
docker compose up -d --build
docker compose logs -f
```

The compose file binds the app to `127.0.0.1:4000`, stores data in the `northave-data` volume and uploads in `northave-uploads`, and runs a container health check against `/api/health`. Do not expose port 4000 to the internet; put a proxy in front.

To create a backup from the host:

```bash
docker compose exec northave node server/scripts/backup-cli.js
```

## Option C — Vercel + MongoDB (serverless, free tier)

The repository ships with everything needed for Vercel: `api/index.js` (one function that runs the Express app), `vercel.json` (routing, build and cron) and `server/lib/cloudStore.js`.

How it works: Vercel has no permanent disk, so the SQLite database file is stored in MongoDB. Every API request takes a short write lease in the `store_meta` collection, loads the latest snapshot from the `northave_snapshots` GridFS bucket, runs normally, and saves a new compressed snapshot before the response is sent. One writer at a time keeps the data consistent. The last five snapshots are kept.

1. Create a free MongoDB Atlas cluster (M0), a database user and a connection string. Allow access from `0.0.0.0/0` (Vercel functions have no fixed IP).
2. Push this repository to GitHub and import it in Vercel (Framework: Other; settings come from `vercel.json`).
3. In Vercel → Storage, create a Blob store and connect it to the project. Vercel adds `BLOB_READ_WRITE_TOKEN`; product image uploads then go to Blob instead of local disk.
4. Set these Vercel environment variables (Production): `MONGODB_URI`, `MONGODB_DB` (optional, default `northave`), `APP_URL` (for example `https://northave.vercel.app`), `SESSION_SECRET`, `ADMIN_INVITE_PEPPER`, `CRON_SECRET`, `ADMIN_EMAIL`, `ADMIN_BOOTSTRAP_PASSWORD` (optional; empty prints a generated password once in the function log).
5. Deploy. The first request creates the schema, the demo seed and the first administrator, then saves snapshot 1 to MongoDB.
6. Add your custom domain in Vercel if you have one, and update `APP_URL`.

Cron: `vercel.json` calls `GET /api/cron/run` once a day. Vercel sends `Authorization: Bearer $CRON_SECRET`, which the route accepts. Background jobs therefore run daily in this mode (local and Docker hosting keep the 15-second worker).

Limits to know:

- Requests are serialised by the lease. That suits a small shop. Under heavy load a request can get `503 store_busy`; try again.
- On the Vercel Hobby (free) plan, Vercel's terms limit use to non-commercial projects. A real shop may need the Pro plan. Cron runs once a day on Hobby.
- Backups: the snapshot history in MongoDB is the backup. Admin → System → Backups writes to `/tmp` on Vercel, which is temporary.
- `.env` is not used on Vercel; set the variables in the project settings.

## Reverse proxy and HTTPS

Caddy example (automatic certificates):

```
store.example.com {
  reverse_proxy 127.0.0.1:4000
}
```

Nginx example:

```nginx
server {
  listen 443 ssl http2;
  server_name store.example.com;
  # ssl_certificate ...; ssl_certificate_key ...;
  client_max_body_size 8m;
  location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

Set `APP_URL=https://store.example.com` and `TRUST_PROXY=1`, then restart. The CSP allows Stripe only; adjust `server/app.js` if you add another embedded payment provider.

## First start and administrator

On first start the app creates the database, seeds demo data and creates the owner from `ADMIN_EMAIL`.

- If `ADMIN_BOOTSTRAP_PASSWORD` is empty, a strong password is generated and printed **once** to the server output.
- Sign in at `/account/login` with the admin email and password (it opens the control centre) and change it immediately.
- If you lose the owner account, run `npm run admin:bootstrap` on the server with `ADMIN_EMAIL` set; it repairs or creates the initial administrator.
- Employees join only by invitation (Staff & roles → Invite).

## Scheduled work

The in-process worker runs when `JOBS_ENABLED=true` (default), so no external scheduler is needed. If you turn it off, call:

```bash
curl -X POST https://store.example.com/api/cron/run \
  -H "x-cron-secret: $CRON_SECRET" -H 'Content-Type: application/json' -d '{}'
```

every few minutes. Add `{"reconcile":true}` occasionally to run reconciliation.

## Backups

- Daily automatic backups run with the worker; manual backups run from Admin → System → Backups or `npm run backup`.
- Files are in `data/backups/` (inside the Docker volume in Compose). Retention: `BACKUP_RETENTION_DAYS`.
- Copy backups off the server with cron, rsync or your host's snapshot tool. A backup on the same disk is not disaster protection.

## Restore

```bash
sudo systemctl stop northave        # stop the app first
cd /srv/northave
npm run restore -- data/backups/northave-YYYYMMDD-HHMMSS-kind-xxx.db
sudo systemctl start northave
```

The restore script checks the SQLite header and saves the current database as a safety copy.

## Upgrades

1. Back up first.
2. Get the new code (`git pull` or unpack a release).
3. `npm ci && npm run build`.
4. Restart the service. Schema changes are applied safely on start.
5. Check Admin → System for health, jobs, webhooks and alerts.
6. Read `docs/CHANGELOG.md` for behaviour changes.

## Health and monitoring

- `GET /api/health` — liveness, for load balancers.
- Admin → System → Overview — database, jobs, webhook backlog, alerts, integration state.
- Admin → Security → Error log — application errors.
- Point an uptime monitor at `/api/health` and watch the error log weekly.

## Go-live checklist

- [ ] Domain and HTTPS working; `APP_URL` correct.
- [ ] Secrets set; first admin password changed.
- [ ] Real products, images, tax, shipping and currencies reviewed.
- [ ] Legal pages reviewed and business details filled in.
- [ ] Payment provider live and one real test order completed.
- [ ] Email sender verified and a test email received.
- [ ] Backups scheduled, copied off the server, and a restore tested.
- [ ] Sitemap submitted to search engines.
- [ ] Staff invited with correct roles.
