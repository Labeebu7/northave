import { config } from '../config.js';
import { get, all, run } from '../db.js';
import { ApiError, badRequest, conflict, notFound } from '../lib/http.js';
import { getGroup } from '../lib/settings.js';
import { nowIso, randomToken, hmacHex, safeEqual, uuid } from '../lib/util.js';
import { confirmOrder, failOrderPayment, getOrderDetail } from './orders.js';
import { runPostConfirmationChecks } from './fraud.js';
import { logError } from '../lib/logger.js';

/* ------------------------------------------------------------------ */
/* Mock adapter - safe simulated payments for development and tests.   */
/* ------------------------------------------------------------------ */
const mockAdapter = {
  name: 'mock',
  label: 'Test payments (mock)',
  isConfigured: () => true,
  isTestMode: () => true,
  async createPayment({ order }) {
    return {
      providerRef: `mock_pi_${randomToken(8)}`,
      status: 'requires_confirmation',
      clientSecret: null,
      testMode: true,
    };
  },
  async cancelPayment() {
    return { ok: true };
  },
  verifyWebhook(rawBody, headers) {
    const signature = headers['x-northave-signature'];
    const expected = hmacHex(config.paymentWebhookSecret, rawBody);
    let event = null;
    try {
      event = JSON.parse(rawBody);
    } catch {
      event = null;
    }
    return { valid: !!signature && safeEqual(signature, expected), event };
  },
  async refundPayment({ amountCents }) {
    if (!Number.isFinite(amountCents) || amountCents <= 0) throw new Error('Invalid refund amount');
    return { refundRef: `mock_re_${randomToken(8)}`, status: 'succeeded' };
  },
};

/* ------------------------------------------------------------------ */
/* Stripe adapter - requires STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET */
/* ------------------------------------------------------------------ */
async function stripeRequest(path, { method = 'POST', params, idempotencyKey } = {}) {
  if (!config.stripeSecretKey) throw new Error('Stripe is not configured (STRIPE_SECRET_KEY missing)');
  const headers = { Authorization: `Bearer ${config.stripeSecretKey}` };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  let url = `https://api.stripe.com/v1/${path}`;
  const init = { method, headers };
  if (params) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    const body = new URLSearchParams();
    const append = (prefix, value) => {
      if (value === null || value === undefined) return;
      if (Array.isArray(value)) value.forEach((v, i) => append(`${prefix}[${i}]`, v));
      else if (typeof value === 'object') Object.entries(value).forEach(([k, v]) => append(`${prefix}[${k}]`, v));
      else body.append(prefix, String(value));
    };
    Object.entries(params).forEach(([k, v]) => append(k, v));
    init.body = body.toString();
  }
  const res = await fetch(url, init);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error?.message || `Stripe request failed (${res.status})`);
  return json;
}

const stripeAdapter = {
  name: 'stripe',
  label: 'Stripe',
  isConfigured: () => !!config.stripeSecretKey,
  isTestMode: () => !config.stripeSecretKey.startsWith('sk_live_'),
  async createPayment({ order, idempotencyKey }) {
    const intent = await stripeRequest('payment_intents', {
      params: {
        amount: order.total_cents,
        currency: String(order.currency || 'USD').toLowerCase(),
        automatic_payment_methods: { enabled: 'true' },
        receipt_email: order.email,
        description: `Order ${order.order_number}`,
        metadata: { order_number: order.order_number, order_id: String(order.id) },
      },
      idempotencyKey: idempotencyKey || `order:${order.order_number}`,
    });
    return {
      providerRef: intent.id,
      status: intent.status === 'succeeded' ? 'succeeded' : 'requires_action',
      clientSecret: intent.client_secret || null,
      testMode: !config.stripeSecretKey.startsWith('sk_live_'),
    };
  },
  async cancelPayment({ payment }) {
    try {
      await stripeRequest(`payment_intents/${payment.provider_ref}/cancel`, { params: {} });
    } catch {
      /* intent may already be cancelled or succeeded */
    }
    return { ok: true };
  },
  verifyWebhook(rawBody, headers) {
    let event = null;
    try {
      event = JSON.parse(rawBody);
    } catch {
      event = null;
    }
    const header = headers['stripe-signature'] || '';
    if (!header || !config.stripeWebhookSecret) return { valid: false, event };
    const parts = {};
    for (const piece of String(header).split(',')) {
      const [k, v] = piece.split('=');
      if (k === 'v1') parts.v1 = v;
      if (k === 't') parts.t = v;
    }
    if (!parts.t || !parts.v1) return { valid: false, event };
    const age = Math.abs(Date.now() / 1000 - Number(parts.t));
    if (!Number.isFinite(age) || age > 300) return { valid: false, event };
    const expected = hmacHex(config.stripeWebhookSecret, `${parts.t}.${rawBody}`);
    return { valid: safeEqual(parts.v1, expected), event };
  },
  async refundPayment({ payment, amountCents, idempotencyKey }) {
    const refund = await stripeRequest('refunds', {
      params: {
        payment_intent: payment.provider_ref,
        amount: amountCents,
        reason: 'requested_by_customer',
        metadata: { order_id: String(payment.order_id) },
      },
      idempotencyKey,
    });
    return { refundRef: refund.id, status: refund.status };
  },
};

