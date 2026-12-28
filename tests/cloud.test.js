// Tests the Vercel + MongoDB serverless layer: the handler in api/index.js with the
// snapshot store in server/lib/cloudStore.js, using an in-memory MongoDB stand-in.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { setupEnv, makeClient, loginAdmin } from './helpers.js';
import { createFakeMongo } from './fake-mongo.js';

const dir = setupEnv('cloud');
process.env.MONGODB_URI = 'mongodb://fake-host/northave';
process.env.MONGODB_DB = 'northave_test';

let fake;
let cloudStore;
let config;
let server;
let base;
let handler;

async function startServer() {
  server = http.createServer((req, res) => {
    handler(req, res).catch((err) => {
      res.statusCode = 500;
      res.end(String(err));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}

async function stopServer() {
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections?.();
  });
}

before(async () => {
  fake = createFakeMongo();
  config = (await import('../server/config.js')).config;
  cloudStore = await import('../server/lib/cloudStore.js');
  cloudStore._setCloudDriverForTests(fake.driver);
  handler = (await import('../api/index.js')).default;
  await startServer();
});

after(async () => {
  await stopServer();
});

test('first request bootstraps the shop once and saves the first snapshot to MongoDB', async () => {
  const client = makeClient(base);
  const store = await client.get('/api/store');
  assert.equal(store.status, 200, store.text);
  const list = await client.get('/api/products?limit=3');
  assert.equal(list.status, 200, list.text);
  assert.equal(list.body.items.length, 3, 'demo catalogue is seeded');
  assert.ok(fake.meta().version >= 1, 'snapshot saved');
  assert.ok(fake.meta().fileId, 'snapshot file recorded');
  assert.ok(fake.snapshotFiles().length >= 1, 'snapshot stored in GridFS');
});

test('admin login and a write are saved to MongoDB and survive a second instance', async () => {
  const first = makeClient(base);
  await loginAdmin(first);
  const before = fake.meta().version;

  const reg = await makeClient(base).post('/api/auth/register', {
    email: 'cloud-customer@example.test',
    password: 'CloudCustomer-123',
    name: 'Cloud Customer',
    accept_terms: true,
  });
  assert.equal(reg.status, 201, reg.text);
  assert.ok(fake.meta().version > before, 'write increased the snapshot version');

  // Simulate another serverless instance: fresh module state, fresh empty local database file.
  await stopServer();
  const secondDir = fs.mkdtempSync(path.join(process.env.TEMP || '/tmp', 'northave-cloud-2-'));
  config.dbPath = path.join(secondDir, 'northave.db');
  cloudStore._setCloudDriverForTests(fake.driver);
  const { closeDb } = await import('../server/db.js');
  closeDb();
  await startServer();

  const admin = makeClient(base);
  await loginAdmin(admin);
  const me = await admin.get('/api/admin/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, 'admin@test.local', 'admin account persisted');

  const login = await makeClient(base).post('/api/auth/login', { email: 'cloud-customer@example.test', password: 'CloudCustomer-123' });
  assert.equal(login.status, 200, 'customer created on the first instance exists on the second');
});

test('a failed request does not create a new snapshot', async () => {
  const before = fake.meta().version;
  const res = await makeClient(base).post('/api/auth/register', { email: 'not-an-email', password: 'x' });
  assert.equal(res.status, 422);
  assert.equal(fake.meta().version, before);
});

test('cron endpoint accepts GET with a Bearer CRON_SECRET (Vercel Cron)', async () => {
  const bad = await makeClient(base).get('/api/cron/run');
  assert.equal(bad.status, 401);
  const ok = await makeClient(base).get('/api/cron/run', { headers: { Authorization: 'Bearer test-cron-secret' } });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.ok, true);
  assert.ok(ok.body.jobs && typeof ok.body.jobs.processed === 'number');
});

test('a held lease makes other requests answer busy instead of writing', async () => {
  const me = fake.meta();
  me.leaseOwner = 'some-other-instance';
  me.leaseExpiresAt = new Date(Date.now() + 60_000);
  const res = await makeClient(base).get('/api/store');
  assert.equal(res.status, 503);
  assert.equal(res.body.error.code, 'store_busy');
  me.leaseOwner = null;
  me.leaseExpiresAt = null;

  // After the lease is free again the shop answers normally and sees the same data.
  const ok = await makeClient(base).get('/api/store');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.store.name, 'NORTHAVE');
});
