import express from 'express';
import { z } from 'zod';
import { get, all, run, tx, parseJson } from '../db.js';
import { badRequest, notFound, conflict } from '../lib/http.js';
import { parse } from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { requirePermission, revokeAllSessions } from '../lib/auth.js';
import { nowIso, toInt, randomCode } from '../lib/util.js';
import {
  ORDER_STATUSES,
  ORDER_STATUS_LABELS,
  getOrderById,
  getOrderDetail,
  serializeOrder,
  transitionOrder,
  confirmOrder,
  cancelOrder,
  shipOrder,
  markDelivered,
  startProcessing,
  logOrderEvent,
  getOrderItems,
} from '../services/orders.js';
import { listOrders } from '../services/orders.js';
import { CASE_TYPES, CASE_STATUSES, CASE_STATUS_LABELS, listCases, getCaseDetail, createCase, transitionCase, addCaseEvent, receiveReturn } from '../services/cases.js';
import { createRefundRequest, approveRefund, rejectRefund, listRefunds, refundableCents } from '../services/refunds.js';
import { enqueueJob, runJob, serializeJob } from '../services/jobs.js';
import { sendCaseUpdate, sendTicketReply } from '../services/emails.js';

export const adminOrdersRouter = express.Router();

function requireOrder(req) {
  const order = getOrderById(req.params.id);
  if (!order) throw notFound('Order not found');
  return order;
}

/* ==================================================================== */
/* Orders                                                               */
/* ==================================================================== */

adminOrdersRouter.get('/orders', requirePermission('orders:read'), (req, res) => {
  const page = Math.max(1, toInt(req.query.page, 1));
  const limit = Math.min(100, Math.max(1, toInt(req.query.limit, 25)));
  const result = listOrders({
    status: String(req.query.status || '').trim(),
    payment_status: String(req.query.payment_status || '').trim(),
    risk_level: String(req.query.risk_level || '').trim(),
    q: String(req.query.q || '').trim(),
    limit,
    offset: (page - 1) * limit,
  });
  res.json({ ...result, page, statuses: ORDER_STATUSES.map((s) => ({ value: s, label: ORDER_STATUS_LABELS[s] })) });
});

adminOrdersRouter.get('/orders/:id', requirePermission('orders:read'), (req, res) => {
  const detail = getOrderDetail(req.params.id);
  if (!detail) throw notFound('Order not found');
  detail.refundable_cents = refundableCents(detail.order);
  detail.supplier = detail.order.supplier_id ? get('SELECT id, name, adapter, status FROM suppliers WHERE id = ?', detail.order.supplier_id) : null;
  res.json(detail);
});

adminOrdersRouter.post('/orders/:id/transition', requirePermission('orders:write'), async (req, res) => {
  const order = requireOrder(req);
  const data = parse(z.object({ status: z.enum(ORDER_STATUSES), note: z.string().trim().max(500).optional().default('') }), req.body);
  let updated;
  if (data.status === 'confirmed') {
    if (order.payment_status !== 'paid') {
      if (!['pending_payment', 'payment_review', 'on_hold'].includes(order.status)) {
        throw conflict(`Cannot confirm an order from status "${ORDER_STATUS_LABELS[order.status]}".`);
      }
      const now = nowIso();
      tx(() => {
        run(
          "INSERT INTO payments (order_id, provider, provider_ref, amount_cents, currency, status, idempotency_key, test_mode, raw, created_at, updated_at) VALUES (?, 'manual', ?, ?, ?, 'captured', ?, 0, ?, ?, ?)",
          order.id, `manual_${order.order_number}`, order.total_cents, order.currency, `manual:${order.order_number}`,
          JSON.stringify({ recorded_by: req.admin.id, note: data.note || 'Offline payment recorded by staff' }), now, now,
        );
      });
    }
    updated = await confirmOrder(order.id, { actorType: 'staff', actorId: req.admin.id, note: data.note || 'Payment recorded by staff (offline)' });
  } else if (data.status === 'cancelled') {
    updated = cancelOrder(order, { actorType: 'staff', actorId: req.admin.id, reason: data.note || 'Cancelled by staff' });
  } else if (data.status === 'shipped') {
    updated = await shipOrder(order.id, { carrier: order.carrier, trackingNumber: order.tracking_number, trackingUrl: order.tracking_url, actorType: 'staff', actorId: req.admin.id, note: data.note || 'Marked as shipped by staff' });
  } else if (data.status === 'delivered') {
    updated = markDelivered(order.id, { actorType: 'staff', actorId: req.admin.id, note: data.note || 'Marked as delivered by staff' });
  } else if (data.status === 'processing') {
    updated = startProcessing(order.id, { actorType: 'staff', actorId: req.admin.id, note: data.note || 'Processing started' });
  } else {
    updated = transitionOrder(order, data.status, { actorType: 'staff', actorId: req.admin.id, note: data.note || `Status changed to ${ORDER_STATUS_LABELS[data.status]}` });
  }
  audit(req, 'order.status_changed', 'order', order.order_number, `${order.status} → ${data.status}`, { note: data.note });
  res.json(getOrderDetail(updated.id));
});

