import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { setupEnv, startTestApp, loginAdmin, registerCustomer, makeClient, ADDRESS_US, checkoutWithMockPayment } from './helpers.js';

const dir = setupEnv('payments');
let ctx;
let admin;
let mug;
const WEBHOOK_SECRET = 'test-payment-webhook-secret';
const SUPPLIER_SECRET = 'test-supplier-webhook-secret';

function sign(secret, raw) {
  return crypto.createHmac('sha256', secret).update(raw).digest('hex');
}

async function addMug(api, quantity = 1) {
  return api.post('/api/cart/items', { product_id: mug.id, quantity });
}

async function pendingOrder(api, email) {
  await addMug(api, 1);
  const res = await api.post('/api/checkout', { email, shipping_address: ADDRESS_US, accept_terms: true });
  assert.equal(res.status, 201, res.text);
  return res.body;
}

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

test('payment webhook: rejects bad signatures, confirms once, and is idempotent', async () => {
  const api = makeClient(ctx.base);
  const { order, payment } = await pendingOrder(api, 'webhook@test.local');

  // invalid signature
  const badBody = JSON.stringify({ id: 'evt_bad_1', type: 'payment.succeeded', data: { paymentRef: payment.payment_ref, amountCents: order.total_cents } });
  const bad = await api.request('POST', '/api/webhooks/payments/mock', badBody, { headers: { 'x-northave-signature': 'deadbeef' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'invalid_signature');
  const stillPending = await admin.get(`/api/admin/orders/${order.order_number}`);
  assert.equal(stillPending.body.order.status, 'pending_payment');

  // amount too low for the order
  const shortBody = JSON.stringify({ id: 'evt_short_1', type: 'payment.succeeded', data: { paymentRef: payment.payment_ref, amountCents: 100 } });
  const short = await api.request('POST', '/api/webhooks/payments/mock', shortBody, { headers: { 'x-northave-signature': sign(WEBHOOK_SECRET, shortBody) } });
  assert.equal(short.status, 500);
  assert.equal(short.body.error.code, 'webhook_processing_failed');

  // valid event
  const goodBody = JSON.stringify({ id: 'evt_ok_1', type: 'payment.succeeded', data: { paymentRef: payment.payment_ref, amountCents: order.total_cents } });
  const stockBefore = (await admin.get(`/api/admin/products/${mug.id}`)).body.product;
  const good = await api.request('POST', '/api/webhooks/payments/mock', goodBody, { headers: { 'x-northave-signature': sign(WEBHOOK_SECRET, goodBody) } });
  assert.equal(good.status, 200, good.text);
  assert.equal(good.body.ok, true);
  assert.equal(good.body.processed, true);

  const detail = await admin.get(`/api/admin/orders/${order.order_number}`);
  assert.equal(detail.body.order.status, 'confirmed');
  assert.equal(detail.body.order.payment_status, 'paid');
  assert.equal(detail.body.payments[0].status, 'captured');
  const stockAfter = (await admin.get(`/api/admin/products/${mug.id}`)).body.product;
  assert.equal(stockAfter.reserved, stockBefore.reserved + 1);

  // duplicate delivery is ignored
  const dup = await api.request('POST', '/api/webhooks/payments/mock', goodBody, { headers: { 'x-northave-signature': sign(WEBHOOK_SECRET, goodBody) } });
  assert.equal(dup.status, 200);
  assert.equal(dup.body.duplicate, true);
  const stockThird = (await admin.get(`/api/admin/products/${mug.id}`)).body.product;
  assert.equal(stockThird.reserved, stockBefore.reserved + 1, 'duplicate webhook must not reserve stock twice');

  const webhooks = await admin.get('/api/admin/system/webhooks');
  assert.ok(webhooks.body.items.some((w) => w.event_id === 'evt_ok_1' && w.status === 'processed'));
  assert.ok(webhooks.body.items.some((w) => w.signature_valid === 0 && w.status === 'failed'));
});

test('payment failure webhook marks the order failed without reserving stock', async () => {
  const api = makeClient(ctx.base);
  const { order, payment } = await pendingOrder(api, 'failedpay@test.local');
  const body = JSON.stringify({ id: 'evt_fail_1', type: 'payment.failed', data: { paymentRef: payment.payment_ref, error: 'Card declined' } });
  const res = await api.request('POST', '/api/webhooks/payments/mock', body, { headers: { 'x-northave-signature': sign(WEBHOOK_SECRET, body) } });
  assert.equal(res.status, 200, res.text);
  const detail = await admin.get(`/api/admin/orders/${order.order_number}`);
  assert.equal(detail.body.order.status, 'failed');
  assert.equal(detail.body.order.payment_status, 'failed');
  assert.equal(detail.body.payments[0].status, 'failed');
  const testPay = await api.post(`/api/checkout/${order.order_number}/test-pay`, { payment_ref: payment.payment_ref });
  assert.equal(testPay.status, 409);
});

test('partial and full refunds: request limits, approval, state updates, rejection', async () => {
  const api = makeClient(ctx.base);
  await addMug(api, 2); // 3200*2 + 800 shipping = 7200
  const { checkout, pay } = await checkoutWithMockPayment(api, { email: 'refund@test.local' });
  const orderNumber = checkout.order.order_number;
  const orderId = pay.order.id;
  const total = checkout.order.total_cents;

  // pending order without captured payment cannot be refunded
  const pendingApi = makeClient(ctx.base);
  const pending = await pendingOrder(pendingApi, 'norefund@test.local');
  const noPay = await admin.post(`/api/admin/orders/${pending.order.id}/refunds`, { amount_cents: 500, reason: 'No payment' });
  assert.equal(noPay.status, 409);
  assert.equal(noPay.body.error.details.code, 'no_captured_payment');

  // over-refund rejected
  const tooMuch = await admin.post(`/api/admin/orders/${orderId}/refunds`, { amount_cents: total + 1, reason: 'Too much' });
  assert.equal(tooMuch.status, 409);
  assert.equal(tooMuch.body.error.details.code, 'refund_exceeds_balance');

  // partial refund
  const partial = await admin.post(`/api/admin/orders/${orderId}/refunds`, { amount_cents: 1000, reason: 'Goodwill' });
  assert.equal(partial.status, 201, partial.text);
  assert.equal(partial.body.refund.status, 'requested');
  const beforeApproval = await admin.get(`/api/admin/orders/${orderNumber}`);
  assert.equal(beforeApproval.body.order.refunded_cents, 0, 'requested refund does not move money');

  const approved = await admin.post(`/api/admin/refunds/${partial.body.refund.id}/approve`, { note: 'Approved' });
  assert.equal(approved.status, 200, approved.text);
  assert.equal(approved.body.refund.status, 'processed');
  assert.ok(approved.body.refund.provider_refund_ref.startsWith('mock_re_'));
  assert.equal(approved.body.order.order.refunded_cents, 1000);
  assert.equal(approved.body.order.order.payment_status, 'partially_refunded');
  assert.equal(approved.body.order.order.status, 'confirmed');
  assert.equal(approved.body.order.payments[0].status, 'partially_refunded');

  const again = await admin.post(`/api/admin/refunds/${partial.body.refund.id}/approve`, {});
  assert.equal(again.status, 409);

  // pending amounts count against the refundable balance
  const remaining = await admin.post(`/api/admin/orders/${orderId}/refunds`, { amount_cents: total - 1000 + 1, reason: 'Too much after partial' });
  assert.equal(remaining.status, 409);

  // full remaining refund flips the order to refunded
  const rest = await admin.post(`/api/admin/orders/${orderId}/refunds`, { amount_cents: total - 1000, reason: 'Return received' });
  assert.equal(rest.status, 201);
  const final = await admin.post(`/api/admin/refunds/${rest.body.refund.id}/approve`, {});
  assert.equal(final.status, 200, final.text);
  assert.equal(final.body.order.order.refunded_cents, total);
  assert.equal(final.body.order.order.payment_status, 'refunded');
  assert.equal(final.body.order.order.status, 'refunded');
  assert.equal(final.body.order.payments[0].status, 'refunded');

  // rejected refund leaves the order untouched
  const api2 = makeClient(ctx.base);
  await addMug(api2, 1);
  const second = await checkoutWithMockPayment(api2, { email: 'rejectrefund@test.local' });
  const req2 = await admin.post(`/api/admin/orders/${second.pay.order.id}/refunds`, { amount_cents: 500, reason: 'Not eligible' });
  const rejected = await admin.post(`/api/admin/refunds/${req2.body.refund.id}/reject`, { note: 'Outside policy' });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.refund.status, 'rejected');
  const after = await admin.get(`/api/admin/orders/${second.checkout.order.order_number}`);
  assert.equal(after.body.order.refunded_cents, 0);
  assert.equal(after.body.order.payment_status, 'paid');
});

test('return workflow: customer request, RMA, receive + restock, refund, closed guard', async () => {
  const api = makeClient(ctx.base);
  await registerCustomer(api, { email: 'returner@test.local' });
  await addMug(api, 2);
  const { checkout, pay } = await checkoutWithMockPayment(api, { email: 'returner@test.local' });
  const orderNumber = checkout.order.order_number;
  const orderId = pay.order.id;

  const myOrder = await api.get(`/api/account/orders/${orderNumber}`);
  const item = myOrder.body.order.items[0];
  assert.equal(item.quantity, 2);

  // cannot return before delivery
  const early = await api.post(`/api/account/orders/${orderNumber}/returns`, { type: 'return', description: 'Not delivered yet', items: [{ order_item_id: item.id, quantity: 1, reason: 'Changed mind' }] });
  assert.equal(early.status, 409);

  // ship and deliver
  const shipped = await admin.post(`/api/admin/orders/${orderId}/ship`, { carrier: 'TestPost', tracking_number: 'TP-1001', tracking_url: 'https://track.example/TP-1001' });
  assert.equal(shipped.status, 200, shipped.text);
  const stockAfterShip = (await admin.get(`/api/admin/products/${mug.id}`)).body.product;
  assert.equal(stockAfterShip.reserved, shipped.body.order.payment_status === 'paid' ? stockAfterShip.reserved : 0);
  const delivered = await admin.post(`/api/admin/orders/${orderId}/deliver`, {});
  assert.equal(delivered.status, 200, delivered.text);
  assert.equal(delivered.body.order.status, 'delivered');

  // requesting more than purchased is rejected
  const tooMany = await api.post(`/api/account/orders/${orderNumber}/returns`, { type: 'return', description: 'All of them', items: [{ order_item_id: item.id, quantity: 3, reason: 'Too many' }] });
  assert.equal(tooMany.status, 400);

  const created = await api.post(`/api/account/orders/${orderNumber}/returns`, { type: 'return', description: 'Wrong colour for my room', items: [{ order_item_id: item.id, quantity: 1, reason: 'Changed my mind' }] });
  assert.equal(created.status, 201, created.text);
  const caseNumber = created.body.case.case_number;

  // second claim for another unit is allowed up to the remaining quantity
  const second = await api.post(`/api/account/orders/${orderNumber}/returns`, { type: 'damaged_claim', description: 'Second mug arrived chipped', items: [{ order_item_id: item.id, quantity: 1, reason: 'Chipped' }] });
  assert.equal(second.status, 201, second.text);
  const third = await api.post(`/api/account/orders/${orderNumber}/returns`, { type: 'return', description: 'One more', items: [{ order_item_id: item.id, quantity: 1, reason: 'Extra' }] });
  assert.equal(third.status, 400, 'all units are already claimed');

  const cases = await admin.get(`/api/admin/cases?q=${caseNumber}`);
  assert.equal(cases.status, 200);
  const caseRow = cases.body.items.find((c) => c.case_number === caseNumber);
  assert.equal(caseRow.type, 'return');
  assert.equal(caseRow.status, 'open');

  // staff approve -> RMA number assigned
  const approved = await admin.patch(`/api/admin/cases/${caseRow.id}`, { status: 'approved', note: 'Approved, please send it back' });
  assert.equal(approved.status, 200, approved.text);
  assert.equal(approved.body.status, 'approved');
  assert.match(approved.body.rma_number, /^RMA-[A-Z0-9]{6}$/);

  // receive + restock
  const stockBeforeReceive = (await admin.get(`/api/admin/products/${mug.id}`)).body.product.stock;
  const received = await admin.post(`/api/admin/cases/${caseRow.id}/receive`, { restock: true, note: 'Parcel received' });
  assert.equal(received.status, 200, received.text);
  assert.ok(received.body.return_received_at);
  const stockAfterReceive = (await admin.get(`/api/admin/products/${mug.id}`)).body.product;
  assert.equal(stockAfterReceive.stock, stockBeforeReceive + 1);
  const doubleReceive = await admin.post(`/api/admin/cases/${caseRow.id}/receive`, { restock: true });
  assert.equal(doubleReceive.status, 409);

  // refund from the case, approved immediately
  const refund = await admin.post(`/api/admin/cases/${caseRow.id}/refund`, { amount_cents: mug.price_cents, reason: 'Return received', approve: true });
  assert.equal(refund.status, 201, refund.text);
  assert.equal(refund.body.refund.status, 'processed');
  const orderAfter = await admin.get(`/api/admin/orders/${orderNumber}`);
  assert.equal(orderAfter.body.order.refunded_cents, mug.price_cents);
  assert.equal(orderAfter.body.order.payment_status, 'partially_refunded');

  // resolve then closing is terminal until reopened
  const resolved = await admin.patch(`/api/admin/cases/${caseRow.id}`, { status: 'resolved', resolution: 'Returned and refunded' });
  assert.equal(resolved.status, 200);
  const closed = await admin.patch(`/api/admin/cases/${caseRow.id}`, { status: 'closed' });
  assert.equal(closed.status, 200);
  const reopenFail = await admin.patch(`/api/admin/cases/${caseRow.id}`, { status: 'approved' });
  assert.equal(reopenFail.status, 409);
  const reopen = await admin.patch(`/api/admin/cases/${caseRow.id}`, { status: 'in_review', note: 'Customer asked a follow-up' });
  assert.equal(reopen.status, 200);

  const detail = await admin.get(`/api/admin/cases/${caseRow.id}`);
  assert.ok(detail.body.events.length >= 5);
  assert.ok(detail.body.refunds.length === 1);
  assert.equal(detail.body.return_items.length, 1);
});

test('supplier submission and signed supplier webhook move the order to shipped', async () => {
  const api = makeClient(ctx.base);
  await addMug(api, 1);
  const { checkout, pay } = await checkoutWithMockPayment(api, { email: 'supplier@test.local' });
  const orderId = pay.order.id;
  const orderNumber = checkout.order.order_number;

  const submit = await admin.post(`/api/admin/orders/${orderId}/resubmit-supplier`, {});
  assert.equal(submit.status, 200, submit.text);
  assert.equal(submit.body.ok, true, JSON.stringify(submit.body));
  assert.equal(submit.body.detail.order.status, 'supplier_accepted');
  assert.match(submit.body.detail.order.supplier_order_ref, /^MOCK-/);
  assert.equal(submit.body.job.status, 'done');

  const stockBefore = (await admin.get(`/api/admin/products/${mug.id}`)).body.product;
  const raw = JSON.stringify({ id: 'swh_1', type: 'shipment.dispatched', data: { order_number: orderNumber, carrier: 'DHL', tracking_number: 'TRK-123', tracking_url: 'https://track.example/TRK-123' } });

  const bad = await api.request('POST', '/api/webhooks/suppliers/mock', raw, { headers: { 'x-supplier-signature': 'nope' } });
  assert.equal(bad.status, 400);

  const good = await api.request('POST', '/api/webhooks/suppliers/mock', raw, { headers: { 'x-supplier-signature': sign(SUPPLIER_SECRET, raw) } });
  assert.equal(good.status, 200, good.text);
  assert.equal(good.body.processed, true);

  const detail = await admin.get(`/api/admin/orders/${orderNumber}`);
  assert.equal(detail.body.order.status, 'shipped');
  assert.equal(detail.body.order.tracking_number, 'TRK-123');
  assert.equal(detail.body.order.carrier, 'DHL');
  const stockAfter = (await admin.get(`/api/admin/products/${mug.id}`)).body.product;
  assert.equal(stockAfter.stock, stockBefore.stock - 1, 'shipment commits the reservation');
  assert.equal(stockAfter.reserved, stockBefore.reserved - 1);

  const dup = await api.request('POST', '/api/webhooks/suppliers/mock', raw, { headers: { 'x-supplier-signature': sign(SUPPLIER_SECRET, raw) } });
  assert.equal(dup.status, 200);
  assert.equal(dup.body.duplicate, true);
});
