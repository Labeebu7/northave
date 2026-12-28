import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupEnv, startTestApp, loginAdmin, registerCustomer, makeClient, ADDRESS_US, ADDRESS_GB, checkoutWithMockPayment } from './helpers.js';

const dir = setupEnv('checkout');
let ctx;
let admin;
let mug;
let weekender;

async function addBySlug(api, slug, quantity) {
  const p = await api.get(`/api/products/${slug}`);
  return api.post('/api/cart/items', { product_id: p.body.product.id, quantity });
}

before(async () => {
  const { config } = await import('../server/config.js');
  ctx = await startTestApp(dir, config);
  admin = makeClient(ctx.base);
  await loginAdmin(admin);
  const api = makeClient(ctx.base);
  mug = (await api.get('/api/products/kiln-stoneware-mug')).body.product;
  weekender = (await api.get('/api/products/ardent-weekender-bag')).body.product;
});

after(async () => {
  await ctx.stop();
});

test('cart: add, update, remove and stock guards', async () => {
  const api = makeClient(ctx.base);
  let empty = await api.get('/api/cart');
  assert.equal(empty.status, 200);
  assert.equal(empty.body.item_count, 0);

  const added = await api.post('/api/cart/items', { product_id: mug.id, quantity: 2 });
  assert.equal(added.status, 201, added.text);
  assert.equal(added.body.item_count, 2);
  assert.equal(added.body.subtotal_cents, mug.price_cents * 2);
  const itemId = added.body.items[0].item_id;

  const patched = await api.patch(`/api/cart/items/${itemId}`, { quantity: 3 });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.item_count, 3);

  const tooMany = await api.patch(`/api/cart/items/${itemId}`, { quantity: 50 });
  assert.equal(tooMany.status, 422);

  // stock guard: reduce stock below the requested quantity
  const lowStock = await admin.post(`/api/admin/products/${mug.id}/adjust-stock`, { delta: -(mug.available - 2), note: 'test low stock' });
  assert.equal(lowStock.status, 200);
  const overStock = await api.patch(`/api/cart/items/${itemId}`, { quantity: 3 });
  assert.equal(overStock.status, 409);
  assert.equal(overStock.body.error.details.code, 'insufficient_stock');
  await admin.post(`/api/admin/products/${mug.id}/adjust-stock`, { delta: mug.available - 2, note: 'restore stock' });

  const removed = await api.del(`/api/cart/items/${itemId}`);
  assert.equal(removed.status, 200);
  assert.equal(removed.body.item_count, 0);

  const badQty = await api.post('/api/cart/items', { product_id: mug.id, quantity: 0 });
  assert.equal(badQty.status, 422);
  const noProduct = await api.post('/api/cart/items', { product_id: 999999, quantity: 1 });
  assert.equal(noProduct.status, 404);
});

test('shipping and tax estimates depend on destination', async () => {
  const api = makeClient(ctx.base);
  await addBySlug(api, 'kiln-stoneware-mug', 1);

  const us = await api.get('/api/cart?country=US&region=OR');
  assert.equal(us.status, 200);
  assert.equal(us.body.totals.shipping_cents, 800);
  assert.equal(us.body.totals.tax_cents, 0);
  assert.equal(us.body.totals.total_cents, mug.price_cents + 800);
  assert.ok(us.body.totals.shipping_options.length >= 2);

  const gb = await api.get('/api/cart?country=GB');
  assert.equal(gb.body.totals.shipping_cents, 1800);
  assert.equal(gb.body.totals.tax_rate, 20);
  assert.equal(gb.body.totals.tax_cents, Math.round(mug.price_cents * 0.2));

  // Countries not listed in a named zone fall back to the rest-of-world zone.
  const row = await api.get('/api/cart?country=ZZ');
  assert.equal(row.status, 200);
  assert.equal(row.body.totals.shipping_cents, 2800);
  assert.equal(row.body.totals.tax_cents, 0);
});

test('free shipping threshold applies to standard delivery', async () => {
  const api = makeClient(ctx.base);
  await addBySlug(api, 'ardent-weekender-bag', 1);
  const us = await api.get('/api/cart?country=US');
  assert.equal(us.body.totals.shipping_cents, 0, 'orders over $150 ship free on standard delivery');
  assert.equal(us.body.totals.total_cents, weekender.price_cents);
});

