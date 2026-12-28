import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setupEnv, startTestApp, loginAdmin, makeClient, ADDRESS_US, checkoutWithMockPayment } from './helpers.js';

const dir = setupEnv('system');
let ctx;
let admin;
let mug;

before(async () => {
  const { config } = await import('../server/config.js');
  ctx = await startTestApp(dir, config);
  admin = makeClient(ctx.base);
  await loginAdmin(admin);
  mug = (await makeClient(ctx.base).get('/api/products/kiln-stoneware-mug')).body.product;
});

after(async () => {
  await ctx.stop();
});

test('health endpoints: public liveness and full admin health report', async () => {
  const anon = makeClient(ctx.base);
  const live = await anon.get('/api/health');
  assert.equal(live.status, 200);
  assert.equal(live.body.status, 'ok');
  assert.equal(live.body.database, 'ok');
  assert.equal(live.body.uptime_seconds, undefined, 'public health leaks no internals');

  const denied = await anon.get('/api/admin/system/health');
  assert.equal(denied.status, 401);

  const health = await admin.get('/api/admin/system/health');
  assert.equal(health.status, 200);
  assert.ok(health.body.version);
  assert.equal(health.body.database, 'ok');
  assert.ok(health.body.integrations.payments);
  assert.equal(health.body.integrations.payments.provider, 'mock');
  assert.equal(health.body.integrations.payments.configured, true);
  assert.equal(health.body.integrations.ai.available, false);
  assert.ok(health.body.integrations.email);
  assert.ok(Array.isArray(health.body.integrations.suppliers));
  assert.ok(health.body.integrations.backups);
});

