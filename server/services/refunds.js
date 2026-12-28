import { get, all, run, tx } from '../db.js';
import { ApiError, badRequest, conflict, notFound } from '../lib/http.js';
import { nowIso, randomCode } from '../lib/util.js';
import { applyRefundToOrder } from './orders.js';
import { getPaymentAdapter } from './payments.js';
import { addCaseEvent } from './cases.js';
import { sendRefundNotification } from './emails.js';
import { logError } from '../lib/logger.js';

function newRefundNumber() {
  let n = `RF-${randomCode(6)}`;
  while (get('SELECT id FROM refunds WHERE refund_number = ?', n)) n = `RF-${randomCode(6)}`;
  return n;
}

export function pendingRefundCents(orderId) {
  return get("SELECT COALESCE(SUM(amount_cents), 0) AS t FROM refunds WHERE order_id = ? AND status IN ('requested','approved')", orderId).t;
}

export function refundableCents(order) {
  return Math.max(0, order.total_cents - order.refunded_cents - pendingRefundCents(order.id));
}

/** Create a refund request. The refund is processed only after staff approval. */
export function createRefundRequest({ orderId, amountCents, reason = '', caseId = null, requestedBy = null, actorType = 'staff' }) {
  const order = get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) throw notFound('Order not found');
  const amount = Math.round(Number(amountCents));
  if (!Number.isFinite(amount) || amount <= 0) throw badRequest('Refund amount must be greater than zero.');
  if (!['paid', 'partially_refunded'].includes(order.payment_status)) {
    throw conflict('This order has no captured payment to refund.', { code: 'no_captured_payment' });
  }
  const refundable = refundableCents(order);
  if (amount > refundable) {
    throw conflict(`Refund exceeds the refundable balance (${(refundable / 100).toFixed(2)} ${order.currency}).`, {
      code: 'refund_exceeds_balance',
      refundable_cents: refundable,
    });
  }
  const now = nowIso();
  const res = run(
    `INSERT INTO refunds (refund_number, order_id, case_id, amount_cents, reason, status, requested_by, idempotency_key, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'requested', ?, ?, ?, ?)`,
    newRefundNumber(),
    order.id,
    caseId,
    amount,
    String(reason || '').slice(0, 1000),
    requestedBy,
    `refund:${order.order_number}:${randomCode(8)}`,
    now,
    now,
  );
  const refund = get('SELECT * FROM refunds WHERE id = ?', Number(res.lastInsertRowid));
  if (caseId) {
    const c = get('SELECT * FROM cases WHERE id = ?', caseId);
    if (c) {
      run('UPDATE cases SET refund_id = ?, amount_cents = ?, updated_at = ? WHERE id = ?', refund.id, amount, now, c.id);
      addCaseEvent(c.id, {
        type: 'refund_requested',
        note: `Refund ${refund.refund_number} requested for ${(amount / 100).toFixed(2)} ${order.currency}`,
        actorType,
        actorId: requestedBy,
      });
    }
  }
  return refund;
}

/** Approve a refund request and send the money back through the original payment provider. */
export async function approveRefund(refundId, { actorId = null, actorType = 'staff', note = '' } = {}) {
  const refund = get('SELECT * FROM refunds WHERE id = ?', refundId);
  if (!refund) throw notFound('Refund not found');
  if (!['requested', 'failed'].includes(refund.status)) throw conflict(`Refund is already ${refund.status}.`, { code: 'invalid_refund_state' });
  const order = get('SELECT * FROM orders WHERE id = ?', refund.order_id);
  if (!order) throw notFound('Order not found');
  const payment = get(
    "SELECT * FROM payments WHERE order_id = ? AND status IN ('captured','partially_refunded','refunded') ORDER BY id DESC LIMIT 1",
    order.id,
  );
  if (!payment) throw conflict('No captured payment exists for this order.', { code: 'no_captured_payment' });
  const adapter = getPaymentAdapter(payment.provider);
  if (!adapter || !adapter.isConfigured()) {
    throw new ApiError(503, 'payment_unavailable', 'The payment provider for this order is not configured.');
  }

  let result;
  try {
    result = await adapter.refundPayment({
      payment,
      amountCents: refund.amount_cents,
      idempotencyKey: `refund:${refund.refund_number}`,
      reason: refund.reason,
      order,
      refund,
    });
  } catch (err) {
    run("UPDATE refunds SET status = 'failed', note = ?, updated_at = ? WHERE id = ?", String(err.message || err).slice(0, 500), nowIso(), refund.id);
    logError('error', 'refund_provider_failed', err, { refund: refund.refund_number });
    throw new ApiError(502, 'refund_failed', `The payment provider refused the refund: ${err.message}`);
  }

  const now = nowIso();
  tx(() => {
    run(
      "UPDATE refunds SET status = 'processed', provider_refund_ref = ?, approved_by = ?, note = ?, processed_at = ?, updated_at = ? WHERE id = ?",
      result.refundRef || '',
      actorId,
      note || refund.note,
      now,
      now,
      refund.id,
    );
    const processedTotal = get("SELECT COALESCE(SUM(amount_cents), 0) AS t FROM refunds WHERE order_id = ? AND status = 'processed'", order.id).t;
    run('UPDATE payments SET status = ?, updated_at = ? WHERE id = ?', processedTotal >= payment.amount_cents ? 'refunded' : 'partially_refunded', now, payment.id);
    applyRefundToOrder(order.id, { actorType, actorId, note: `Refund ${refund.refund_number} processed` });
    if (refund.case_id) {
      addCaseEvent(refund.case_id, {
        type: 'refund_processed',
        note: `Refund ${refund.refund_number} processed for ${(refund.amount_cents / 100).toFixed(2)} ${order.currency}`,
        actorType,
        actorId,
      });
    }
  });
  sendRefundNotification(refund.id).catch(() => {});
  return get('SELECT * FROM refunds WHERE id = ?', refund.id);
}

export function rejectRefund(refundId, { actorId = null, note = '' } = {}) {
  const refund = get('SELECT * FROM refunds WHERE id = ?', refundId);
  if (!refund) throw notFound('Refund not found');
  if (!['requested', 'approved', 'failed'].includes(refund.status)) throw conflict(`Refund is already ${refund.status}.`);
  run("UPDATE refunds SET status = 'rejected', approved_by = ?, note = ?, updated_at = ? WHERE id = ?", actorId, String(note).slice(0, 500), nowIso(), refund.id);
  if (refund.case_id) addCaseEvent(refund.case_id, { type: 'refund_rejected', note: note || 'Refund request rejected', actorType: 'staff', actorId });
  return get('SELECT * FROM refunds WHERE id = ?', refund.id);
}

export function listRefunds({ status, limit = 50, offset = 0 } = {}) {
  const where = status ? 'WHERE r.status = ?' : '';
  const params = status ? [status] : [];
  const total = get(`SELECT COUNT(*) AS c FROM refunds r ${where}`, ...params).c;
  const items = all(
    `SELECT r.*, o.order_number, o.email AS customer_email, o.currency, o.total_cents AS order_total_cents
     FROM refunds r JOIN orders o ON o.id = r.order_id ${where} ORDER BY r.id DESC LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );
  return { items, total };
}