test('promotion codes: apply, reject invalid, discount at checkout, redemption counted', async () => {
  const promo = await admin.post('/api/admin/promotions', { code: 'SAVE10', name: 'Save 10%', type: 'percent', value: 10, min_subtotal_cents: 3000 });
  assert.equal(promo.status, 201);
  const api = makeClient(ctx.base);
  await addBySlug(api, 'kiln-stoneware-mug', 1);
  const bad = await api.post('/api/cart/promo', { code: 'NOTREAL' });
  assert.equal(bad.status, 400);
  const applied = await api.post('/api/cart/promo', { code: 'save10' });
  assert.equal(applied.status, 200, applied.text);
  assert.equal(applied.body.promo.discount_cents, 320);
  const view = await api.get('/api/cart?country=US');
  assert.equal(view.body.totals.discount_cents, 320);
  assert.equal(view.body.totals.total_cents, 3200 - 320 + 800);

  const { checkout, pay } = await checkoutWithMockPayment(api, { email: 'promo@test.local', promoCode: 'SAVE10' });
  assert.equal(checkout.order.discount_cents, 320);
  assert.equal(checkout.order.total_cents, 3680);
  assert.equal(pay.order.status, 'confirmed');
  const afterPromo = await admin.get(`/api/admin/promotions/${promo.body.promotion.id}/redemptions`);
  assert.equal(afterPromo.body.items.length, 1);
  const promos = await admin.get('/api/admin/promotions');
  const row = promos.body.items.find((p) => p.code === 'SAVE10');
  assert.equal(row.used_count, 1);

  // expired code cannot be used at checkout
  const api2 = makeClient(ctx.base);
  await addBySlug(api2, 'kiln-stoneware-mug', 1);
  const expired = await admin.post('/api/admin/promotions', { code: 'OLDCODE', type: 'fixed', value: 500, ends_at: '2020-01-01T00:00:00.000Z' });
  assert.equal(expired.status, 201);
  const res = await api2.post('/api/checkout', { email: 'old@test.local', shipping_address: ADDRESS_US, promo_code: 'OLDCODE', accept_terms: true });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.details.code, 'promotion_invalid');
});

test('checkout requires terms, valid details and creates a pending order', async () => {
  const api = makeClient(ctx.base);
  await addBySlug(api, 'kiln-stoneware-mug', 1);
  const noTerms = await api.post('/api/checkout', { email: 'a@test.local', shipping_address: ADDRESS_US });
  assert.equal(noTerms.status, 422);
  const badAddress = await api.post('/api/checkout', { email: 'a@test.local', shipping_address: { ...ADDRESS_US, country: 'USA' }, accept_terms: true });
  assert.equal(badAddress.status, 422);

  const emptyCart = makeClient(ctx.base);
  const empty = await emptyCart.post('/api/checkout', { email: 'a@test.local', shipping_address: ADDRESS_US, accept_terms: true });
  assert.equal(empty.status, 409);
  assert.equal(empty.body.error.details.code, 'cart_empty');

  const res = await api.post('/api/checkout', { email: 'pending@test.local', shipping_address: ADDRESS_US, accept_terms: true });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.body.order.status, 'pending_payment');
  assert.equal(res.body.order.payment_status, 'pending');
  assert.match(res.body.order.order_number, /^NH-\d{4}-[A-Z0-9]{6}$/);
  assert.equal(res.body.payment.provider, 'mock');
  assert.equal(res.body.payment.test_mode, true);
  assert.ok(res.body.payment.payment_ref.startsWith('mock_pi_'));
});

