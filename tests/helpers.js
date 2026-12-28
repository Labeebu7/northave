import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Set test environment variables. Call before importing any server module. */
export function setupEnv(name = 'test') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `northave-${name}-`));
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_PATH = path.join(dir, `${name}.db`);
  process.env.LOG_LEVEL = 'error';
  process.env.JOBS_ENABLED = 'false';
  process.env.PAYMENT_PROVIDER = 'mock';
  process.env.PAYMENT_TEST_MODE = 'true';
  process.env.PAYMENT_WEBHOOK_SECRET = 'test-payment-webhook-secret';
  process.env.SUPPLIER_WEBHOOK_SECRET = 'test-supplier-webhook-secret';
  process.env.ADMIN_EMAIL = 'admin@test.local';
  process.env.ADMIN_BOOTSTRAP_PASSWORD = 'AdminPass-12345';
  process.env.SESSION_SECRET = 'test-session-secret';
  process.env.ADMIN_INVITE_PEPPER = 'test-invite-pepper';
  process.env.CRON_SECRET = 'test-cron-secret';
  process.env.EMAIL_PROVIDER = 'console';
  process.env.APP_URL = 'http://127.0.0.1';
  process.env.AI_API_KEY = '';
  process.env.AI_MODEL = '';
  for (const key of ['EBAY_CLIENT_ID', 'EBAY_CLIENT_SECRET', 'SERPAPI_KEY', 'KEEPA_API_KEY', 'PRINTFUL_API_KEY', 'STRIPE_SECRET_KEY', 'RESEND_API_KEY']) {
    delete process.env[key];
  }
  return dir;
}

export function makeClient(base) {
  const cookies = new Map();
  async function request(method, url, body, { headers = {}, raw = false } = {}) {
    const h = { ...headers };
    if (cookies.size) h.Cookie = [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    let payload;
    if (body !== undefined) {
      if (typeof body === 'string') {
        payload = body;
        if (!h['Content-Type']) h['Content-Type'] = 'application/json';
      } else {
        payload = JSON.stringify(body);
        h['Content-Type'] = 'application/json';
      }
    }
    const res = await fetch(base + url, { method, headers: h, body: payload });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      const pair = sc.split(';')[0];
      const idx = pair.indexOf('=');
      const name = pair.slice(0, idx);
      const value = pair.slice(idx + 1);
      if (!value) cookies.delete(name);
      else cookies.set(name, value);
    }
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = raw ? text : text;
    }
    return { status: res.status, body: json, headers: res.headers, text, setCookies };
  }
  return {
    base,
    cookies,
    request,
    get: (url, opts) => request('GET', url, undefined, opts),
    post: (url, body, opts) => request('POST', url, body === undefined ? {} : body, opts),
    put: (url, body, opts) => request('PUT', url, body === undefined ? {} : body, opts),
    patch: (url, body, opts) => request('PATCH', url, body === undefined ? {} : body, opts),
    del: (url, body, opts) => request('DELETE', url, body, opts),
  };
}

/** Start the API against the test database. Returns handles for tests. */
export async function startTestApp(dir, env) {
  const { createApp } = await import('../server/app.js');
  const { seedAll } = await import('../server/services/seed.js');
  const { provisionInitialAdmin } = await import('../server/services/bootstrap.js');
  env.backupDir = path.join(dir, 'backups');
  env.uploadsDir = path.join(dir, 'uploads');
  env.clientDist = path.join(dir, 'dist-missing');
  fs.mkdirSync(env.backupDir, { recursive: true });
  fs.mkdirSync(env.uploadsDir, { recursive: true });
  seedAll();
  const bootstrap = provisionInitialAdmin();
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = makeClient(base);
  const stop = () =>
    new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  return { app, server, base, client, bootstrap, stop, env };
}

export async function loginAdmin(api, email = 'admin@test.local', password = 'AdminPass-12345') {
  const res = await api.post('/api/admin/auth/login', { email, password });
  if (res.status !== 200) throw new Error(`Admin login failed: ${res.status} ${res.text}`);
  return res;
}

export async function registerCustomer(api, { email = 'customer@test.local', password = 'CustomerPass-123', name = 'Test Customer' } = {}) {
  const res = await api.post('/api/auth/register', { email, password, name, accept_terms: true });
  if (res.status !== 201) throw new Error(`Register failed: ${res.status} ${res.text}`);
  return res.body.user;
}

export const ADDRESS_US = {
  full_name: 'Test Customer',
  line1: '123 Market Street',
  line2: '',
  city: 'Portland',
  region: 'OR',
  postal_code: '97205',
  country: 'US',
  phone: '+1 555 0100',
};

export const ADDRESS_GB = {
  full_name: 'Test Customer',
  line1: '10 Downing Way',
  line2: '',
  city: 'London',
  region: '',
  postal_code: 'SW1A 2AA',
  country: 'GB',
  phone: '+44 20 0000 0000',
};

/** Get the first active seeded product slug/id. */
export async function firstProduct(api) {
  const res = await api.get('/api/products?limit=1&sort=price_asc');
  const p = res.body.items[0];
  return p;
}

/** Run the complete checkout for a customer client. Returns { order, payment }. */
export async function checkoutWithMockPayment(api, { email = 'customer@test.local', address = ADDRESS_US, promoCode = '', idempotencyKey = '' } = {}) {
  const headers = idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {};
  const checkout = await api.post(
    '/api/checkout',
    { email, shipping_address: address, shipping_method_id: null, promo_code: promoCode, accept_terms: true },
    { headers },
  );
  if (checkout.status !== 201) throw new Error(`Checkout failed: ${checkout.status} ${checkout.text}`);
  const pay = await api.post(`/api/checkout/${checkout.body.order.order_number}/test-pay`, { payment_ref: checkout.body.payment.payment_ref });
  if (pay.status !== 200) throw new Error(`Test pay failed: ${pay.status} ${pay.text}`);
  return { checkout: checkout.body, pay: pay.body };
}