adminOrdersRouter.post('/orders/:id/ship', requirePermission('orders:write'), async (req, res) => {
  const order = requireOrder(req);
  const data = parse(
    z.object({
      carrier: z.string().trim().max(80).optional().default(''),
      tracking_number: z.string().trim().max(120).optional().default(''),
      tracking_url: z.string().trim().max(500).refine((v) => v === '' || /^https?:\/\//.test(v), 'Tracking URL must start with http(s)://').optional().default(''),
      note: z.string().trim().max(300).optional().default(''),
    }),
    req.body,
  );
  const updated = await shipOrder(order.id, { carrier: data.carrier, trackingNumber: data.tracking_number, trackingUrl: data.tracking_url, actorType: 'staff', actorId: req.admin.id, note: data.note });
  audit(req, 'order.shipped', 'order', order.order_number, `Shipped${data.carrier ? ` via ${data.carrier}` : ''}${data.tracking_number ? ` (${data.tracking_number})` : ''}`);
  res.json(getOrderDetail(updated.id));
});

adminOrdersRouter.post('/orders/:id/deliver', requirePermission('orders:write'), (req, res) => {
  const order = requireOrder(req);
  const data = parse(z.object({ note: z.string().trim().max(300).optional().default('') }), req.body);
  const updated = markDelivered(order.id, { actorType: 'staff', actorId: req.admin.id, note: data.note || 'Delivered' });
  audit(req, 'order.delivered', 'order', order.order_number, 'Order marked as delivered');
  res.json(getOrderDetail(updated.id));
});

adminOrdersRouter.post('/orders/:id/cancel', requirePermission('orders:write'), (req, res) => {
  const order = requireOrder(req);
  const data = parse(z.object({ reason: z.string().trim().max(500).optional().default('') }), req.body);
  const updated = cancelOrder(order, { actorType: 'staff', actorId: req.admin.id, reason: data.reason || 'Cancelled by staff' });
  audit(req, 'order.cancelled', 'order', order.order_number, data.reason || 'Cancelled by staff');
  res.json(getOrderDetail(updated.id));
});

adminOrdersRouter.post('/orders/:id/hold', requirePermission('orders:write'), (req, res) => {
  const order = requireOrder(req);
  const data = parse(z.object({ note: z.string().trim().max(500).optional().default('') }), req.body);
  const updated = transitionOrder(order, 'on_hold', { actorType: 'staff', actorId: req.admin.id, note: data.note || 'Placed on hold by staff' });
  audit(req, 'order.held', 'order', order.order_number, data.note || 'Order placed on hold');
  res.json(getOrderDetail(updated.id));
});

adminOrdersRouter.post('/orders/:id/resubmit-supplier', requirePermission('orders:write'), async (req, res) => {
  const order = requireOrder(req);
  if (!order.supplier_id) throw conflict('This order has no supplier assigned. Fulfil it manually or assign a supplier first.');
  const job = enqueueJob('supplier_submit', { orderId: order.id }, { idempotencyKey: `supplier_submit:${order.id}:${Date.now()}`, maxAttempts: 3 });
  const result = await runJob(job.id);
  audit(req, 'order.supplier_submitted', 'order', order.order_number, result.ok ? 'Order re-submitted to supplier' : `Supplier submission failed: ${result.error}`);
  res.json({ job: serializeJob(get('SELECT * FROM jobs WHERE id = ?', job.id)), ok: !!result.ok, error: result.error || null, detail: getOrderDetail(order.id) });
});

adminOrdersRouter.post('/orders/:id/notes', requirePermission('orders:write'), (req, res) => {
  const order = requireOrder(req);
  const data = parse(z.object({ note: z.string().trim().min(1).max(1000) }), req.body);
  logOrderEvent(order.id, { type: 'note', message: data.note, actorType: 'staff', actorId: req.admin.id });
  res.json(getOrderDetail(order.id));
});

adminOrdersRouter.post('/orders/:id/cases', requirePermission('ops:write'), (req, res) => {
  const order = requireOrder(req);
  const data = parse(
    z.object({
      type: z.enum(Object.keys(CASE_TYPES)),
      subject: z.string().trim().min(3).max(200),
      description: z.string().trim().max(4000).optional().default(''),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).optional().default('normal'),
    }),
    req.body,
  );
  const c = createCase({
    type: data.type,
    orderId: order.id,
    customerEmail: order.email,
    userId: order.user_id,
    supplierId: order.supplier_id,
    subject: data.subject,
    description: data.description,
    priority: data.priority,
    amountCents: order.total_cents,
    actorType: 'staff',
    actorId: req.admin.id,
  });
  audit(req, 'case.created', 'case', c.case_number, `${CASE_TYPES[data.type].label} created for ${order.order_number}`);
  res.status(201).json({ case: c });
});