test('test payment confirms order, reserves stock, and is idempotent', async () => {
  const api = makeClient(ctx.base);
  await addBySlug(api, 'kiln-stoneware-mug', 2);
  const beforeStock = (await admin.get(`/api/admin/products/${mug.id}`)).body.product;
  const { checkout, pay } = await checkoutWithMockPayment(api, { email: 'paid@test.local' });
  assert.equal(pay.order.status, 'confirmed');
  assert.equal(pay.order.payment_status, 'paid');
  assert.equal(pay.order.fulfillment_status, 'unfulfilled');
  assert.ok(pay.order.confirmed_at);
  assert.equal(pay.order.supplier_order_ref, '', 'supplier submission runs in the background job');
  const afterStock = (await admin.get(`/api/admin/products/${mug.id}`)).body.product;
  assert.equal(afterStock.reserved, beforeStock.reserved + 2);
  assert.equal(afterStock.stock, beforeStock.stock, 'stock is committed at shipment, not confirmation');

  // Repeated test-pay returns the same state without reserving again.
  const again = await api.post(`/api/checkout/${checkout.order.order_number}/test-pay`, { payment_ref: checkout.payment.payment_ref });
  assert.equal(again.status, 200);
  const stock3 = (await admin.get(`/api/admin/products/${mug.id}`)).body.product;
  assert.equal(stock3.reserved, beforeStock.reserved + 2);

  // Cart was converted; a new cart is empty.
  const cart = await api.get('/api/cart');
  assert.equal(cart.body.item_count, 0);

  // Order tracking works only with the right email.
  const wrong = await api.get(`/api/orders/lookup?order_number=${checkout.order.order_number}&email=other@test.local`);
  assert.equal(wrong.status, 404);
  const track = await api.get(`/api/orders/lookup?order_number=${checkout.order.order_number}&email=paid@test.local`);
  assert.equal(track.status, 200);
  assert.equal(track.body.order.status, 'confirmed');
  assert.ok(track.body.events.some((e) => e.type === 'payment.captured'));
  assert.equal(track.body.items.length, 1);
});

test('checkout idempotency key prevents duplicate orders', async () => {
  const api = makeClient(ctx.base);
  await addBySlug(api, 'kiln-stoneware-mug', 1);
  const body = { email: 'idem@test.local', shipping_address: ADDRESS_US, accept_terms: true };
  const first = await api.post('/api/checkout', body, { headers: { 'Idempotency-Key': 'idem-key-1' } });
  assert.equal(first.status, 201);
  const second = await api.post('/api/checkout', body, { headers: { 'Idempotency-Key': 'idem-key-1' } });
  assert.equal(second.status, 201);
  assert.equal(second.body.order.order_number, first.body.order.order_number);
  const list = await admin.get('/api/admin/orders?q=idem@test.local');
  assert.equal(list.body.items.length, 1);
});

