import { get, all, run, tx, parseJson } from '../db.js';
import { notFound, conflict, badRequest } from '../lib/http.js';
import { nowIso, orderNumber } from '../lib/util.js';
import { getGroup } from '../lib/settings.js';
import { reserveStock, releaseReserved, commitReserved } from './inventory.js';
import { createCase } from './cases.js';
import { redeemPromotion } from './pricing.js';
import { sendOrderConfirmation, sendShipmentNotification } from './emails.js';
import { enqueueJob } from './jobs.js';
import { logError } from '../lib/logger.js';

export const ORDER_STATUSES = [
  'pending_payment',
  'payment_review',
  'on_hold',
  'confirmed',
  'processing',
  'submitted_to_supplier',
  'supplier_accepted',
  'fulfilled',
  'shipped',
  'in_transit',
  'delivered',
  'completed',
  'returned',
  'cancelled',
  'refunded',
  'failed',
];

export const ORDER_STATUS_LABELS = {
  pending_payment: 'Pending payment',
  payment_review: 'Payment review',
  on_hold: 'On hold',
  confirmed: 'Confirmed',
  processing: 'Processing',
  submitted_to_supplier: 'Submitted to supplier',
  supplier_accepted: 'Supplier accepted',
  fulfilled: 'Fulfilled',
  shipped: 'Shipped',
  in_transit: 'In transit',
  delivered: 'Delivered',
  completed: 'Completed',
  returned: 'Returned',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
  failed: 'Failed',
};

/** Documented order state machine. Any transition not listed here is rejected. */
export const ORDER_TRANSITIONS = {
  pending_payment: ['payment_review', 'on_hold', 'confirmed', 'cancelled', 'failed'],
  payment_review: ['confirmed', 'on_hold', 'cancelled', 'failed', 'refunded'],
  on_hold: ['confirmed', 'payment_review', 'processing', 'cancelled', 'failed', 'refunded'],
  confirmed: ['processing', 'submitted_to_supplier', 'fulfilled', 'on_hold', 'cancelled', 'refunded'],
  processing: ['submitted_to_supplier', 'fulfilled', 'on_hold', 'cancelled', 'refunded'],
  submitted_to_supplier: ['supplier_accepted', 'processing', 'on_hold', 'failed', 'refunded'],
  supplier_accepted: ['fulfilled', 'on_hold', 'failed', 'refunded'],
  fulfilled: ['shipped', 'on_hold', 'refunded'],
  shipped: ['in_transit', 'delivered', 'failed', 'refunded'],
  in_transit: ['delivered', 'failed', 'refunded'],
  failed: ['processing', 'on_hold', 'cancelled', 'refunded'],
  delivered: ['completed', 'returned', 'refunded'],
  completed: ['returned', 'refunded'],
  returned: ['completed', 'refunded'],
  cancelled: ['refunded'],
  refunded: [],
};

const FULFILLMENT_BY_STATUS = {
  submitted_to_supplier: 'submitted',
  supplier_accepted: 'accepted',
  fulfilled: 'fulfilled',
  shipped: 'shipped',
  in_transit: 'shipped',
  delivered: 'delivered',
  completed: 'delivered',
  returned: 'returned',
};

export function canTransition(from, to) {
  return (ORDER_TRANSITIONS[from] || []).includes(to);
}

export function serializeOrder(row, { items = null } = {}) {
  if (!row) return null;
  const out = {
    ...row,
    shipping_address: parseJson(row.shipping_address, {}),
    billing_address: parseJson(row.billing_address, {}),
    metadata: parseJson(row.metadata, {}),
    status_label: ORDER_STATUS_LABELS[row.status] || row.status,
    next_statuses: ORDER_TRANSITIONS[row.status] || [],
  };
  if (items) out.items = items;
  return out;
}

export function getOrderById(idOrNumber) {
  const key = String(idOrNumber);
  if (/^\d+$/.test(key)) return get('SELECT * FROM orders WHERE id = ?', Number(key));
  return get('SELECT * FROM orders WHERE order_number = ?', key.toUpperCase());
}