adminOrdersRouter.post('/orders/:id/refunds', requirePermission('orders:write'), (req, res) => {
  const order = requireOrder(req);
  const data = parse(z.object({ amount_cents: z.coerce.number().int().min(1), reason: z.string().trim().min(3).max(500) }), req.body);
  const refund = createRefundRequest({ orderId: order.id, amountCents: data.amount_cents, reason: data.reason, requestedBy: req.admin.id, actorType: 'staff' });
  audit(req, 'refund.requested', 'refund', refund.refund_number, `Refund requested for ${order.order_number} (${(refund.amount_cents / 100).toFixed(2)} ${order.currency})`);
  res.status(201).json({ refund });
});

/* ==================================================================== */
/* Operations cases (returns, RMA, disputes, fraud alerts, ...)         */
/* ==================================================================== */

adminOrdersRouter.get('/cases', requirePermission('ops:read'), (req, res) => {
  const page = Math.max(1, toInt(req.query.page, 1));
  const limit = Math.min(100, Math.max(1, toInt(req.query.limit, 25)));
  const result = listCases({
    type: String(req.query.type || '').trim(),
    group: String(req.query.group || '').trim(),
    status: String(req.query.status || '').trim(),
    priority: String(req.query.priority || '').trim(),
    q: String(req.query.q || '').trim(),
    limit,
    offset: (page - 1) * limit,
  });
  res.json({ ...result, page, types: Object.entries(CASE_TYPES).map(([value, v]) => ({ value, label: v.label, group: v.group })), statuses: CASE_STATUSES.map((s) => ({ value: s, label: CASE_STATUS_LABELS[s] })) });
});

adminOrdersRouter.get('/cases/:id', requirePermission('ops:read'), (req, res) => {
  const id = toInt(req.params.id);
  const detail = id ? getCaseDetail(id) : null;
  if (!detail) throw notFound('Case not found');
  res.json(detail);
});