test('sitemap and robots.txt include public pages and exclude private areas', async () => {
  const anon = makeClient(ctx.base);
  const sitemap = await anon.get('/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.ok(sitemap.text.includes('<urlset'));
  assert.ok(sitemap.text.includes('/products/ardent-weekender-bag'));
  assert.ok(sitemap.text.includes('/pages/privacy-policy'));
  assert.ok(sitemap.text.includes('/category/carry'));
  assert.ok(!sitemap.text.includes('/admin'));
  assert.ok(!sitemap.text.includes('/account'));

  const robots = await anon.get('/robots.txt');
  assert.equal(robots.status, 200);
  assert.ok(robots.text.includes('Disallow: /admin'));
  assert.ok(robots.text.includes('Disallow: /checkout'));
  assert.ok(robots.text.includes('Sitemap:'));

  const off = await admin.put('/api/admin/settings/seo', { index_enabled: false });
  assert.equal(off.status, 200);
  const robotsOff = await anon.get('/robots.txt');
  assert.ok(robotsOff.text.includes('Disallow: /'));
  assert.ok(!robotsOff.text.includes('Disallow: /admin'));
  await admin.put('/api/admin/settings/seo', { index_enabled: true });
});

test('AI features report an honest unavailable state when no provider is configured', async () => {
  const status = await admin.get('/api/admin/ai/status');
  assert.equal(status.status, 200);
  assert.equal(status.body.status.available, false);
  assert.ok(status.body.status.missing.length >= 2);
  assert.ok(status.body.sources.length >= 4);
  const ebay = status.body.sources.find((s) => s.slug === 'ebay');
  assert.equal(ebay.provider.status, 'requires_credentials');
  assert.deepEqual(ebay.provider.missing_env, ['EBAY_CLIENT_ID', 'EBAY_CLIENT_SECRET']);

  const content = await admin.post('/api/admin/ai/content', { product_id: mug.id, tone: 'warm' });
  assert.equal(content.status, 200);
  assert.equal(content.body.ok, false);
  assert.equal(content.body.available, false);
  assert.ok(content.body.reason.includes('AI_API_KEY'));

  const seo = await admin.post('/api/admin/ai/seo', { product_id: mug.id });
  assert.equal(seo.body.ok, false);
  assert.equal(seo.body.available, false);

  const research = await admin.post('/api/admin/ai/research', { query: 'stoneware mug' });
  assert.equal(research.status, 200);
  assert.equal(research.body.ok, false);
  assert.equal(research.body.available, false);
  assert.match(research.body.reason, /No research source is configured/);
  assert.deepEqual(research.body.observations, []);
  assert.equal(research.body.stats, null);
  assert.ok(research.body.sources.some((s) => s.status === 'requires_credentials'));

  const brief = await admin.post('/api/admin/ai/business-brief', { days: 30 });
  assert.equal(brief.status, 200);
  assert.equal(brief.body.ok, false);
  assert.equal(brief.body.available, false);
  assert.ok(brief.body.summary);
  assert.equal(typeof brief.body.summary.net_revenue_cents, 'number');

  const logs = await admin.get('/api/admin/ai/logs');
  assert.ok(logs.body.items.length >= 3);
  assert.ok(logs.body.items.some((l) => l.status === 'unavailable'));
});

test('deterministic product scoring uses verified observations only', async () => {
  const noData = await admin.post('/api/admin/ai/score', { asking_price_cents: 5000, unit_cost_cents: 2000, stats: { count: 0, median_price_cents: 1, min_price_cents: 1, max_price_cents: 1 } });
  assert.equal(noData.status, 200);
  assert.equal(noData.body.ok, false);
  assert.match(noData.body.reason, /Verified market observations/);

  const stats = { count: 12, median_price_cents: 4500, min_price_cents: 3000, max_price_cents: 6000, currency: 'USD' };
  const good = await admin.post('/api/admin/ai/score', { asking_price_cents: 4900, unit_cost_cents: 1800, stats });
  assert.equal(good.status, 200, good.text);
  assert.equal(good.body.ok, true);
  assert.ok(good.body.score >= 70);
  assert.equal(good.body.verdict, 'strong');
  assert.equal(good.body.breakdown.length, 3);

  const bad = await admin.post('/api/admin/ai/score', { asking_price_cents: 9000, unit_cost_cents: 7000, stats });
  assert.equal(bad.body.ok, true);
  assert.ok(bad.body.score < 45);
  assert.equal(bad.body.verdict, 'weak');
});

test('research statistics are computed deterministically from observations', async () => {
  const { computeObservationStats, scoreProductCandidate } = await import('../server/services/research.js');
  const obs = [
    { price_cents: 1000, currency: 'USD' },
    { price_cents: 2000, currency: 'USD' },
    { price_cents: 3000, currency: 'USD' },
    { price_cents: 4000, currency: 'USD' },
    { price_cents: 2500, currency: 'EUR' },
  ];
  const stats = computeObservationStats(obs);
  assert.equal(stats.count, 4);
  assert.equal(stats.currency, 'USD');
  assert.equal(stats.min_price_cents, 1000);
  assert.equal(stats.max_price_cents, 4000);
  assert.equal(stats.median_price_cents, 2500);
  assert.deepEqual(stats.other_currencies, ['EUR']);
  const score = scoreProductCandidate({ askingPriceCents: 3000, unitCostCents: 1000, stats });
  assert.equal(score.ok, true);
  assert.ok(score.score > 0 && score.score <= 100);
});

test('background jobs: manual run, dead letter, retry and validation', async () => {
  const jobsBefore = await admin.get('/api/admin/system/jobs');
  assert.equal(jobsBefore.status, 200);
  assert.ok(jobsBefore.body.types.includes('reconcile'));
  assert.ok(jobsBefore.body.registered.includes('reconcile'));

  const invalid = await admin.post('/api/admin/system/jobs', { type: 'nonsense' });
  assert.equal(invalid.status, 422);

  const cleanup = await admin.post('/api/admin/system/jobs', { type: 'cleanup', run_now: true });
  assert.equal(cleanup.status, 201, cleanup.text);
  assert.equal(cleanup.body.job.status, 'done');
  assert.ok(cleanup.body.result.ok);

  const backupJob = await admin.post('/api/admin/system/jobs', { type: 'backup', payload: {}, run_now: true });
  assert.equal(backupJob.status, 201, backupJob.text);
  assert.equal(backupJob.body.job.status, 'done');
  assert.match(backupJob.body.job.result.filename, /^northave-.*-auto-.*\.db$/);
});

test('backups are created, listed, downloadable and are valid SQLite files', async () => {
  const created = await admin.post('/api/admin/system/backups', {});
  assert.equal(created.status, 201, created.text);
  const backup = created.body.backup;
  assert.ok(backup.size_bytes > 1000);
  const file = `${ctx.env.backupDir}/${backup.filename}`;
  assert.ok(fs.existsSync(file));
  const header = Buffer.alloc(15);
  const fd = fs.openSync(file, 'r');
  fs.readSync(fd, header, 0, 15, 0);
  fs.closeSync(fd);
  assert.equal(header.toString('utf8'), 'SQLite format 3');

  const list = await admin.get('/api/admin/system/backups');
  assert.ok(list.body.items.some((b) => b.id === backup.id && b.exists));

  const download = await admin.get(`/api/admin/system/backups/${backup.id}/download`, { raw: true });
  assert.equal(download.status, 200);
  assert.ok(String(download.headers.get('content-disposition')).includes('attachment'));
});

test('reconciliation repairs a captured payment stuck on a pending order and flags bad inventory', async () => {
  const api = makeClient(ctx.base);
  await api.post('/api/cart/items', { product_id: mug.id, quantity: 1 });
  const res = await api.post('/api/checkout', { email: 'stuck@test.local', shipping_address: ADDRESS_US, accept_terms: true });
  assert.equal(res.status, 201);

  // Simulate a crash between "payment captured" and "order confirmed".
  const { run, get } = await import('../server/db.js');
  const order = get('SELECT * FROM orders WHERE order_number = ?', res.body.order.order_number);
  run("UPDATE payments SET status = 'captured' WHERE order_id = ?", order.id);

  const reconcile = await admin.post('/api/admin/system/reconcile', {});
  assert.equal(reconcile.status, 200, reconcile.text);
  assert.ok(reconcile.body.issues_found >= 1);
  assert.ok(reconcile.body.repaired.some((r) => r.type === 'order_confirmed' && r.order === order.order_number));
  const fixed = await admin.get(`/api/admin/orders/${order.order_number}`);
  assert.equal(fixed.body.order.status, 'confirmed');
  assert.equal(fixed.body.order.payment_status, 'paid');

  // Inventory inconsistency raises an alert.
  run('UPDATE products SET reserved = stock + 5 WHERE id = ?', mug.id);
  const rec2 = await admin.post('/api/admin/system/reconcile', {});
  assert.ok(rec2.body.issues.some((i) => i.type === 'inventory_inconsistency'));
  const alerts = await admin.get('/api/admin/system/alerts?status=open');
  assert.ok(alerts.body.items.some((a) => a.type === 'inventory_inconsistency'));
  run('UPDATE products SET reserved = stock - 5 WHERE id = ?', Math.max(0, 0) || mug.id);
  // restore consistent numbers
  const prod = get('SELECT stock, reserved FROM products WHERE id = ?', mug.id);
  run('UPDATE products SET reserved = 0 WHERE id = ?', mug.id);
  void prod;

  const runs = await admin.get('/api/admin/system/reconciliations');
  assert.ok(runs.body.items.length >= 2);
  const health = await admin.get('/api/admin/system/health');
  assert.equal(health.body.reconciliation.issues, rec2.body.issues_found);
});

test('maintenance mode blocks the storefront but not administrators or store status', async () => {
  const anon = makeClient(ctx.base);
  const on = await admin.put('/api/admin/settings/maintenance', { enabled: true, message: 'Back in an hour' });
  assert.equal(on.status, 200);

  const blocked = await anon.get('/api/products');
  assert.equal(blocked.status, 503);
  assert.equal(blocked.body.error.code, 'maintenance');
  assert.equal(blocked.body.error.message, 'Back in an hour');
  const blockedCart = await anon.post('/api/cart/items', { product_id: mug.id, quantity: 1 });
  assert.equal(blockedCart.status, 503);

  const store = await anon.get('/api/store');
  assert.equal(store.status, 200);
  assert.equal(store.body.maintenance.enabled, true);

  const adminOk = await admin.get('/api/admin/dashboard');
  assert.equal(adminOk.status, 200);

  const off = await admin.put('/api/admin/settings/maintenance', { enabled: false });
  assert.equal(off.status, 200);
  const back = await anon.get('/api/products');
  assert.equal(back.status, 200);
});

test('security: headers, origin check, malformed JSON, cron secret and login rate limit', async () => {
  const anon = makeClient(ctx.base);
  const health = await anon.get('/api/health');
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(health.headers.get('x-frame-options'), 'DENY');
  assert.ok(health.headers.get('referrer-policy'));
  assert.ok(health.headers.get('x-request-id'));
  assert.equal(health.headers.get('x-powered-by'), null);

  const malformed = await anon.request('POST', '/api/auth/login', '{not valid json', { headers: { 'Content-Type': 'application/json' } });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.error.code, 'invalid_json');

  const crossOrigin = await anon.post('/api/consent', { type: 'cookies', granted: true }, { headers: { Origin: 'https://evil.example' } });
  assert.equal(crossOrigin.status, 403);
  assert.equal(crossOrigin.body.error.code, 'origin_mismatch');

  const badCron = await anon.post('/api/cron/run', {}, { headers: { 'x-cron-secret': 'wrong' } });
  assert.equal(badCron.status, 401);
  const goodCron = await anon.post('/api/cron/run', {}, { headers: { 'x-cron-secret': 'test-cron-secret' } });
  assert.equal(goodCron.status, 200);
  assert.equal(goodCron.body.ok, true);

  // login rate limit: 10 attempts per window, then 429
  const api = makeClient(ctx.base);
  let last;
  for (let i = 0; i < 11; i += 1) {
    last = await api.post('/api/admin/auth/login', { email: 'ratelimit@test.local', password: 'WrongPassword-1' });
  }
  assert.equal(last.status, 429);
  assert.ok(last.headers.get('retry-after'));
});

