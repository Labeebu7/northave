import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupEnv, startTestApp, loginAdmin, registerCustomer, makeClient } from './helpers.js';

const dir = setupEnv('auth');
let ctx;
let admin;
let customer;

before(async () => {
  const { config } = await import('../server/config.js');
  ctx = await startTestApp(dir, config);
  admin = makeClient(ctx.base);
  customer = makeClient(ctx.base);
});

after(async () => {
  await ctx.stop();
});

test('initial administrator is provisioned from ADMIN_EMAIL', () => {
  assert.equal(ctx.bootstrap.created, true);
  assert.equal(ctx.bootstrap.email, 'admin@test.local');
  assert.equal(ctx.bootstrap.generated, false);
});

test('registration validates input and rejects weak passwords', async () => {
  const api = makeClient(ctx.base);
  const bad = await api.post('/api/auth/register', { email: 'not-an-email', password: 'short', name: 'A', accept_terms: false });
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error.code, 'validation_error');
  assert.ok(bad.body.error.details.email);
  assert.ok(bad.body.error.details.name);
  assert.ok(bad.body.error.details.accept_terms);

  const weak = await api.post('/api/auth/register', { email: 'weak@test.local', password: 'short1', name: 'Weak User', accept_terms: true });
  assert.equal(weak.status, 422);
  assert.ok(weak.body.error.details.password);
});

test('customer can register, view profile and log out', async () => {
  const user = await registerCustomer(customer, { email: 'shopper@test.local' });
  assert.equal(user.email, 'shopper@test.local');
  const me = await customer.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, 'shopper@test.local');
  assert.equal(me.body.user.role, 'customer');

  const dup = await makeClient(ctx.base).post('/api/auth/register', { email: 'shopper@test.local', password: 'AnotherPass-123', name: 'Dup', accept_terms: true });
  assert.equal(dup.status, 409);

  const out = await customer.post('/api/auth/logout');
  assert.equal(out.status, 200);
  const meAfter = await customer.get('/api/auth/me');
  assert.equal(meAfter.body.user, null);
});

test('customer login rejects wrong password and accepts right password', async () => {
  const api = makeClient(ctx.base);
  const wrong = await api.post('/api/auth/login', { email: 'shopper@test.local', password: 'WrongPass-123' });
  assert.equal(wrong.status, 401);
  const right = await api.post('/api/auth/login', { email: 'shopper@test.local', password: 'CustomerPass-123' });
  assert.equal(right.status, 200);
  assert.equal(right.body.user.email, 'shopper@test.local');
  assert.equal(right.body.admin, false);
});

test('customers cannot access admin endpoints or admin login', async () => {
  const api = makeClient(ctx.base);
  await registerCustomer(api, { email: 'nosy@test.local' });
  const adminLogin = await api.post('/api/admin/auth/login', { email: 'nosy@test.local', password: 'CustomerPass-123' });
  assert.equal(adminLogin.status, 401);
  const dash = await api.get('/api/admin/dashboard');
  assert.equal(dash.status, 401);
  const products = await api.get('/api/admin/products');
  assert.equal(products.status, 401);
});

test('admin login works and wrong password is rejected', async () => {
  const bad = await admin.post('/api/admin/auth/login', { email: 'admin@test.local', password: 'WrongPassword-1' });
  assert.equal(bad.status, 401);
  const ok = await admin.post('/api/admin/auth/login', { email: 'admin@test.local', password: 'AdminPass-12345' });
  assert.equal(ok.status, 200);
  const me = await admin.get('/api/admin/auth/me');
  assert.equal(me.body.user.role, 'admin');
  assert.deepEqual(me.body.user.permissions, ['*']);
  const dash = await admin.get('/api/admin/dashboard');
  assert.equal(dash.status, 200);

  // The owner and staff sign in from the normal sign-in page and get an admin session.
  const viaStore = makeClient(ctx.base);
  const viaLogin = await viaStore.post('/api/auth/login', { email: 'admin@test.local', password: 'AdminPass-12345' });
  assert.equal(viaLogin.status, 200);
  assert.equal(viaLogin.body.admin, true);
  assert.equal((await viaStore.get('/api/admin/auth/me')).body.user.role, 'admin');
  assert.equal((await viaStore.get('/api/admin/dashboard')).status, 200);
});

test('admin session cookie alone does not grant customer account access', async () => {
  const orders = await admin.get('/api/account/orders');
  assert.equal(orders.status, 401);
});

