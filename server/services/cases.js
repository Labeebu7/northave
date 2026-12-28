import { get, all, run, parseJson } from '../db.js';
import { badRequest, notFound, conflict } from '../lib/http.js';
import { nowIso, caseNumber, randomCode } from '../lib/util.js';
import { restock } from './inventory.js';

export const CASE_TYPES = {
  return: { label: 'Return request', group: 'returns' },
  rma: { label: 'Return authorization (RMA)', group: 'returns' },
  damaged_claim: { label: 'Damaged product claim', group: 'returns' },
  incorrect_claim: { label: 'Incorrect product claim', group: 'returns' },
  cancellation: { label: 'Cancellation', group: 'orders' },
  failed_delivery: { label: 'Failed delivery', group: 'orders' },
  order_exception: { label: 'Order exception', group: 'orders' },
  refund_request: { label: 'Refund request', group: 'returns' },
  dispute: { label: 'Customer dispute', group: 'risk' },
  chargeback: { label: 'Chargeback', group: 'risk' },
  fraud_alert: { label: 'Fraud alert', group: 'risk' },
  duplicate_order: { label: 'Duplicate order alert', group: 'risk' },
  complaint: { label: 'Customer complaint', group: 'service' },
  escalation: { label: 'Escalated case', group: 'service' },
  supplier_dispute: { label: 'Supplier dispute', group: 'suppliers' },
};

export const CASE_STATUSES = ['open', 'in_review', 'awaiting_customer', 'awaiting_supplier', 'escalated', 'approved', 'rejected', 'resolved', 'closed'];
export const CASE_STATUS_LABELS = {
  open: 'Open',
  in_review: 'In review',
  awaiting_customer: 'Awaiting customer',
  awaiting_supplier: 'Awaiting supplier',
  escalated: 'Escalated',
  approved: 'Approved',
  rejected: 'Rejected',
  resolved: 'Resolved',
  closed: 'Closed',
};
export const RETURN_CASE_TYPES = ['return', 'rma', 'damaged_claim', 'incorrect_claim'];

const TERMINAL = ['closed', 'rejected'];

export function isValidCaseType(type) {
  return Object.prototype.hasOwnProperty.call(CASE_TYPES, type);
}

export function serializeCase(row) {
  if (!row) return null;
  return {
    ...row,
    type_label: CASE_TYPES[row.type]?.label || row.type,
    type_group: CASE_TYPES[row.type]?.group || 'other',
    status_label: CASE_STATUS_LABELS[row.status] || row.status,
    metadata: parseJson(row.metadata, {}),
  };
}

export function addCaseEvent(caseId, { type = 'note', note = '', actorType = 'system', actorId = null, data = {} }) {
  run(
    'INSERT INTO case_events (case_id, type, note, actor_type, actor_id, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    caseId,
    type,
    note || '',
    actorType,
    actorId,
    JSON.stringify(data || {}),
    nowIso(),
  );
}

/**
 * Create an operations case (return, dispute, fraud alert, ...).
 * items: [{ order_item_id, quantity, reason }] for return-type cases.
 */