test('image uploads accept real images only, and are served back', async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
  const cookieHeader = [...admin.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  const fd = new FormData();
  fd.append('file', new Blob([png], { type: 'image/png' }), 'test.png');
  const ok = await fetch(`${ctx.base}/api/admin/uploads`, { method: 'POST', headers: { Cookie: cookieHeader }, body: fd });
  assert.equal(ok.status, 201);
  const json = await ok.json();
  assert.match(json.url, /^\/uploads\/.+\.png$/);
  const served = await fetch(`${ctx.base}${json.url}`);
  assert.equal(served.status, 200);

  const txt = new FormData();
  txt.append('file', new Blob(['hello world, not an image'], { type: 'text/plain' }), 'evil.png');
  const bad = await fetch(`${ctx.base}/api/admin/uploads`, { method: 'POST', headers: { Cookie: cookieHeader }, body: txt });
  assert.equal(bad.status, 400);
});

test('audit logs, error logs and admin session management', async () => {
  const logs = await admin.get('/api/admin/security/audit-logs?q=settings');
  assert.equal(logs.status, 200);
  assert.ok(logs.body.items.length >= 1);
  assert.ok(logs.body.items[0].action.includes('settings'));

  const errors = await admin.get('/api/admin/security/error-logs');
  assert.equal(errors.status, 200);
  assert.ok(Array.isArray(errors.body.items));

  // second admin session can be revoked
  const second = makeClient(ctx.base);
  await loginAdmin(second);
  const sessions = await admin.get('/api/admin/security/sessions');
  assert.ok(sessions.body.items.length >= 2);
  const current = sessions.body.items.find((s) => s.current);
  const other = sessions.body.items.find((s) => !s.current);
  const selfRevoke = await admin.del(`/api/admin/security/sessions/${current.id}`);
  assert.equal(selfRevoke.status, 409);
  const revoked = await admin.del(`/api/admin/security/sessions/${other.id}`);
  assert.equal(revoked.status, 200);
  assert.ok(revoked.body.revoked >= 1);
  const after = await second.get('/api/admin/dashboard');
  assert.equal(after.status, 401);
});