adminOrdersRouter.post('/cases', requirePermission('ops:write'), (req, res) => {
  const data = parse(
    z.object({
      type: z.enum(Object.keys(CASE_TYPES)),
      order_id: z.coerce.number().int().positive().nullable().optional().default(null),
      customer_email: z
        .string()
        .trim()
        .max(254)
        .optional()
        .default('')
        .refine((v) => v === '' || /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(v), 'Enter a valid email address.'),
      supplier_id: z.coerce.number().int().positive().nullable().optional().default(null),
      subject: z.string().trim().min(3).max(200),
      description: z.string().trim().max(4000).optional().default(''),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).optional().default('normal'),
      amount_cents: z.coerce.number().int().min(0).optional().default(0),
    }),
    req.body,
  );
  let order = null;
  if (data.order_id) {
    order = get('SELECT * FROM orders WHERE id = ?', data.order_id);
    if (!order) throw badRequest('Order not found.');
  }
  const c = createCase({
    type: data.type,
    orderId: order?.id || null,
    customerEmail: order?.email || data.customer_email,
    userId: order?.user_id || null,
    supplierId: data.supplier_id || order?.supplier_id || null,
    subject: data.subject,
    description: data.description,
    priority: data.priority,
    amountCents: data.amount_cents,
    actorType: 'staff',
    actorId: req.admin.id,
  });
  audit(req, 'case.created', 'case', c.case_number, `${CASE_TYPES[data.type].label}: ${data.subject}`);
  res.status(201).json({ case: c });
});

const NOTIFY_STATUSES = ['awaiting_customer', 'awaiting_supplier', 'approved', 'rejected', 'resolved'];

adminOrdersRouter.patch('/cases/:id', requirePermission('ops:write'), async (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM cases WHERE id = ?', id) : null;
  if (!existing) throw notFound('Case not found');
  const data = parse(z.object({ status: z.enum(CASE_STATUSES).optional(), note: z.string().trim().max(1000).optional().default(''), resolution: z.string().trim().max(4000).optional().default(''), priority: z.enum(['low', 'normal', 'high', 'urgent']).optional() }), req.body);
  let updated = existing;
  if (data.status) {
    updated = transitionCase(existing, data.status, { actorType: 'staff', actorId: req.admin.id, note: data.note, resolution: data.resolution });
    if (NOTIFY_STATUSES.includes(data.status)) {
      const message = data.note || data.resolution || defaultCustomerMessage(updated);
      sendCaseUpdate(updated, message).catch(() => {});
    }
  } else {
    if (data.note) addCaseEvent(existing.id, { type: 'note', note: data.note, actorType: 'staff', actorId: req.admin.id });
    if (data.resolution) run('UPDATE cases SET resolution = ?, updated_at = ? WHERE id = ?', data.resolution, nowIso(), existing.id);
  }
  if (data.priority) run('UPDATE cases SET priority = ?, updated_at = ? WHERE id = ?', data.priority, nowIso(), existing.id);
  audit(req, 'case.updated', 'case', existing.case_number, data.status ? `Status ${existing.status} → ${data.status}` : 'Case updated');
  res.json(getCaseDetail(existing.id));
});

function defaultCustomerMessage(c) {
  switch (c.status) {
    case 'awaiting_customer':
      return `We need a little more information about case ${c.case_number}. Please reply to this email or contact support.`;
    case 'awaiting_supplier':
      return `We are checking with our supplier about case ${c.case_number}. We will update you as soon as we hear back.`;
    case 'approved':
      return c.rma_number
        ? `Good news — your request ${c.case_number} is approved. Your return authorisation number is ${c.rma_number}. We will send return instructions separately if needed.`
        : `Good news — your request ${c.case_number} is approved. We will process the next step shortly.`;
    case 'rejected':
      return `After review, we could not approve case ${c.case_number}. Contact support if you would like us to look at it again.`;
    case 'resolved':
      return `Case ${c.case_number} has been resolved. Thank you for your patience.`;
    default:
      return `There is an update on case ${c.case_number}.`;
  }
}