/** Offline payments recorded by staff (bank transfer, cash, invoice). Refunds are recorded locally. */
const manualAdapter = {
  name: 'manual',
  label: 'Manual / offline payment',
  isConfigured: () => true,
  isTestMode: () => false,
  async createPayment() {
    throw new Error('Manual payments are recorded by staff from the order screen.');
  },
  verifyWebhook() {
    return { valid: false, event: null };
  },
  async refundPayment() {
    return { refundRef: `manual_re_${randomToken(8)}`, status: 'recorded' };
  },
};

export function getPaymentAdapter(name) {
  if (name === 'mock') return mockAdapter;
  if (name === 'stripe') return stripeAdapter;
  if (name === 'manual') return manualAdapter;
  return null;
}

/** Current provider comes from admin settings; secrets come from the environment. */
export function getActivePaymentProvider() {
  const settings = getGroup('payments');
  const adapter = getPaymentAdapter(settings.provider);
  return {
    provider: settings.provider,
    testMode: !!settings.test_mode,
    adapter,
    configured: !!(adapter && adapter.isConfigured()),
    publishableKey: settings.provider === 'stripe' ? settings.stripe_publishable_key || config.stripePublishableKey : '',
  };
}

/** Create the payment intent for an order and store a payment row. */
export async function createPaymentForOrder(order, { idempotencyKey = '' } = {}) {
  const active = getActivePaymentProvider();
  if (!active.adapter || !active.configured) {
    throw new ApiError(503, 'payment_unavailable', 'The payment provider is not configured yet. Please choose another payment method or contact support.');
  }
  const result = await active.adapter.createPayment({ order, idempotencyKey });
  const now = nowIso();
  const status = result.status === 'succeeded' ? 'captured' : 'pending';
  const res = run(
    `INSERT INTO payments (order_id, provider, provider_ref, amount_cents, currency, status, idempotency_key, test_mode, raw, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    order.id,
    active.provider,
    result.providerRef,
    order.total_cents,
    order.currency,
    status,
    idempotencyKey,
    result.testMode ? 1 : 0,
    JSON.stringify({ status: result.status }),
    now,
    now,
  );
  run('UPDATE orders SET payment_provider = ?, payment_ref = ?, updated_at = ? WHERE id = ?', active.provider, result.providerRef, now, order.id);
  return {
    id: Number(res.lastInsertRowid),
    provider: active.provider,
    providerRef: result.providerRef,
    clientSecret: result.clientSecret || null,
    testMode: !!result.testMode,
    requiresAction: result.status === 'requires_action',
    succeeded: result.status === 'succeeded',
    status,
  };
}

/** Process one verified provider event. Throws on processing errors so retries are possible. */
export async function processPaymentEvent(provider, event) {
  const type = String(event?.type || '');
  const data = event?.data || {};
  const obj = data.object || {};
  const updateRaw = (paymentId, payload) => run('UPDATE payments SET raw = ?, updated_at = ? WHERE id = ?', JSON.stringify(payload).slice(0, 5000), nowIso(), paymentId);

  if (type === 'payment.succeeded' || type === 'payment_intent.succeeded') {
    const ref = data.paymentRef || obj.id;
    if (!ref) throw new Error('Payment event has no payment reference');
    const payment = get('SELECT * FROM payments WHERE provider = ? AND provider_ref = ? ORDER BY id DESC', provider, ref);
    if (!payment) throw new Error(`No payment found for reference ${ref}`);
    const amount = data.amountCents ?? obj.amount_received ?? obj.amount;
    if (amount !== undefined && amount !== null && Number(amount) < payment.amount_cents) {
      throw new Error('Paid amount is less than the amount due');
    }
    if (payment.status === 'captured') return { ignored: true, reason: 'already captured' };
    run("UPDATE payments SET status = 'captured', updated_at = ? WHERE id = ?", nowIso(), payment.id);
    updateRaw(payment.id, { eventId: event.id, type });
    const order = get('SELECT * FROM orders WHERE id = ?', payment.order_id);
    if (!order) throw new Error('Order for payment not found');
    await confirmOrder(order.id, { actorType: 'webhook', note: 'Payment verified by provider webhook' });
    try {
      runPostConfirmationChecks(order.id);
    } catch (err) {
      logError('error', 'post_confirmation_checks_failed', err, { order: order.order_number });
    }
    return { processed: true, order_number: order.order_number };
  }

  if (type === 'payment.failed' || type === 'payment_intent.payment_failed') {
    const ref = data.paymentRef || obj.id;
    const payment = ref ? get('SELECT * FROM payments WHERE provider = ? AND provider_ref = ? ORDER BY id DESC', provider, ref) : null;
    if (!payment) return { ignored: true, reason: 'unknown payment' };
    if (payment.status === 'captured') return { ignored: true, reason: 'already captured' };
    run("UPDATE payments SET status = 'failed', updated_at = ? WHERE id = ?", nowIso(), payment.id);
    updateRaw(payment.id, { eventId: event.id, type, error: data.error || obj.last_payment_error?.message || '' });
    failOrderPayment(payment.order_id, { note: 'Payment failed at the payment provider' });
    return { processed: true };
  }

  if (type === 'refund.succeeded' || type === 'charge.refunded') {
    const ref = data.refundRef || (type === 'refund.succeeded' ? obj.id : null);
    if (ref) {
      const refund = get('SELECT * FROM refunds WHERE provider_refund_ref = ?', ref);
      if (refund && refund.status !== 'processed') {
        run("UPDATE refunds SET status = 'processed', processed_at = ?, updated_at = ? WHERE id = ?", nowIso(), nowIso(), refund.id);
      }
    }
    return { processed: true };
  }

  return { ignored: true, reason: `Unhandled event type ${type}` };
}

/**
 * Verify and process an incoming payment webhook. Logs every delivery and is idempotent
 * per (provider, event_id).
 */
export async function handlePaymentWebhook(provider, rawBody, headers) {
  const adapter = getPaymentAdapter(provider);
  if (!adapter) throw notFound('Unknown payment provider');
  const verified = adapter.verifyWebhook(rawBody, headers);
  const event = verified.event;
  const eventId = event?.id ? String(event.id) : '';
  const type = String(event?.type || '');
  const now = nowIso();

  if (!verified.valid || !eventId) {
    run(
      `INSERT INTO webhook_events (provider, event_id, type, payload, signature_valid, status, error, received_at)
       VALUES (?, ?, ?, ?, 0, 'failed', ?, ?)`,
      provider,
      eventId || `invalid_${uuid()}`,
      type,
      String(rawBody).slice(0, 20000),
      'Invalid signature',
      now,
    );
    throw new ApiError(400, 'invalid_signature', 'Webhook signature verification failed');
  }

  const existing = get('SELECT * FROM webhook_events WHERE provider = ? AND event_id = ?', provider, eventId);
  if (existing && existing.status === 'processed') {
    return { ok: true, duplicate: true };
  }
  let webhookId;
  if (existing) {
    run("UPDATE webhook_events SET status = 'received', payload = ?, signature_valid = 1, error = '', received_at = ? WHERE id = ?", String(rawBody).slice(0, 20000), now, existing.id);
    webhookId = existing.id;
  } else {
    const res = run(
      `INSERT INTO webhook_events (provider, event_id, type, payload, signature_valid, status, received_at)
       VALUES (?, ?, ?, ?, 1, 'received', ?)`,
      provider,
      eventId,
      type,
      String(rawBody).slice(0, 20000),
      now,
    );
    webhookId = Number(res.lastInsertRowid);
  }

  try {
    const result = await processPaymentEvent(provider, event);
    run("UPDATE webhook_events SET status = 'processed', processed_at = ?, error = '' WHERE id = ?", nowIso(), webhookId);
    return { ok: true, ...result };
  } catch (err) {
    run("UPDATE webhook_events SET status = 'failed', processed_at = ?, error = ? WHERE id = ?", nowIso(), String(err.message || err).slice(0, 500), webhookId);
    logError('error', 'payment_webhook_failed', err, { provider, eventId, type });
    const wrapped = new ApiError(500, 'webhook_processing_failed', 'Webhook could not be processed');
    wrapped.webhookError = true;
    throw wrapped;
  }
}

/** Test-mode only: simulate the provider confirming a mock payment. */
export async function completeTestPayment(orderNumber, paymentRef = '') {
  const active = getActivePaymentProvider();
  if (!active.adapter || active.provider !== 'mock' || !active.testMode) {
    throw conflict('Test payments are only available with the mock provider in test mode.', { code: 'test_payment_unavailable' });
  }
  const order = get('SELECT * FROM orders WHERE order_number = ?', String(orderNumber || '').toUpperCase());
  if (!order) throw notFound('Order not found');
  const payment = paymentRef
    ? get('SELECT * FROM payments WHERE order_id = ? AND provider_ref = ?', order.id, paymentRef)
    : get('SELECT * FROM payments WHERE order_id = ? ORDER BY id DESC LIMIT 1', order.id);
  if (!payment) throw notFound('Payment not found for this order');
  if (payment.status === 'captured') return getOrderDetail(order.id);
  if (payment.provider !== 'mock') throw badRequest('This order uses a real payment provider.');
  if (order.status !== 'pending_payment' && order.status !== 'payment_review') {
    throw conflict(`Order is already ${order.status}.`);
  }
  const payload = {
    id: `evt_test_${randomToken(8)}`,
    type: 'payment.succeeded',
    created: Math.floor(Date.now() / 1000),
    data: { paymentRef: payment.provider_ref, amountCents: payment.amount_cents, orderNumber: order.order_number },
  };
  const raw = JSON.stringify(payload);
  const signature = hmacHex(config.paymentWebhookSecret, raw);
  const result = await handlePaymentWebhook('mock', raw, { 'x-northave-signature': signature });
  if (!result.ok) throw new ApiError(502, 'payment_failed', 'The test payment could not be completed.');
  return getOrderDetail(order.id);
}

/** Retry failed webhook events that had a valid signature (called by reconciliation and the admin panel). */
export async function reprocessFailedWebhooks() {
  const failed = all("SELECT * FROM webhook_events WHERE status = 'failed' AND signature_valid = 1 ORDER BY id ASC LIMIT 20");
  const results = [];
  for (const row of failed) {
    try {
      const event = JSON.parse(row.payload);
      if (!event?.id) continue;
      await processPaymentEvent(row.provider, event);
      run("UPDATE webhook_events SET status = 'processed', processed_at = ?, error = '' WHERE id = ?", nowIso(), row.id);
      results.push({ id: row.id, ok: true });
    } catch (err) {
      run('UPDATE webhook_events SET error = ? WHERE id = ?', String(err.message).slice(0, 500), row.id);
      results.push({ id: row.id, ok: false, error: err.message });
    }
  }
  return results;
}