test('invitation-only staff onboarding and role permissions', async () => {
  const roles = await admin.get('/api/admin/roles');
  const supportRole = roles.body.items.find((r) => r.name === 'support_agent');
  assert.ok(supportRole);

  const invite = await admin.post('/api/admin/invites', { email: 'agent@test.local', role_id: supportRole.id });
  assert.equal(invite.status, 201);
  assert.ok(invite.body.accept_url.includes('/admin/accept-invite?token='));
  const token = new URL(invite.body.accept_url).searchParams.get('token');

  // There is no public admin registration endpoint.
  const publicReg = await makeClient(ctx.base).post('/api/admin/auth/register', { email: 'x@test.local', password: 'Whatever-123' });
  assert.ok([401, 404].includes(publicReg.status));
  const newUser = await admin.get('/api/admin/customers?q=x@test.local');
  assert.equal(newUser.body.items.length, 0);

  const staff = makeClient(ctx.base);
  const info = await staff.get(`/api/admin/auth/invite/${token}`);
  assert.equal(info.status, 200);
  assert.equal(info.body.invite.email, 'agent@test.local');

  const accept = await staff.post('/api/admin/auth/accept-invite', { token, name: 'Support Agent', password: 'AgentPass-12345' });
  assert.equal(accept.status, 200);

  // Invite cannot be reused.
  const reuse = await makeClient(ctx.base).post('/api/admin/auth/accept-invite', { token, name: 'Again', password: 'AgentPass-12345' });
  assert.equal(reuse.status, 404);

  // Staff cannot sign in as customer-admin without the admin portal session.
  const login = await staff.post('/api/admin/auth/login', { email: 'agent@test.local', password: 'AgentPass-12345' });
  assert.equal(login.status, 200);
  const orders = await staff.get('/api/admin/orders');
  assert.equal(orders.status, 200);
  // Support agents lack settings and staff permissions.
  const settings = await staff.get('/api/admin/settings');
  assert.equal(settings.status, 403);
  const staffList = await staff.post('/api/admin/invites', { email: 'other@test.local', role_id: supportRole.id });
  assert.equal(staffList.status, 403);
  const productWrite = await staff.post('/api/admin/products', { name: 'Nope', sku: 'NOPE-1', price_cents: 100 });
  assert.equal(productWrite.status, 403);
});

test('the initial administrator password can be changed', async () => {
  const res = await admin.post('/api/admin/profile/password', { current_password: 'AdminPass-12345', new_password: 'NewAdminPass-67890' });
  assert.equal(res.status, 200);
  const oldLogin = await makeClient(ctx.base).post('/api/admin/auth/login', { email: 'admin@test.local', password: 'AdminPass-12345' });
  assert.equal(oldLogin.status, 401);
  const newLogin = await makeClient(ctx.base).post('/api/admin/auth/login', { email: 'admin@test.local', password: 'NewAdminPass-67890' });
  assert.equal(newLogin.status, 200);
  // restore cookie for later tests
  await loginAdmin(admin, 'admin@test.local', 'NewAdminPass-67890');
});

test('customer data export and account deletion', async () => {
  const api = makeClient(ctx.base);
  await registerCustomer(api, { email: 'privacy@test.local', name: 'Privacy Person' });
  const exp = await api.post('/api/account/data-export');
  assert.equal(exp.status, 200);
  assert.equal(exp.body.account.email, 'privacy@test.local');
  assert.ok(Array.isArray(exp.body.orders));
  assert.ok(Array.isArray(exp.body.consents));

  const wrong = await api.post('/api/account/delete', { password: 'nope', confirm: 'DELETE' });
  assert.equal(wrong.status, 422);
  const notConfirmed = await api.post('/api/account/delete', { password: 'CustomerPass-123', confirm: 'yes' });
  assert.equal(notConfirmed.status, 422);
  const deleted = await api.post('/api/account/delete', { password: 'CustomerPass-123', confirm: 'DELETE' });
  assert.equal(deleted.status, 200);
  const me = await api.get('/api/auth/me');
  assert.equal(me.body.user, null);
  const login = await makeClient(ctx.base).post('/api/auth/login', { email: 'privacy@test.local', password: 'CustomerPass-123' });
  assert.equal(login.status, 401);
});

test('disabled customer cannot sign in', async () => {
  const api = makeClient(ctx.base);
  const user = await registerCustomer(api, { email: 'disabled@test.local' });
  const patch = await admin.patch(`/api/admin/customers/${user.id}`, { status: 'disabled' });
  assert.equal(patch.status, 200);
  const login = await makeClient(ctx.base).post('/api/auth/login', { email: 'disabled@test.local', password: 'CustomerPass-123' });
  assert.equal(login.status, 403);
  const me = await api.get('/api/auth/me');
  assert.equal(me.body.user, null);
});

test('account endpoints require a customer session', async () => {
  const anon = makeClient(ctx.base);
  for (const url of ['/api/account/orders', '/api/account/wishlist', '/api/account/addresses', '/api/account/profile']) {
    const res = await anon.get(url);
    assert.equal(res.status, 401, url);
  }
});