adminOrdersRouter.post('/cases/:id/events', requirePermission('ops:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM cases WHERE id = ?', id) : null;
  if (!existing) throw notFound('Case not found');
  const data = parse(z.object({ note: z.string().trim().min(1).max(2000), type: z.enum(['note', 'contact', 'supplier_contact', 'escalation']).optional().default('note') }), req.body);
  addCaseEvent(existing.id, { type: data.type, note: data.note, actorType: 'staff', actorId: req.admin.id });
  res.json(getCaseDetail(existing.id));
});

adminOrdersRouter.post('/cases/:id/receive', requirePermission('ops:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM cases WHERE id = ?', id) : null;
  if (!existing) throw notFound('Case not found');
  const data = parse(z.object({ restock: z.boolean().optional().default(true), note: z.string().trim().max(500).optional().default('') }), req.body);
  const updated = receiveReturn(existing, { restockItems: data.restock, actorType: 'staff', actorId: req.admin.id, note: data.note });
  audit(req, 'case.return_received', 'case', existing.case_number, data.restock ? 'Returned items received and restocked' : 'Returned items received (not restocked)');
  res.json(getCaseDetail(updated.id));
});

adminOrdersRouter.post('/cases/:id/refund', requirePermission('ops:write'), async (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM cases WHERE id = ?', id) : null;
  if (!existing) throw notFound('Case not found');
  if (!existing.order_id) throw conflict('This case is not linked to an order, so it cannot be refunded here.');
  const data = parse(z.object({ amount_cents: z.coerce.number().int().min(1), reason: z.string().trim().min(3).max(500), approve: z.boolean().optional().default(false) }), req.body);
  const refund = createRefundRequest({ orderId: existing.order_id, amountCents: data.amount_cents, reason: data.reason, caseId: existing.id, requestedBy: req.admin.id, actorType: 'staff' });
  audit(req, 'refund.requested', 'refund', refund.refund_number, `Refund requested from case ${existing.case_number}`);
  let finalRefund = refund;
  if (data.approve) {
    finalRefund = await approveRefund(refund.id, { actorId: req.admin.id, actorType: 'staff', note: `Approved from case ${existing.case_number}` });
    audit(req, 'refund.approved', 'refund', refund.refund_number, `Refund approved and processed from case ${existing.case_number}`);
  }
  res.status(201).json({ refund: finalRefund, case: getCaseDetail(existing.id) });
});

/* ==================================================================== */
/* Refunds                                                              */
/* ==================================================================== */

adminOrdersRouter.get('/refunds', requirePermission('orders:read'), (req, res) => {
  const page = Math.max(1, toInt(req.query.page, 1));
  const limit = Math.min(100, Math.max(1, toInt(req.query.limit, 25)));
  const result = listRefunds({ status: String(req.query.status || '').trim() || undefined, limit, offset: (page - 1) * limit });
  res.json({ ...result, page });
});

adminOrdersRouter.post('/refunds/:id/approve', requirePermission('orders:write'), async (req, res) => {
  const id = toInt(req.params.id);
  const data = parse(z.object({ note: z.string().trim().max(500).optional().default('') }), req.body);
  const refund = await approveRefund(id, { actorId: req.admin.id, actorType: 'staff', note: data.note });
  audit(req, 'refund.approved', 'refund', refund.refund_number, `Refund processed (${(refund.amount_cents / 100).toFixed(2)})`, { note: data.note });
  res.json({ refund, order: getOrderDetail(refund.order_id) });
});

adminOrdersRouter.post('/refunds/:id/reject', requirePermission('orders:write'), (req, res) => {
  const id = toInt(req.params.id);
  const data = parse(z.object({ note: z.string().trim().max(500).optional().default('') }), req.body);
  const refund = rejectRefund(id, { actorId: req.admin.id, note: data.note });
  audit(req, 'refund.rejected', 'refund', refund.refund_number, data.note || 'Refund request rejected');
  res.json({ refund });
});

/* ==================================================================== */
/* Customers                                                            */
/* ==================================================================== */