test('customer account: orders, cancellation rules, addresses and wishlist', async () => {
  const api = makeClient(ctx.base);
  await registerCustomer(api, { email: 'account@test.local' });

  // address book
  const addr = await api.post('/api/account/addresses', { ...ADDRESS_US, label: 'Home', is_default_shipping: true });
  assert.equal(addr.status, 201);
  const list = await api.get('/api/account/addresses');
  assert.equal(list.body.items.length, 1);
  const upd = await api.put(`/api/account/addresses/${addr.body.address.id}`, { ...ADDRESS_US, label: 'Work' });
  assert.equal(upd.status, 200);

  // wishlist
  const w = await api.post('/api/account/wishlist', { product_id: mug.id });
  assert.equal(w.status, 201);
  const wl = await api.get('/api/account/wishlist');
  assert.equal(wl.body.items.length, 1);
  await api.del(`/api/account/wishlist/${mug.id}`);
  assert.equal((await api.get('/api/account/wishlist')).body.items.length, 0);

  // pending order can be cancelled by the customer
  await addBySlug(api, 'kiln-stoneware-mug', 1);
  const created = await api.post('/api/checkout', { email: 'account@test.local', shipping_address: ADDRESS_US, accept_terms: true });
  assert.equal(created.status, 201);
  const number = created.body.order.order_number;
  const cancel = await api.post(`/api/account/orders/${number}/cancel`, { reason: 'Changed my mind' });
  assert.equal(cancel.status, 200);
  assert.equal(cancel.body.order.status, 'cancelled');
  assert.equal(cancel.body.order.payment_status, 'cancelled');

  // paid order cannot be cancelled online
  await addBySlug(api, 'kiln-stoneware-mug', 1);
  const paid = await checkoutWithMockPayment(api, { email: 'account@test.local' });
  const cancelPaid = await api.post(`/api/account/orders/${paid.checkout.order.order_number}/cancel`, { reason: 'Too late' });
  assert.equal(cancelPaid.status, 409);

  const orders = await api.get('/api/account/orders');
  assert.equal(orders.body.items.length, 2);
  const detail = await api.get(`/api/account/orders/${paid.checkout.order.order_number}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.order.items.length, 1);

  // another customer cannot read the order
  const other = makeClient(ctx.base);
  await registerCustomer(other, { email: 'other-account@test.local' });
  const peek = await other.get(`/api/account/orders/${paid.checkout.order.order_number}`);
  assert.equal(peek.status, 404);
});

test('manual/offline payment confirmed by staff creates a traceable payment record', async () => {
  const api = makeClient(ctx.base);
  await addBySlug(api, 'kiln-stoneware-mug', 1);
  const res = await api.post('/api/checkout', { email: 'offline@test.local', shipping_address: ADDRESS_US, accept_terms: true });
  const detail = await admin.get(`/api/admin/orders/${res.body.order.order_number}`);
  const confirm = await admin.post(`/api/admin/orders/${detail.body.order.id}/transition`, { status: 'confirmed', note: 'Bank transfer received' });
  assert.equal(confirm.status, 200, confirm.text);
  assert.equal(confirm.body.order.payment_status, 'paid');
  assert.equal(confirm.body.order.status, 'confirmed');
  assert.ok(confirm.body.payments.some((p) => p.provider === 'manual' && p.status === 'captured'));
});

test('oversell protection: a second paid order for the last unit goes on hold with an exception case', async () => {
  // create a product with exactly 1 unit
  const p = await admin.post('/api/admin/products', { name: 'Limited Test Item', sku: 'LIMIT-1', price_cents: 5000, stock: 1, status: 'active', supplier_id: null });
  assert.equal(p.status, 201, p.text);
  const pid = p.body.product.id;

  const a = makeClient(ctx.base);
  const b = makeClient(ctx.base);
  await a.post('/api/cart/items', { product_id: pid, quantity: 1 });
  await b.post('/api/cart/items', { product_id: pid, quantity: 1 });
  const ca = await a.post('/api/checkout', { email: 'a-oversell@test.local', shipping_address: ADDRESS_US, accept_terms: true });
  const cb = await b.post('/api/checkout', { email: 'b-oversell@test.local', shipping_address: ADDRESS_US, accept_terms: true });
  assert.equal(ca.status, 201);
  assert.equal(cb.status, 201);

  const pa = await a.post(`/api/checkout/${ca.body.order.order_number}/test-pay`, { payment_ref: ca.body.payment.payment_ref });
  assert.equal(pa.status, 200);
  assert.equal(pa.body.order.status, 'confirmed');

  const pb = await b.post(`/api/checkout/${cb.body.order.order_number}/test-pay`, { payment_ref: cb.body.payment.payment_ref });
  assert.equal(pb.status, 200, pb.text);
  assert.equal(pb.body.order.status, 'on_hold');
  assert.equal(pb.body.order.payment_status, 'paid');
  assert.ok(pb.body.cases.some((c) => c.type === 'order_exception'));
  const prod = await admin.get(`/api/admin/products/${pid}`);
  assert.equal(prod.body.product.reserved, 1);
  assert.equal(prod.body.product.reserved <= prod.body.product.stock, true);
});

test('unsupported shipping destination is rejected at checkout', async () => {
  const zones = await admin.get('/api/admin/shipping/zones');
  const rest = zones.body.items.find((z) => z.countries.includes('*'));
  await admin.put(`/api/admin/shipping/zones/${rest.id}`, { is_active: false });
  try {
    const api = makeClient(ctx.base);
    await addBySlug(api, 'kiln-stoneware-mug', 1);
    const estimate = await api.get('/api/cart?country=ZZ');
    assert.ok(estimate.body.shipping_error);
    const res = await api.post('/api/checkout', { email: 'nowhere@test.local', shipping_address: { ...ADDRESS_GB, country: 'ZZ' }, accept_terms: true });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.details.code, 'shipping_unavailable');
  } finally {
    await admin.put(`/api/admin/shipping/zones/${rest.id}`, { is_active: true });
  }
});
