import { get, run } from '../db.js';
import { nowIso } from '../lib/util.js';
import { getSupplierAdapter } from './suppliers.js';
import { getOrderById, getOrderItems, transitionOrder, applySupplierAccepted, applySupplierManual, logOrderEvent } from './orders.js';
import { createCase } from './cases.js';

/**
 * Submit a confirmed order to its supplier adapter.
 * Idempotent: orders already accepted/shipped are skipped.
 * Throws on transient supplier errors so the job queue retries with backoff.
 */
export async function submitOrderToSupplier(orderId) {
  let order = getOrderById(orderId);
  if (!order) throw new Error(`Order ${orderId} not found`);
  if (['supplier_accepted', 'fulfilled', 'shipped', 'in_transit', 'delivered', 'completed'].includes(order.status)) {
    return { skipped: true, reason: `Order already ${order.status}` };
  }
  if (['cancelled', 'refunded', 'failed'].includes(order.status)) {
    return { skipped: true, reason: `Order is ${order.status}` };
  }
  if (order.status === 'on_hold') {
    order = transitionOrder(order, 'processing', { actorType: 'system', note: 'Retrying supplier submission' });
  }
  if (!order.supplier_id) {
    return { skipped: true, reason: 'Order has no supplier assigned (manual fulfilment).' };
  }
  const supplier = get('SELECT * FROM suppliers WHERE id = ?', order.supplier_id);
  if (!supplier) throw new Error('Supplier not found');
  const adapter = getSupplierAdapter(supplier);

  if (!adapter.isConfigured()) {
    logOrderEvent(order.id, {
      type: 'supplier.awaiting_config',
      message: `${supplier.name} is awaiting configuration. Order needs manual fulfilment.`,
      actorType: 'system',
    });
    const existing = get("SELECT id FROM cases WHERE order_id = ? AND type = 'order_exception' AND status NOT IN ('resolved','closed','rejected')", order.id);
    if (!existing) {
      createCase({
        type: 'order_exception',
        orderId: order.id,
        customerEmail: order.email,
        userId: order.user_id,
        supplierId: supplier.id,
        subject: `Supplier ${supplier.name} is awaiting configuration — fulfil ${order.order_number} manually`,
        description: `${adapter.label} needs credentials before orders can be sent automatically.`,
        priority: 'normal',
        amountCents: order.total_cents,
        metadata: { reason: 'supplier_awaiting_config' },
      });
    }
    return { ok: false, awaiting_config: true };
  }

  if (order.status === 'confirmed') {
    order = transitionOrder(order, 'submitted_to_supplier', {
      actorType: 'system',
      note: `Submitting order to ${supplier.name}`,
      type: 'supplier.submitting',
    });
  }

  const items = getOrderItems(order.id).map((i) => ({ ...i, supplier_sku: get('SELECT supplier_sku FROM products WHERE id = ?', i.product_id)?.supplier_sku || '' }));
  try {
    const result = await adapter.submitOrder({ order, items, supplier });
    if (result.mode === 'manual') {
      const updated = applySupplierManual(order.id, { message: result.message });
      return { ok: true, mode: 'manual', status: updated.status };
    }
    const updated = applySupplierAccepted(order.id, { reference: result.reference || '', message: result.message || '' });
    return { ok: true, mode: 'accepted', reference: result.reference || '', status: updated.status };
  } catch (err) {
    logOrderEvent(order.id, {
      type: 'supplier.submit_failed',
      message: `Supplier submission failed: ${String(err.message || err).slice(0, 300)}`,
      actorType: 'system',
    });
    try {
      run('UPDATE orders SET updated_at = ? WHERE id = ?', nowIso(), order.id);
    } catch {
      /* ignore */
    }
    throw err;
  }
}
