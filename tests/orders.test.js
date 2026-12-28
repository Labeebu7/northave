import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupEnv, startTestApp, loginAdmin, registerCustomer, makeClient, ADDRESS_US, ADDRESS_GB, checkoutWithMockPayment } from './helpers.js';

const dir = setupEnv('orders');
let ctx;
let admin;
let mug;

async function pendingOrder(api, email, address = ADDRESS_US, extra = {}) {
  const p = await api.get('/api/products/kiln-stoneware-mug');
  await api.post('/api/cart/items', { product_id: p.body.product.id, quantity: 1 });
  const res = await api.post('/api/checkout', { email, shipping_address: address, accept_terms: true, ...extra });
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

test('order state machine rejects invalid transitions', async () => {
  const { canTransition, ORDER_TRANSITIONS, ORDER_STATUSES } = await import('../server/services/orders.js');
  assert.equal(canTransition('pending_payment', 'confirmed'), true);
  assert.equal(canTransition('pending_payment', 'shipped'), false);
  assert.equal(canTransition('delivered', 'pending_payment'), false);
  assert.equal(canTransition('refunded', 'confirmed'), false);
  assert.equal(canTransition('cancelled', 'shipped'), false);
  // every target status is a known status
  for (const targets of Object.values(ORDER_TRANSITIONS)) {
    for (const t of targets) assert.ok(ORDER_STATUSES.includes(t), `unknown target ${t}`);
  }

  const api = makeClient(ctx.base);
  const { order } = await pendingOrder(api, 'statemachine@test.local');
  const invalid = await admin.post(`/api/admin/orders/${order.id}/transition`, { status: 'shipped' });
  assert.equal(invalid.status, 409);
  assert.equal(invalid.body.error.details.code, 'invalid_transition');
  const unknown = await admin.post(`/api/admin/orders/${order.id}/transition`, { status: 'teleported' });
  assert.equal(unknown.status, 422);
});

test('full fulfilment flow with tracking, delivery, completion and customer tracking page', async () => {
  const api = makeClient(ctx.base);
  await registerCustomer(api, { email: 'journey@test.local' });
  await api.post('/api/cart/items', { product_id: mug.id, quantity: 1 });
  const { checkout, pay } = await checkoutWithMockPayment(api, { email: 'journey@test.local' });
  const id = pay.order.id;
  const number = checkout.order.order_number;
  const stockBefore = (await admin.get(`/api/admin/products/${mug.id}`)).body.product;

  const processing = await admin.post(`/api/admin/orders/${id}/transition`, { status: 'processing', note: 'Picking items' });
  assert.equal(processing.status, 200);
  assert.equal(processing.body.order.status, 'processing');

  const ship = await admin.post(`/api/admin/orders/${id}/ship`, { carrier: 'Northave Post', tracking_number: 'NP-555', tracking_url: 'https://track.example/NP-555' });
  assert.equal(ship.status, 200, ship.text);
  assert.equal(ship.body.order.status, 'shipped');
  assert.equal(ship.body.order.fulfillment_status, 'shipped');
  assert.ok(ship.body.order.shipped_at);
  const stockShipped = (await admin.get(`/api/admin/products/${mug.id}`)).body.product;
  assert.equal(stockShipped.stock, stockBefore.stock - 1);
  assert.equal(stockShipped.reserved, stockBefore.reserved - 1);

  const transit = await admin.post(`/api/admin/orders/${id}/transition`, { status: 'in_transit', note: 'On the way' });
  assert.equal(transit.status, 200);
  const delivered = await admin.post(`/api/admin/orders/${id}/deliver`, {});
  assert.equal(delivered.status, 200);
  assert.equal(delivered.body.order.status, 'delivered');
  assert.ok(delivered.body.order.delivered_at);
  const completed = await admin.post(`/api/admin/orders/${id}/transition`, { status: 'completed', note: 'Closed' });
  assert.equal(completed.status, 200);

  const types = completed.body.events.map((e) => e.type);
  assert.ok(types.includes('order.created'));
  assert.ok(types.includes('payment.captured'));
  assert.ok(types.includes('status_changed'));
  assert.ok(completed.body.events.every((e, i, arr) => i === 0 || e.id > arr[i - 1].id), 'events are in order');

  const track = await api.get(`/api/orders/lookup?order_number=${number}&email=journey@test.local`);
  assert.equal(track.status, 200);
  assert.equal(track.body.order.status, 'completed');
  assert.equal(track.body.order.tracking_number, 'NP-555');
  assert.equal(track.body.order.carrier, 'Northave Post');

  // completed order cannot be cancelled
  const cancel = await admin.post(`/api/admin/orders/${id}/cancel`, { reason: 'Too late' });
  assert.equal(cancel.status, 409);

  // emails were logged for confirmation and shipment
  const { all } = await import('../server/db.js');
  const templates = all("SELECT template, status FROM email_logs WHERE to_email = 'journey@test.local'").map((r) => r.template);
  assert.ok(templates.includes('order_confirmation'));
  assert.ok(templates.includes('order_shipped'));
});

test('cancelling a paid order releases stock and opens a refund request case', async () => {
  const api = makeClient(ctx.base);
  await api.post('/api/cart/items', { product_id: mug.id, quantity: 2 });
  const { checkout, pay } = await checkoutWithMockPayment(api, { email: 'cancelpaid@test.local' });
  const id = pay.order.id;
  const stockBefore = (await admin.get(`/api/admin/products/${mug.id}`)).body.product;

  const cancel = await admin.post(`/api/admin/orders/${id}/cancel`, { reason: 'Customer asked to cancel before dispatch' });
  assert.equal(cancel.status, 200, cancel.text);
  assert.equal(cancel.body.order.status, 'cancelled');
  assert.equal(cancel.body.order.payment_status, 'paid');
  const refundCase = cancel.body.cases.find((c) => c.type === 'refund_request');
  assert.ok(refundCase, 'refund request case opened for the paid amount');
  assert.equal(refundCase.priority, 'high');

  const stockAfter = (await admin.get(`/api/admin/products/${mug.id}`)).body.product;
  assert.equal(stockAfter.reserved, stockBefore.reserved - 2);

  const cases = await admin.get(`/api/admin/cases/${refundCase.id}`);
  assert.equal(cases.body.amount_cents, checkout.order.total_cents);

  // refund through the case and verify the order ends as refunded
  const refund = await admin.post(`/api/admin/cases/${refundCase.id}/refund`, { amount_cents: checkout.order.total_cents, reason: 'Cancelled paid order', approve: true });
  assert.equal(refund.status, 201, refund.text);
  const detail = await admin.get(`/api/admin/orders/${checkout.order.order_number}`);
  assert.equal(detail.body.order.status, 'refunded');
  assert.equal(detail.body.order.payment_status, 'refunded');
  assert.equal(detail.body.order.refunded_cents, checkout.order.total_cents);
});

test('customer-facing balance: anonymous customers cannot read admin-facing order data', async () => {
  const anon = makeClient(ctx.base);
  const res = await anon.get('/api/admin/orders');
  assert.equal(res.status, 401);
  const cases = await anon.get('/api/admin/cases');
  assert.equal(cases.status, 401);
  const refunds = await anon.get('/api/admin/refunds');
  assert.equal(refunds.status, 401);
  const customers = await anon.get('/api/admin/customers');
  assert.equal(customers.status, 401);
  const staff = await anon.get('/api/admin/staff');
  assert.equal(staff.status, 401);
});

test('supplier failure is retried and dead-lettered correctly by the job system', async () => {
  const api = makeClient(ctx.base);
  await api.post('/api/cart/items', { product_id: mug.id, quantity: 1 });
  const { pay } = await checkoutWithMockPayment(api, { email: 'supplierfail@test.local' });
  const orderId = pay.order.id;

  const suppliers = await admin.get('/api/admin/suppliers');
  const mock = suppliers.body.items.find((s) => s.adapter === 'mock');
  assert.ok(mock);

  // First attempt fails (simulated outage); the job stays queued for retry.
  await admin.put(`/api/admin/suppliers/${mock.id}`, { config: { fail_next: true } });
  const first = await admin.post(`/api/admin/orders/${orderId}/resubmit-supplier`, {});
  assert.equal(first.status, 200, first.text);
  assert.equal(first.body.ok, false);
  assert.equal(first.body.job.status, 'queued');
  assert.equal(first.body.job.attempts, 1);
  assert.match(first.body.job.last_error, /Simulated supplier outage/);
  assert.equal(first.body.detail.order.status, 'submitted_to_supplier');

  // Retrying the job runs again immediately and succeeds now that the outage is cleared.
  const retry = await admin.post(`/api/admin/system/jobs/${first.body.job.id}/retry`, {});
  assert.equal(retry.status, 200, retry.text);
  assert.equal(retry.body.result.ok, true);
  assert.equal(retry.body.job.status, 'done');
  const detail = await admin.get(`/api/admin/orders/${orderId}`);
  assert.equal(detail.body.order.status, 'supplier_accepted');
  assert.ok(detail.body.events.some((e) => e.type === 'supplier.submit_failed'));
  assert.ok(detail.body.events.some((e) => e.type === 'supplier.accepted'));

  // A job that cannot succeed with max_attempts 1 goes to the dead letter queue and raises an alert.
  const badJob = await admin.post('/api/admin/system/jobs', { type: 'inventory_sync', payload: {}, run_now: true, max_attempts: 1 });
  assert.equal(badJob.status, 201, badJob.text);
  assert.equal(badJob.body.job.status, 'dead');
  assert.match(badJob.body.job.last_error, /supplierId/);
  const alerts = await admin.get('/api/admin/system/alerts?status=open');
  assert.ok(alerts.body.items.some((a) => a.type === 'job_dead' && a.entity_id === String(badJob.body.job.id)));
  const resolve = await admin.post(`/api/admin/system/alerts/${alerts.body.items.find((a) => a.type === 'job_dead').id}/resolve`, {});
  assert.equal(resolve.status, 200);
});

test('high-risk orders raise a fraud alert case with explainable signals', async () => {
  const api = makeClient(ctx.base);
  const p = (await api.get('/api/products/ardent-weekender-bag')).body.product;
  await api.post('/api/cart/items', { product_id: p.id, quantity: 7 }); // $1736
  const res = await api.post('/api/checkout', {
    email: 'buyer@mailinator.com',
    shipping_address: ADDRESS_US,
    billing_address: ADDRESS_GB,
    same_billing_address: false,
    accept_terms: true,
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.body.order.risk_level, 'high');
  assert.ok(res.body.order.risk_score >= 60);
  const pay = await api.post(`/api/checkout/${res.body.order.order_number}/test-pay`, { payment_ref: res.body.payment.payment_ref });
  assert.equal(pay.status, 200, pay.text);
  const fraud = pay.body.cases.find((c) => c.type === 'fraud_alert');
  assert.ok(fraud, 'fraud alert case created after payment');
  const detail = await admin.get(`/api/admin/cases/${fraud.id}`);
  assert.match(detail.body.description, /disposable email/i);
  assert.match(detail.body.description, /countries differ/i);
  assert.ok(detail.body.metadata.signals.length >= 2);
});

test('duplicate orders are detected and flagged for review', async () => {
  const api = makeClient(ctx.base);
  await api.post('/api/cart/items', { product_id: mug.id, quantity: 1 });
  const first = await checkoutWithMockPayment(api, { email: 'dup@test.local' });
  assert.ok(!first.pay.cases.some((c) => c.type === 'duplicate_order'));
  await api.post('/api/cart/items', { product_id: mug.id, quantity: 1 });
  const second = await checkoutWithMockPayment(api, { email: 'dup@test.local' });
  const dup = second.pay.cases.find((c) => c.type === 'duplicate_order');
  assert.ok(dup, 'duplicate order case created');
  const detail = await admin.get(`/api/admin/cases/${dup.id}`);
  assert.match(detail.body.description, new RegExp(first.checkout.order.order_number));
  assert.equal(detail.body.metadata.duplicate_of, first.checkout.order.order_number);
});

test('support tickets: public intake, staff reply by email, customer reply, internal notes and closing', async () => {
  const api = makeClient(ctx.base);
  const buyer = makeClient(ctx.base);
  await buyer.post('/api/cart/items', { product_id: mug.id, quantity: 1 });
  const { checkout } = await checkoutWithMockPayment(buyer, { email: 'ticket@test.local' });

  const ticketRes = await api.post('/api/support/tickets', {
    name: 'Ticket Person',
    email: 'ticket@test.local',
    subject: 'Where is my order?',
    category: 'order',
    order_number: checkout.order.order_number,
    message: 'Hello, can you tell me when my parcel will arrive?',
  });
  assert.equal(ticketRes.status, 201, ticketRes.text);
  const number = ticketRes.body.ticket_number;
  assert.match(number, /^TK-/);

  // wrong email cannot read the ticket
  const peek = await api.get(`/api/support/tickets/${number}?email=wrong@test.local`);
  assert.equal(peek.status, 404);
  const own = await api.get(`/api/support/tickets/${number}?email=ticket@test.local`);
  assert.equal(own.status, 200);
  assert.equal(own.body.messages.length, 1);

  // mismatched order number is rejected
  const badOrder = await api.post('/api/support/tickets', { name: 'X Y', email: 'other@test.local', subject: 'Bad order', message: 'This order is not mine', order_number: checkout.order.order_number });
  assert.equal(badOrder.status, 400);

  const list = await admin.get(`/api/admin/tickets?q=${number}`);
  const ticket = list.body.items[0];
  assert.equal(ticket.status, 'open');
  assert.equal(ticket.order_number, checkout.order.order_number);

  const internal = await admin.post(`/api/admin/tickets/${ticket.id}/replies`, { body: 'Internal: check warehouse first', is_internal: true });
  assert.equal(internal.status, 201);
  const afterInternal = await api.get(`/api/support/tickets/${number}?email=ticket@test.local`);
  assert.equal(afterInternal.body.messages.length, 1, 'internal notes are not shown to customers');

  const reply = await admin.post(`/api/admin/tickets/${ticket.id}/replies`, { body: 'Your order is on its way and should arrive in 2 days.' });
  assert.equal(reply.status, 201);
  assert.equal(reply.body.ticket.status, 'pending');
  const afterReply = await api.get(`/api/support/tickets/${number}?email=ticket@test.local`);
  assert.equal(afterReply.body.messages.length, 2);
  assert.equal(afterReply.body.messages[1].author_type, 'staff');

  const customerReply = await api.post(`/api/support/tickets/${number}/replies`, { email: 'ticket@test.local', body: 'Thank you!' });
  assert.equal(customerReply.status, 201);
  const reopened = await admin.get(`/api/admin/tickets/${ticket.id}`);
  assert.equal(reopened.body.ticket.status, 'open');

  const close = await admin.patch(`/api/admin/tickets/${ticket.id}`, { status: 'closed' });
  assert.equal(close.status, 200);
  const replyClosed = await api.post(`/api/support/tickets/${number}/replies`, { email: 'ticket@test.local', body: 'One more thing' });
  assert.equal(replyClosed.status, 409);
});

test('staff can open and escalate cases manually; complaints and supplier disputes are tracked', async () => {
  const c = await admin.post('/api/admin/cases', { type: 'supplier_dispute', subject: 'Late shipment from supplier', description: 'Order was accepted but not dispatched in time.', priority: 'high', amount_cents: 5000 });
  assert.equal(c.status, 201, c.text);
  const id = c.body.case.id;
  const esc = await admin.patch(`/api/admin/cases/${id}`, { status: 'escalated', note: 'Escalated to supplier manager' });
  assert.equal(esc.status, 200);
  assert.equal(esc.body.status, 'escalated');
  const note = await admin.post(`/api/admin/cases/${id}/events`, { note: 'Called supplier, awaiting written reply', type: 'supplier_contact' });
  assert.equal(note.status, 200);
  assert.equal(note.body.events.length, 3);
  const resolved = await admin.patch(`/api/admin/cases/${id}`, { status: 'resolved', resolution: 'Supplier credited the shipping cost' });
  assert.equal(resolved.status, 200);
  const filter = await admin.get('/api/admin/cases?group=suppliers&status=resolved');
  assert.ok(filter.body.items.some((x) => x.id === id));
});