export function getOrderItems(orderId) {
  return all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', orderId);
}

export function logOrderEvent(orderId, { type, from = '', to = '', message = '', actorType = 'system', actorId = null, data = {} }) {
  run(
    `INSERT INTO order_events (order_id, type, from_status, to_status, message, actor_type, actor_id, data, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    orderId,
    type,
    from || '',
    to || '',
    message || '',
    actorType,
    actorId,
    JSON.stringify(data || {}),
    nowIso(),
  );
}

/** Pure status change: validates the state machine, updates timestamps and logs an event. */
export function transitionOrder(order, to, { actorType = 'system', actorId = null, note = '', type = 'status_changed', data = {} } = {}) {
  if (!ORDER_STATUSES.includes(to)) throw badRequest(`Unknown order status: ${to}`);
  if (order.status === to) return order;
  if (!canTransition(order.status, to)) {
    throw conflict(`Cannot move order from ${ORDER_STATUS_LABELS[order.status] || order.status} to ${ORDER_STATUS_LABELS[to] || to}.`, {
      code: 'invalid_transition',
      from: order.status,
      to,
    });
  }
  const now = nowIso();
  const sets = ['status = ?', 'updated_at = ?'];
  const params = [to, now];
  if (to === 'confirmed' && !order.confirmed_at) {
    sets.push('confirmed_at = ?');
    params.push(now);
  }
  if (to === 'shipped') {
    sets.push('shipped_at = ?');
    params.push(now);
  }
  if (to === 'delivered' || to === 'completed') {
    if (!order.delivered_at) {
      sets.push('delivered_at = ?');
      params.push(now);
    }
  }
  if (to === 'cancelled') {
    sets.push('cancelled_at = ?');
    params.push(now);
  }
  if (FULFILLMENT_BY_STATUS[to]) {
    sets.push('fulfillment_status = ?');
    params.push(FULFILLMENT_BY_STATUS[to]);
  } else if (to === 'cancelled' || to === 'refunded') {
    // keep the last physical fulfilment state
  } else if (to === 'confirmed' || to === 'processing' || to === 'on_hold') {
    if (['cancelled', 'refunded'].includes(order.fulfillment_status)) {
      sets.push("fulfillment_status = 'unfulfilled'");
    }
  }
  run(`UPDATE orders SET ${sets.join(', ')} WHERE id = ?`, ...params, order.id);
  logOrderEvent(order.id, { type, from: order.status, to, message: note, actorType, actorId, data });
  return get('SELECT * FROM orders WHERE id = ?', order.id);
}

/** Create the order record from a validated cart. Runs inside the caller's transaction. */
export function insertOrder({ cartId, userId = null, email, shippingAddress, billingAddress, totals, items, customerNote = '', risk = null, ip = '', userAgent = '' }) {
  const now = nowIso();
  let number = orderNumber();
  while (get('SELECT id FROM orders WHERE order_number = ?', number)) number = orderNumber();
  // Primary supplier = the supplier that covers most items.
  const supplierCounts = new Map();
  for (const item of items) {
    if (item.product.supplier_id) supplierCounts.set(item.product.supplier_id, (supplierCounts.get(item.product.supplier_id) || 0) + 1);
  }
  let supplierId = null;
  let best = 0;
  for (const [sid, count] of supplierCounts) {
    if (count > best) {
      supplierId = sid;
      best = count;
    }
  }
  const res = run(
    `INSERT INTO orders (order_number, user_id, email, status, payment_status, fulfillment_status, currency, subtotal_cents, discount_cents,
                         shipping_cents, tax_cents, total_cents, shipping_address, billing_address, shipping_method, shipping_method_id,
                         tax_rate, promo_code, customer_note, risk_score, risk_level, supplier_id, ip, user_agent, metadata, created_at, updated_at)
     VALUES (?, ?, ?, 'pending_payment', 'pending', 'unfulfilled', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    number,
    userId,
    email,
    totals.currency,
    totals.subtotal_cents,
    totals.discount_cents,
    totals.shipping_cents,
    totals.tax_cents,
    totals.total_cents,
    JSON.stringify(shippingAddress),
    JSON.stringify(billingAddress || shippingAddress),
    totals.shipping?.method_name || '',
    totals.shipping?.method_id || null,
    totals.tax_rate || 0,
    totals.promo?.code || '',
    String(customerNote || '').slice(0, 1000),
    risk?.score ?? 0,
    risk?.level || 'low',
    supplierId,
    String(ip || '').slice(0, 100),
    String(userAgent || '').slice(0, 300),
    JSON.stringify({ cart_id: cartId }),
    now,
    now,
  );
  const orderId = Number(res.lastInsertRowid);
  for (const item of items) {
    const p = item.product;
    run(
      `INSERT INTO order_items (order_id, product_id, name, sku, image_url, unit_price_cents, cost_cents, quantity, total_cents, supplier_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      orderId,
      p.id,
      p.name,
      p.sku,
      p.image_url,
      item.unitPriceCents,
      p.cost_cents,
      item.quantity,
      item.unitPriceCents * item.quantity,
      p.supplier_id || null,
    );
  }
  const order = get('SELECT * FROM orders WHERE id = ?', orderId);
  logOrderEvent(orderId, { type: 'order.created', to: 'pending_payment', message: `Order ${number} created`, actorType: userId ? 'customer' : 'system' });
  return order;
}

/**
 * Confirm a paid order: reserve inventory, mark paid, notify the supplier, email the customer.
 * Safe to call more than once (idempotent).
 */
export async function confirmOrder(orderId, { actorType = 'webhook', actorId = null, note = '' } = {}) {
  let order = get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) throw notFound('Order not found');
  const alreadyConfirmed = ['confirmed', 'processing', 'submitted_to_supplier', 'supplier_accepted', 'fulfilled', 'shipped', 'in_transit', 'delivered', 'completed'].includes(order.status);
  if (alreadyConfirmed) return order;

  const items = getOrderItems(order.id);
  try {
    tx(() => {
      const fresh = get('SELECT * FROM orders WHERE id = ?', order.id);
      if (!canTransition(fresh.status, 'confirmed')) {
        throw conflict(`Cannot confirm order from status ${fresh.status}.`, { code: 'invalid_transition' });
      }
      reserveStock(items, { type: 'order', id: fresh.order_number });
      run("UPDATE orders SET payment_status = 'paid', updated_at = ? WHERE id = ?", nowIso(), fresh.id);
      order = transitionOrder(fresh, 'confirmed', { actorType, actorId, note: note || 'Payment verified and order confirmed', type: 'payment.captured' });
      if (fresh.promo_code) redeemPromotion(fresh.promo_code, { ...fresh, discount_cents: fresh.discount_cents }, items);
      const meta = parseJson(fresh.metadata, {});
      if (meta.cart_id) run("UPDATE carts SET status = 'converted', updated_at = ? WHERE id = ? AND status = 'open'", nowIso(), meta.cart_id);
    });
  } catch (err) {
    if (err?.details?.code === 'insufficient_stock') {
      // Paid but cannot reserve: hold the order and open an exception case for staff.
      const fresh = get('SELECT * FROM orders WHERE id = ?', order.id);
      run("UPDATE orders SET payment_status = 'paid', updated_at = ? WHERE id = ?", nowIso(), fresh.id);
      order = transitionOrder(fresh, 'on_hold', {
        actorType: 'system',
        note: `Paid but stock could not be reserved: ${err.message}`,
        type: 'payment.captured.oversell',
      });
      createCase({
        type: 'order_exception',
        orderId: order.id,
        customerEmail: order.email,
        userId: order.user_id,
        subject: `Paid order ${order.order_number} needs stock or a refund`,
        description: err.message,
        priority: 'high',
        amountCents: order.total_cents,
        metadata: { reason: 'insufficient_stock' },
      });
      logError('warn', 'order_confirmed_without_stock', err, { order: order.order_number });
      return order;
    }
    throw err;
  }

  // Post-confirm side effects (never block the confirmation on email/job failures).
  sendOrderConfirmation(order.id).catch(() => {});
  maybeSubmitToSupplier(order);
  return order;
}

function maybeSubmitToSupplier(order) {
  try {
    const automation = getGroup('automation');
    if (!order.supplier_id) return;
    const supplier = get('SELECT * FROM suppliers WHERE id = ?', order.supplier_id);
    if (!supplier) return;
    if (supplier.status !== 'active') {
      const existing = get("SELECT id FROM cases WHERE order_id = ? AND type = 'order_exception' AND status NOT IN ('resolved','closed','rejected')", order.id);
      if (!existing) {
        createCase({
          type: 'order_exception',
          orderId: order.id,
          customerEmail: order.email,
          userId: order.user_id,
          supplierId: supplier.id,
          subject: `Supplier ${supplier.name} is not active — fulfil order ${order.order_number} manually`,
          description: `The supplier is marked "${supplier.status}". Order needs manual fulfilment or supplier activation.`,
          priority: 'normal',
          amountCents: order.total_cents,
          metadata: { reason: 'supplier_not_active' },
        });
      }
      return;
    }
    if (automation.auto_submit_suppliers) {
      enqueueJob('supplier_submit', { orderId: order.id }, { idempotencyKey: `supplier_submit:${order.id}` });
    }
  } catch (err) {
    logError('error', 'supplier_submit_schedule_failed', err, { order: order.order_number });
  }
}

/** Mark order as failed after a failed payment attempt. */
export function failOrderPayment(orderId, { note = 'Payment failed' } = {}) {
  const order = get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) return null;
  run("UPDATE orders SET payment_status = 'failed', updated_at = ? WHERE id = ?", nowIso(), order.id);
  if (canTransition(order.status, 'failed')) {
    return transitionOrder(order, 'failed', { actorType: 'webhook', note, type: 'payment.failed' });
  }
  logOrderEvent(order.id, { type: 'payment.failed', message: note, actorType: 'webhook' });
  return get('SELECT * FROM orders WHERE id = ?', order.id);
}

/** Advance an order to processing (staff picked / preparing). */
export function startProcessing(orderId, opts = {}) {
  const order = get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) throw notFound('Order not found');
  if (order.status === 'processing') return order;
  if (order.status === 'on_hold' || order.status === 'failed') {
    const revived = transitionOrder(order, 'processing', { actorType: opts.actorType || 'staff', actorId: opts.actorId, note: opts.note || 'Order released for processing', type: 'status_changed' });
    return revived;
  }
  return transitionOrder(order, 'processing', { actorType: opts.actorType || 'staff', actorId: opts.actorId, note: opts.note || 'Processing started' });
}

/** Ship an order: commits reserved stock and records tracking. */
export async function shipOrder(orderId, { carrier = '', trackingNumber = '', trackingUrl = '', actorType = 'staff', actorId = null, note = '' } = {}) {
  let order = get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) throw notFound('Order not found');
  if (order.status === 'shipped' || order.status === 'in_transit' || order.status === 'delivered' || order.status === 'completed') {
    // Already shipped: allow tracking update only.
    run('UPDATE orders SET carrier = ?, tracking_number = ?, tracking_url = ?, updated_at = ? WHERE id = ?', carrier || order.carrier, trackingNumber || order.tracking_number, trackingUrl || order.tracking_url, nowIso(), order.id);
    return get('SELECT * FROM orders WHERE id = ?', order.id);
  }
  if (!['confirmed', 'processing', 'fulfilled', 'supplier_accepted', 'submitted_to_supplier', 'on_hold'].includes(order.status)) {
    throw conflict(`Order ${order.order_number} cannot be shipped from status "${ORDER_STATUS_LABELS[order.status]}".`, { code: 'invalid_transition' });
  }
  if (order.status === 'on_hold') throw conflict('Release the order from hold before shipping.');
  const items = getOrderItems(order.id);
  tx(() => {
    if (order.status === 'submitted_to_supplier') order = transitionOrder(order, 'supplier_accepted', { actorType, actorId, note: 'Supplier accepted order (recorded at shipment)' });
    if (order.status === 'confirmed') order = transitionOrder(order, 'processing', { actorType, actorId, note: 'Preparing shipment' });
    if (order.status === 'processing' || order.status === 'supplier_accepted') order = transitionOrder(order, 'fulfilled', { actorType, actorId, note: 'Order packed and ready to ship' });
    commitReserved(items, { type: 'order', id: order.order_number });
    run('UPDATE orders SET carrier = ?, tracking_number = ?, tracking_url = ?, updated_at = ? WHERE id = ?', carrier, trackingNumber, trackingUrl, nowIso(), order.id);
    order = transitionOrder(order, 'shipped', { actorType, actorId, note: note || `Shipped${carrier ? ` with ${carrier}` : ''}${trackingNumber ? `, tracking ${trackingNumber}` : ''}` });
  });
  sendShipmentNotification(order.id).catch(() => {});
  return order;
}

export function markInTransit(orderId, opts = {}) {
  const order = get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) throw notFound('Order not found');
  return transitionOrder(order, 'in_transit', { actorType: opts.actorType || 'staff', actorId: opts.actorId, note: opts.note || 'Parcel is in transit' });
}

export function markDelivered(orderId, opts = {}) {
  const order = get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) throw notFound('Order not found');
  if (order.status === 'delivered' || order.status === 'completed') return order;
  return transitionOrder(order, 'delivered', { actorType: opts.actorType || 'staff', actorId: opts.actorId, note: opts.note || 'Parcel delivered' });
}

/**
 * Cancel an order. Unpaid orders are cancelled immediately. Paid orders release
 * reserved stock and open a refund request case for staff approval.
 */
export function cancelOrder(orderId, { actorType = 'staff', actorId = null, reason = '' } = {}) {
  const order = typeof orderId === 'object' ? orderId : get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) throw notFound('Order not found');
  if (!['pending_payment', 'payment_review', 'on_hold', 'confirmed', 'processing'].includes(order.status)) {
    throw conflict(`Order ${order.order_number} can no longer be cancelled from status "${ORDER_STATUS_LABELS[order.status]}".`, { code: 'invalid_transition' });
  }
  const items = getOrderItems(order.id);
  const wasPaid = ['paid', 'partially_refunded'].includes(order.payment_status);
  let updated;
  tx(() => {
    releaseReserved(items, { type: 'order', id: order.order_number });
    if (!wasPaid) {
      run("UPDATE orders SET payment_status = 'cancelled', updated_at = ? WHERE id = ?", nowIso(), order.id);
      run("UPDATE payments SET status = 'cancelled', updated_at = ? WHERE order_id = ? AND status IN ('pending','requires_action')", nowIso(), order.id);
    }
    updated = transitionOrder(order, 'cancelled', { actorType, actorId, note: reason || 'Order cancelled', type: 'order.cancelled' });
    if (wasPaid) {
      const remaining = updated.total_cents - updated.refunded_cents;
      if (remaining > 0) {
        createCase({
          type: 'refund_request',
          orderId: updated.id,
          customerEmail: updated.email,
          userId: updated.user_id,
          subject: `Refund due for cancelled order ${updated.order_number}`,
          description: reason || 'Paid order was cancelled. Approve the refund to return the money to the customer.',
          priority: 'high',
          amountCents: remaining,
          metadata: { source: 'cancel_order' },
          actorType,
          actorId,
        });
      }
    }
  });
  return updated;
}

/** Update refunded totals after a refund is processed. */
export function applyRefundToOrder(orderId, { actorType = 'system', actorId = null, note = '' } = {}) {
  const order = get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) throw notFound('Order not found');
  const processed = get("SELECT COALESCE(SUM(amount_cents), 0) AS total FROM refunds WHERE order_id = ? AND status = 'processed'", order.id).total;
  const full = processed >= order.total_cents && order.total_cents > 0;
  tx(() => {
    run('UPDATE orders SET refunded_cents = ?, payment_status = ?, updated_at = ? WHERE id = ?', processed, full ? 'refunded' : 'partially_refunded', nowIso(), order.id);
    const fresh = get('SELECT * FROM orders WHERE id = ?', order.id);
    if (full && fresh.status !== 'refunded' && canTransition(fresh.status, 'refunded')) {
      transitionOrder(fresh, 'refunded', { actorType, actorId, note: note || 'Full refund processed', type: 'refund.processed' });
    } else {
      logOrderEvent(order.id, { type: 'refund.processed', message: note || 'Partial refund processed', actorType, actorId, data: { refunded_cents: processed } });
    }
  });
  return get('SELECT * FROM orders WHERE id = ?', order.id);
}

/** Record a supplier submission result on the order. */
export function applySupplierAccepted(orderId, { reference = '', message = '' } = {}) {
  let order = get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) throw notFound('Order not found');
  tx(() => {
    if (['confirmed', 'processing', 'on_hold'].includes(order.status)) {
      if (order.status === 'on_hold') order = transitionOrder(order, 'processing', { actorType: 'system', note: 'Retrying supplier submission' });
      if (order.status === 'confirmed') order = transitionOrder(order, 'submitted_to_supplier', { actorType: 'system', note: 'Order submitted to supplier', type: 'supplier.submitted' });
    }
    if (order.status === 'submitted_to_supplier') {
      run('UPDATE orders SET supplier_order_ref = ?, updated_at = ? WHERE id = ?', reference, nowIso(), order.id);
      order = transitionOrder(order, 'supplier_accepted', { actorType: 'supplier', note: message || `Supplier accepted order${reference ? ` (ref ${reference})` : ''}`, type: 'supplier.accepted', data: { reference } });
    }
  });
  return get('SELECT * FROM orders WHERE id = ?', order.id);
}

export function applySupplierManual(orderId, { message = '' } = {}) {
  let order = get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) throw notFound('Order not found');
  if (order.status === 'confirmed') {
    order = transitionOrder(order, 'processing', { actorType: 'system', note: message || 'Manual fulfilment required', type: 'supplier.manual' });
  }
  return order;
}

export function orderStats() {
  const rows = all('SELECT status, COUNT(*) AS count FROM orders GROUP BY status');
  return Object.fromEntries(rows.map((r) => [r.status, r.count]));
}

export function listOrders({ status, payment_status, q, risk_level, limit = 25, offset = 0 } = {}) {
  const where = [];
  const params = [];
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  if (payment_status) {
    where.push('payment_status = ?');
    params.push(payment_status);
  }
  if (risk_level) {
    where.push('risk_level = ?');
    params.push(risk_level);
  }
  if (q) {
    where.push('(order_number LIKE ? OR email LIKE ? OR tracking_number LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = get(`SELECT COUNT(*) AS c FROM orders ${whereSql}`, ...params).c;
  const rows = all(`SELECT * FROM orders ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  return { items: rows.map((r) => serializeOrder(r)), total, limit, offset };
}

export function getOrderDetail(idOrNumber) {
  const order = getOrderById(idOrNumber);
  if (!order) return null;
  const items = getOrderItems(order.id);
  const events = all('SELECT * FROM order_events WHERE order_id = ? ORDER BY id ASC', order.id).map((e) => ({ ...e, data: parseJson(e.data, {}) }));
  const payments = all('SELECT * FROM payments WHERE order_id = ? ORDER BY id DESC', order.id).map((p) => ({ ...p, raw: undefined }));
  const refunds = all('SELECT * FROM refunds WHERE order_id = ? ORDER BY id DESC', order.id);
  const cases = all('SELECT id, case_number, type, status, subject, priority, rma_number, created_at FROM cases WHERE order_id = ? ORDER BY id DESC', order.id);
  return { order: serializeOrder(order, { items }), events, payments, refunds, cases };
}
