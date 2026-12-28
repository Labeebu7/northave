import { get, run, all } from '../db.js';
import { conflict, notFound } from '../lib/http.js';
import { nowIso } from '../lib/util.js';

/** Reserve stock for an order. Must run inside a transaction. Throws on insufficient stock. */
export function reserveStock(items, reference = {}) {
  for (const item of items) {
    const qty = Number(item.quantity) || 0;
    if (qty <= 0) continue;
    const res = run(
      'UPDATE products SET reserved = reserved + ?, updated_at = ? WHERE id = ? AND stock - reserved >= ?',
      qty,
      nowIso(),
      item.product_id,
      qty,
    );
    if (!res.changes) {
      const product = get('SELECT name, stock, reserved FROM products WHERE id = ?', item.product_id);
      const available = product ? Math.max(0, product.stock - product.reserved) : 0;
      throw conflict(`Only ${available} left of ${product?.name || 'an item'} in stock.`, {
        code: 'insufficient_stock',
        product_id: item.product_id,
        available,
      });
    }
  }
}

/** Release reserved stock (cancellation, failed payment after reservation). */
export function releaseReserved(items, reference = {}) {
  for (const item of items) {
    const qty = Number(item.quantity) || 0;
    if (qty <= 0) continue;
    run('UPDATE products SET reserved = MAX(reserved - ?, 0), updated_at = ? WHERE id = ?', qty, nowIso(), item.product_id);
  }
}

/** Convert a reservation into a sale: reduce reserved and physical stock, log movement. */
export function commitReserved(items, reference = {}) {
  for (const item of items) {
    const qty = Number(item.quantity) || 0;
    if (qty <= 0) continue;
    run(
      'UPDATE products SET reserved = MAX(reserved - ?, 0), stock = MAX(stock - ?, 0), updated_at = ? WHERE id = ?',
      qty,
      qty,
      nowIso(),
      item.product_id,
    );
    logMovement(item.product_id, -qty, 'sale', reference.type || 'order', reference.id || '', 'Stock committed for order');
  }
}

/** Add stock back (returns, cancellations of unfulfilled paid orders handled by release, corrections). */
export function restock(productId, qty, reason, reference = {}, note = '') {
  if (!productId || qty <= 0) return;
  run('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?', qty, nowIso(), productId);
  logMovement(productId, qty, reason, reference.type || '', reference.id || '', note);
}

export function logMovement(productId, delta, reason, referenceType = '', referenceId = '', note = '', createdBy = null) {
  run(
    `INSERT INTO inventory_movements (product_id, delta, reason, reference_type, reference_id, note, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    productId,
    delta,
    reason,
    String(referenceType || ''),
    String(referenceId ?? ''),
    note || '',
    createdBy,
    nowIso(),
  );
}

/** Manual stock adjustment from the admin UI. */
export function adjustStock(productId, delta, { note = '', actorId = null } = {}) {
  const product = get('SELECT * FROM products WHERE id = ?', productId);
  if (!product) throw notFound('Product not found');
  if (!Number.isInteger(delta) || delta === 0) throw conflict('Enter a non-zero whole number of units.');
  if (product.stock + delta < product.reserved) {
    throw conflict(`Cannot reduce stock below ${product.reserved} reserved units.`);
  }
  if (product.stock + delta < 0) throw conflict('Stock cannot be negative.');
  run('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?', delta, nowIso(), productId);
  logMovement(productId, delta, 'manual_adjustment', 'admin', String(actorId ?? ''), note, actorId);
  return get('SELECT * FROM products WHERE id = ?', productId);
}

export function availableStock(product) {
  return Math.max(0, (Number(product.stock) || 0) - (Number(product.reserved) || 0));
}

export function lowStockProducts(thresholdOverride = null) {
  return all(
    `SELECT id, name, sku, stock, reserved, low_stock_threshold, status FROM products
     WHERE status = 'active'
       AND (stock - reserved) <= COALESCE(?, low_stock_threshold, 5)
     ORDER BY (stock - reserved) ASC LIMIT 50`,
    thresholdOverride,
  );
}