adminOrdersRouter.get('/customers', requirePermission('customers:read'), (req, res) => {
  const q = String(req.query.q || '').trim();
  const page = Math.max(1, toInt(req.query.page, 1));
  const limit = Math.min(100, Math.max(1, toInt(req.query.limit, 25)));
  const where = ["u.role = 'customer'"];
  const params = [];
  if (q) {
    where.push('(u.email LIKE ? OR u.name LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const total = get(`SELECT COUNT(*) AS c FROM users u ${whereSql}`, ...params).c;
  const items = all(
    `SELECT u.id, u.email, u.name, u.phone, u.status, u.marketing_consent, u.created_at, u.last_login_at,
            (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS order_count,
            (SELECT COALESCE(SUM(o.total_cents - o.refunded_cents), 0) FROM orders o WHERE o.user_id = u.id AND o.payment_status IN ('paid','partially_refunded','refunded')) AS spend_cents
     FROM users u ${whereSql} ORDER BY u.id DESC LIMIT ? OFFSET ?`,
    ...params, limit, (page - 1) * limit,
  );
  res.json({ items, total, page, limit });
});

adminOrdersRouter.get('/customers/:id', requirePermission('customers:read'), (req, res) => {
  const id = toInt(req.params.id);
  const user = id ? get("SELECT id, email, name, phone, status, marketing_consent, created_at, updated_at, last_login_at FROM users WHERE id = ? AND role = 'customer'", id) : null;
  if (!user) throw notFound('Customer not found');
  const orders = all('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 50', id).map((o) => serializeOrder(o));
  const summary = get("SELECT COUNT(*) AS orders, COALESCE(SUM(total_cents - refunded_cents), 0) AS spend_cents FROM orders WHERE user_id = ? AND payment_status IN ('paid','partially_refunded','refunded')", id);
  const tickets = all('SELECT id, ticket_number, subject, status, priority, created_at FROM support_tickets WHERE user_id = ? ORDER BY id DESC LIMIT 20', id);
  const cases = all('SELECT id, case_number, type, status, subject, priority, created_at FROM cases WHERE user_id = ? ORDER BY id DESC LIMIT 20', id);
  const consents = all('SELECT type, granted, version, created_at FROM consent_logs WHERE user_id = ? ORDER BY id DESC LIMIT 30', id);
  const addresses = all('SELECT * FROM addresses WHERE user_id = ? ORDER BY id DESC', id);
  const dataRequests = all('SELECT id, type, status, created_at, completed_at FROM data_requests WHERE user_id = ? ORDER BY id DESC LIMIT 20', id);
  res.json({ customer: user, orders, summary, tickets, cases, consents, addresses, data_requests: dataRequests });
});

adminOrdersRouter.patch('/customers/:id', requirePermission('customers:write'), (req, res) => {
  const id = toInt(req.params.id);
  const user = id ? get("SELECT * FROM users WHERE id = ? AND role = 'customer'", id) : null;
  if (!user) throw notFound('Customer not found');
  const data = parse(z.object({ status: z.enum(['active', 'disabled']) }), req.body);
  run('UPDATE users SET status = ?, updated_at = ? WHERE id = ?', data.status, nowIso(), id);
  if (data.status === 'disabled') revokeAllSessions(id);
  audit(req, 'customer.status_changed', 'user', String(id), `Customer account ${data.status === 'disabled' ? 'disabled' : 're-enabled'}`, { email: user.email });
  res.json({ customer: get('SELECT id, email, name, status, updated_at FROM users WHERE id = ?', id) });
});

/* ==================================================================== */
/* Support tickets                                                      */
/* ==================================================================== */

adminOrdersRouter.get('/tickets', requirePermission('ops:read'), (req, res) => {
  const q = String(req.query.q || '').trim();
  const status = String(req.query.status || '').trim();
  const page = Math.max(1, toInt(req.query.page, 1));
  const limit = Math.min(100, Math.max(1, toInt(req.query.limit, 25)));
  const where = ['1 = 1'];
  const params = [];
  if (q) {
    where.push('(t.ticket_number LIKE ? OR t.subject LIKE ? OR t.email LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (status) {
    where.push('t.status = ?');
    params.push(status);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const total = get(`SELECT COUNT(*) AS c FROM support_tickets t ${whereSql}`, ...params).c;
  const items = all(
    `SELECT t.*, (SELECT COUNT(*) FROM ticket_messages m WHERE m.ticket_id = t.id) AS message_count, o.order_number
     FROM support_tickets t LEFT JOIN orders o ON o.id = t.order_id ${whereSql}
     ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, t.updated_at DESC LIMIT ? OFFSET ?`,
    ...params, limit, (page - 1) * limit,
  );
  res.json({ items, total, page, limit });
});

adminOrdersRouter.get('/tickets/:id', requirePermission('ops:read'), (req, res) => {
  const id = toInt(req.params.id);
  const ticket = id ? get('SELECT * FROM support_tickets WHERE id = ?', id) : null;
  if (!ticket) throw notFound('Ticket not found');
  const messages = all('SELECT * FROM ticket_messages WHERE ticket_id = ? ORDER BY id ASC', id);
  const order = ticket.order_id ? get('SELECT id, order_number, status, payment_status, total_cents, currency, email, created_at FROM orders WHERE id = ?', ticket.order_id) : null;
  const customer = get('SELECT id, email, name, created_at FROM users WHERE id = ? OR LOWER(email) = LOWER(?)', ticket.user_id || 0, ticket.email);
  res.json({ ticket, messages, order, customer: customer || null });
});

adminOrdersRouter.post('/tickets/:id/replies', requirePermission('ops:write'), async (req, res) => {
  const id = toInt(req.params.id);
  const ticket = id ? get('SELECT * FROM support_tickets WHERE id = ?', id) : null;
  if (!ticket) throw notFound('Ticket not found');
  const data = parse(
    z.object({
      body: z.string().trim().min(1).max(6000),
      is_internal: z.boolean().optional().default(false),
      status: z.enum(['open', 'pending', 'resolved', 'closed']).optional(),
    }),
    req.body,
  );
  const now = nowIso();
  run('INSERT INTO ticket_messages (ticket_id, author_type, author_id, author_name, body, is_internal, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, 'staff', req.admin.id, req.admin.name || 'Support', data.body, data.is_internal ? 1 : 0, now);
  const nextStatus = data.status || (data.is_internal ? ticket.status : ticket.status === 'open' ? 'pending' : ticket.status);
  run('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?', nextStatus, now, id);
  if (!data.is_internal) sendTicketReply(ticket, data.body, true).catch(() => {});
  audit(req, 'ticket.reply', 'ticket', ticket.ticket_number, data.is_internal ? 'Internal note added' : 'Customer reply sent');
  res.status(201).json({ ticket: get('SELECT * FROM support_tickets WHERE id = ?', id), messages: all('SELECT * FROM ticket_messages WHERE ticket_id = ? ORDER BY id ASC', id) });
});

adminOrdersRouter.patch('/tickets/:id', requirePermission('ops:write'), (req, res) => {
  const id = toInt(req.params.id);
  const ticket = id ? get('SELECT * FROM support_tickets WHERE id = ?', id) : null;
  if (!ticket) throw notFound('Ticket not found');
  const data = parse(z.object({ status: z.enum(['open', 'pending', 'resolved', 'closed']).optional(), priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(), assigned_to: z.coerce.number().int().positive().nullable().optional() }), req.body);
  run(
    'UPDATE support_tickets SET status = ?, priority = ?, assigned_to = ?, updated_at = ? WHERE id = ?',
    data.status || ticket.status, data.priority || ticket.priority, data.assigned_to === undefined ? ticket.assigned_to : data.assigned_to, nowIso(), id,
  );
  audit(req, 'ticket.updated', 'ticket', ticket.ticket_number, `Ticket updated${data.status ? ` → ${data.status}` : ''}`);
  res.json({ ticket: get('SELECT * FROM support_tickets WHERE id = ?', id) });
});
