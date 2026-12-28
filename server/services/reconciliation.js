import { get, all, run } from '../db.js';
import { nowIso } from '../lib/util.js';
import { confirmOrder } from './orders.js';
import { reprocessFailedWebhooks } from './payments.js';
import { logError } from '../lib/logger.js';

export function openAlert(type, severity, message, entityType = '', entityId = '') {
  const existing = get("SELECT id FROM alerts WHERE type = ? AND entity_type = ? AND entity_id = ? AND status = 'open'", type, entityType, String(entityId));
  if (existing) return existing.id;
  const res = run(
    "INSERT INTO alerts (type, severity, message, entity_type, entity_id, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)",
    type,
    severity,
    message,
    entityType,
    String(entityId),
    nowIso(),
  );
  return Number(res.lastInsertRowid);
}

/**
 * Compare payments, orders, inventory, webhooks and background jobs, and repair
 * what can be repaired safely. Every run is stored in reconciliation_runs.
 */
export async function runReconciliation({ autoFix = true } = {}) {
  const startedAt = nowIso();
  const issues = [];
  const repaired = [];

  // 1. Retry failed but validly signed payment webhooks.
  let webhookRetries = [];
  try {
    webhookRetries = await reprocessFailedWebhooks();
  } catch (err) {
    logError('warn', 'reconcile_webhook_retry_failed', err);
  }

  // 2. Captured payments whose orders are still waiting for payment.
  const stuck = all(
    `SELECT o.id, o.order_number FROM orders o
     JOIN payments p ON p.order_id = o.id
     WHERE p.status = 'captured' AND o.payment_status = 'pending' AND o.status IN ('pending_payment','payment_review')
     GROUP BY o.id`,
  );
  for (const row of stuck) {
    issues.push({ type: 'captured_payment_not_confirmed', order: row.order_number });
    if (autoFix) {
      try {
        await confirmOrder(row.id, { actorType: 'system', note: 'Reconciled: captured payment confirmed the order' });
        repaired.push({ type: 'order_confirmed', order: row.order_number });
      } catch (err) {
        openAlert('reconcile_confirm_failed', 'critical', `Could not confirm paid order ${row.order_number}: ${err.message}`, 'order', row.order_number);
      }
    }
  }

  // 3. Orders marked paid without any payment record.
  const missingPayments = all(
    `SELECT o.order_number FROM orders o LEFT JOIN payments p ON p.order_id = o.id
     WHERE o.payment_status IN ('paid','partially_refunded','refunded') AND p.id IS NULL`,
  );
  for (const row of missingPayments) {
    issues.push({ type: 'paid_order_without_payment_record', order: row.order_number });
    openAlert('payment_record_missing', 'critical', `Order ${row.order_number} is marked paid but has no payment record.`, 'order', row.order_number);
  }

  // 4. Inventory integrity.
  const badStock = all('SELECT id, name, stock, reserved FROM products WHERE stock < 0 OR reserved < 0 OR reserved > stock');
  for (const p of badStock) {
    issues.push({ type: 'inventory_inconsistency', product_id: p.id, stock: p.stock, reserved: p.reserved });
    openAlert('inventory_inconsistency', 'critical', `Product "${p.name}" has stock ${p.stock} and reserved ${p.reserved}.`, 'product', String(p.id));
  }

  // 5. Stock reserved for orders that are cancelled or refunded.
  const ghostReservations = all(
    `SELECT oi.product_id, SUM(oi.quantity) AS qty FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.status IN ('cancelled','refunded') AND o.payment_status IN ('paid','partially_refunded','refunded') GROUP BY oi.product_id`,
  );
  if (ghostReservations.length) {
    // These orders were already released/committed; only report if reserved looks stuck.
    const stillReserved = all('SELECT id, name, reserved FROM products WHERE reserved > 0');
    for (const p of stillReserved) {
      const openPaid = get(
        `SELECT COUNT(*) AS c FROM order_items oi JOIN orders o ON o.id = oi.order_id
         WHERE oi.product_id = ? AND o.status IN ('confirmed','processing','submitted_to_supplier','supplier_accepted','fulfilled')`,
        p.id,
      ).c;
      if (openPaid === 0) {
        issues.push({ type: 'reserved_stock_without_open_orders', product_id: p.id, reserved: p.reserved });
        openAlert('reserved_stock_orphan', 'warning', `Product "${p.name}" has ${p.reserved} reserved units but no open paid orders. Review in Inventory.`, 'product', String(p.id));
      }
    }
  }

  // 6. Dead jobs and failed webhooks still pending.
  const deadJobs = get("SELECT COUNT(*) AS c FROM jobs WHERE status = 'dead'").c;
  if (deadJobs > 0) issues.push({ type: 'dead_jobs', count: deadJobs });
  const failedWebhooks = get("SELECT COUNT(*) AS c FROM webhook_events WHERE status = 'failed' AND signature_valid = 1").c;
  if (failedWebhooks > 0) {
    issues.push({ type: 'failed_webhooks', count: failedWebhooks });
    openAlert('webhook_failures', 'warning', `${failedWebhooks} payment webhook event(s) failed processing.`, 'webhook', 'payments');
  } else {
    run("UPDATE alerts SET status = 'resolved', resolved_at = ? WHERE type = 'webhook_failures' AND status = 'open'", nowIso());
  }

  const summary = {
    ran_at: startedAt,
    webhooks_retried: webhookRetries.length,
    issues_found: issues.length,
    repaired,
    issues,
    dead_jobs: deadJobs,
    failed_webhooks: failedWebhooks,
  };
  run(
    "INSERT INTO reconciliation_runs (started_at, finished_at, issues, summary, status) VALUES (?, ?, ?, ?, 'success')",
    startedAt,
    nowIso(),
    issues.length,
    JSON.stringify(summary),
  );
  return summary;
}

export function listReconciliationRuns(limit = 20) {
  return all('SELECT * FROM reconciliation_runs ORDER BY id DESC LIMIT ?', limit).map((r) => ({
    ...r,
    summary: JSON.parse(r.summary || '{}'),
  }));
}

export function listAlerts({ status = 'open', limit = 100 } = {}) {
  const where = status ? 'WHERE status = ?' : '';
  const params = status ? [status] : [];
  return all(`SELECT * FROM alerts ${where} ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, id DESC LIMIT ?`, ...params, limit);
}

export function resolveAlert(id, actorId = null) {
  run("UPDATE alerts SET status = 'resolved', resolved_at = ?, resolved_by = ? WHERE id = ? AND status = 'open'", nowIso(), actorId, id);
  return get('SELECT * FROM alerts WHERE id = ?', id);
}