export function createCase({
  type,
  orderId = null,
  customerEmail = '',
  userId = null,
  supplierId = null,
  subject,
  description = '',
  priority = 'normal',
  amountCents = 0,
  items = [],
  metadata = {},
  actorType = 'system',
  actorId = null,
}) {
  if (!isValidCaseType(type)) throw badRequest('Unknown case type.');
  if (!subject || !String(subject).trim()) throw badRequest('A subject is required.');
  const now = nowIso();
  let number = caseNumber('CS');
  while (get('SELECT id FROM cases WHERE case_number = ?', number)) number = caseNumber('CS');
  const res = run(
    `INSERT INTO cases (case_number, type, status, priority, order_id, customer_email, user_id, supplier_id, subject, description,
                        amount_cents, metadata, created_at, updated_at)
     VALUES (?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    number,
    type,
    ['low', 'normal', 'high', 'urgent'].includes(priority) ? priority : 'normal',
    orderId,
    customerEmail || '',
    userId,
    supplierId,
    String(subject).trim().slice(0, 200),
    String(description || '').slice(0, 5000),
    Math.max(0, Math.round(Number(amountCents) || 0)),
    JSON.stringify(metadata || {}),
    now,
    now,
  );
  const caseId = Number(res.lastInsertRowid);
  for (const item of items) {
    const qty = Math.max(1, Math.trunc(Number(item.quantity) || 1));
    run('INSERT INTO return_items (case_id, order_item_id, quantity, reason) VALUES (?, ?, ?, ?)', caseId, item.order_item_id, qty, String(item.reason || '').slice(0, 300));
  }
  addCaseEvent(caseId, { type: 'created', note: `Case created: ${CASE_TYPES[type].label}`, actorType, actorId });
  return get('SELECT * FROM cases WHERE id = ?', caseId);
}

export function transitionCase(caseRow, to, { actorType = 'staff', actorId = null, note = '', resolution = '' } = {}) {
  if (!CASE_STATUSES.includes(to)) throw badRequest('Unknown case status.');
  if (caseRow.status === to) return caseRow;
  if (TERMINAL.includes(caseRow.status) && to !== 'in_review') {
    throw conflict(`A ${caseRow.status} case cannot change to ${CASE_STATUS_LABELS[to]}. Reopen it first.`, { code: 'invalid_case_transition' });
  }
  const now = nowIso();
  let rma = caseRow.rma_number;
  if (to === 'approved' && RETURN_CASE_TYPES.includes(caseRow.type) && !rma) {
    rma = `RMA-${randomCode(6)}`;
  }
  const resolvedAt = ['resolved', 'closed', 'rejected'].includes(to) ? now : caseRow.resolved_at;
  const finalResolution = resolution ? String(resolution).slice(0, 5000) : caseRow.resolution;
  run(
    'UPDATE cases SET status = ?, rma_number = ?, resolution = ?, resolved_at = ?, updated_at = ? WHERE id = ?',
    to,
    rma,
    finalResolution,
    resolvedAt,
    now,
    caseRow.id,
  );
  addCaseEvent(caseRow.id, {
    type: 'status_changed',
    note: note || `Status changed from ${CASE_STATUS_LABELS[caseRow.status]} to ${CASE_STATUS_LABELS[to]}`,
    actorType,
    actorId,
    data: { from: caseRow.status, to, rma_number: rma !== caseRow.rma_number ? rma : undefined },
  });
  return get('SELECT * FROM cases WHERE id = ?', caseRow.id);
}

/**
 * Receive returned goods. Restocks inventory (when restock=true) and updates order item counters.
 */
export function receiveReturn(caseRow, { restockItems = true, actorType = 'staff', actorId = null, note = '' } = {}) {
  if (!RETURN_CASE_TYPES.includes(caseRow.type)) throw conflict('This case is not a return.', { code: 'not_return_case' });
  if (caseRow.return_received_at) throw conflict('The return was already received.');
  const items = all('SELECT * FROM return_items WHERE case_id = ?', caseRow.id);
  if (items.length === 0) throw conflict('This case has no return items.');
  for (const item of items) {
    if (item.restocked) continue;
    const orderItem = get('SELECT * FROM order_items WHERE id = ?', item.order_item_id);
    if (!orderItem) continue;
    run('UPDATE order_items SET returned_qty = MIN(quantity, returned_qty + ?) WHERE id = ?', item.quantity, item.order_item_id);
    if (restockItems && orderItem.product_id) {
      restock(orderItem.product_id, item.quantity, 'return', { type: 'case', id: caseRow.case_number }, `Return received for ${caseRow.case_number}`);
    }
    run('UPDATE return_items SET restocked = 1 WHERE id = ?', item.id);
  }
  const now = nowIso();
  run('UPDATE cases SET return_received_at = ?, updated_at = ? WHERE id = ?', now, now, caseRow.id);
  addCaseEvent(caseRow.id, {
    type: 'return_received',
    note: note || (restockItems ? 'Returned items received and restocked.' : 'Returned items received (not restocked).'),
    actorType,
    actorId,
  });
  return get('SELECT * FROM cases WHERE id = ?', caseRow.id);
}

export function listCases(filters = {}) {
  const where = [];
  const params = [];
  if (filters.type) {
    where.push('type = ?');
    params.push(filters.type);
  }
  if (filters.group) {
    const types = Object.entries(CASE_TYPES)
      .filter(([, v]) => v.group === filters.group)
      .map(([k]) => k);
    if (types.length) {
      where.push(`type IN (${types.map(() => '?').join(',')})`);
      params.push(...types);
    }
  }
  if (filters.status === 'active') {
    where.push("status NOT IN ('resolved','closed','rejected')");
  } else if (filters.status) {
    where.push('status = ?');
    params.push(filters.status);
  }
  if (filters.priority) {
    where.push('priority = ?');
    params.push(filters.priority);
  }
  if (filters.q) {
    where.push('(case_number LIKE ? OR subject LIKE ? OR customer_email LIKE ?)');
    const like = `%${filters.q}%`;
    params.push(like, like, like);
  }
  if (filters.order_id) {
    where.push('order_id = ?');
    params.push(filters.order_id);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = get(`SELECT COUNT(*) AS c FROM cases ${whereSql}`, ...params).c;
  const limit = Math.min(100, Math.max(1, Number(filters.limit) || 25));
  const offset = Math.max(0, Number(filters.offset) || 0);
  const rows = all(`SELECT * FROM cases ${whereSql} ORDER BY CASE WHEN status IN ('resolved','closed','rejected') THEN 1 ELSE 0 END, created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  return { items: rows.map(serializeCase), total, limit, offset };
}

export function getCaseDetail(id) {
  const row = get('SELECT * FROM cases WHERE id = ?', id);
  if (!row) return null;
  const events = all('SELECT * FROM case_events WHERE case_id = ? ORDER BY id ASC', id).map((e) => ({ ...e, data: parseJson(e.data, {}) }));
  const returnItems = all(
    `SELECT ri.*, oi.name AS product_name, oi.sku, oi.unit_price_cents, oi.product_id
     FROM return_items ri JOIN order_items oi ON oi.id = ri.order_item_id
     WHERE ri.case_id = ?`,
    id,
  );
  const order = row.order_id ? get('SELECT id, order_number, status, payment_status, email, total_cents, refunded_cents, currency FROM orders WHERE id = ?', row.order_id) : null;
  const refunds = all('SELECT * FROM refunds WHERE case_id = ? ORDER BY id DESC', id);
  return { ...serializeCase(row), events, return_items: returnItems, order, refunds };
}