test('expenses, profitability and analytics use real stored figures', async () => {
  const api = makeClient(ctx.base);
  await api.post('/api/cart/items', { product_id: mug.id, quantity: 1 });
  const { checkout } = await checkoutWithMockPayment(api, { email: 'finance@test.local' });

  const exp = await admin.post('/api/admin/expenses', { category: 'Packaging', vendor: 'Box Co', description: 'Kraft boxes', amount_cents: 3500, incurred_on: new Date().toISOString().slice(0, 10) });
  assert.equal(exp.status, 201, exp.text);
  const bad = await admin.post('/api/admin/expenses', { category: 'X', amount_cents: 0, incurred_on: 'yesterday' });
  assert.equal(bad.status, 422);

  const summary = await admin.get('/api/admin/expenses/summary');
  assert.equal(summary.status, 200);
  assert.ok(summary.body.expenses_total_cents >= 3500);
  assert.ok(summary.body.profit_and_loss.gross_revenue_cents >= checkout.order.total_cents);
  assert.ok(summary.body.profit_and_loss.paid_orders >= 1);
  assert.equal(
    summary.body.profit_and_loss.net_profit_cents,
    summary.body.profit_and_loss.gross_revenue_cents - summary.body.profit_and_loss.refunds_cents - summary.body.profit_and_loss.cost_of_goods_cents - summary.body.profit_and_loss.operating_expenses_cents,
  );

  const overview = await admin.get('/api/admin/analytics/overview?days=30');
  assert.equal(overview.status, 200);
  assert.ok(overview.body.metrics.gross_revenue_cents >= checkout.order.total_cents);
  assert.ok(overview.body.metrics.paid_orders >= 1);
  assert.ok(Array.isArray(overview.body.revenue_by_day));
  assert.ok(overview.body.top_products.some((p) => p.name === 'Kiln Stoneware Mug'));

  const bi = await admin.get('/api/admin/analytics/bi?days=30');
  assert.equal(bi.status, 200);
  assert.ok(bi.body.orders >= 1);
  assert.equal(bi.body.source.includes('Database records only'), true);
});
