import { get, run } from '../db.js';
import { nowIso } from '../lib/util.js';
import { getGroup } from '../lib/settings.js';
import { cleanupExpiredSessions } from '../lib/auth.js';
import { registerJobHandler, enqueueJob } from './jobs.js';
import { submitOrderToSupplier } from './fulfillment.js';
import { syncSupplierInventory } from './suppliers.js';
import { runReconciliation } from './reconciliation.js';
import { createBackup } from './backup.js';

function registerAll() {
  registerJobHandler('supplier_submit', async (payload) => {
    if (!payload.orderId) throw new Error('supplier_submit needs orderId');
    return submitOrderToSupplier(payload.orderId);
  });

  registerJobHandler('inventory_sync', async (payload) => {
    if (!payload.supplierId) throw new Error('inventory_sync needs supplierId');
    return syncSupplierInventory(payload.supplierId, { actorId: payload.actorId || null });
  });

  registerJobHandler('reconcile', async () => runReconciliation());

  registerJobHandler('backup', async () => {
    const b = createBackup({ kind: 'auto' });
    return { filename: b.filename, size_bytes: b.size_bytes };
  });

  registerJobHandler('abandoned_cart', async () => {
    const hours = Number(getGroup('automation').abandoned_cart_hours) || 24;
    const cutoff = new Date(Date.now() - hours * 3600 * 1000).toISOString();
    const res = run("UPDATE carts SET status = 'abandoned', updated_at = ? WHERE status = 'open' AND updated_at < ?", nowIso(), cutoff);
    return { abandoned: res.changes };
  });

  registerJobHandler('cleanup', async () => {
    const sessions = cleanupExpiredSessions();
    const idem = run('DELETE FROM idempotency_keys WHERE expires_at < ?', nowIso()).changes;
    const emails = run('DELETE FROM email_logs WHERE created_at < ?', new Date(Date.now() - 90 * 86400_000).toISOString()).changes;
    const days = Number(getGroup('automation').job_retention_days) || 30;
    const jobs = run("DELETE FROM jobs WHERE status = 'done' AND finished_at < ?", new Date(Date.now() - days * 86400_000).toISOString()).changes;
    return { sessions, idempotency_keys: idem, email_logs: emails, jobs };
  });
}

let registered = false;
export function ensureJobHandlers() {
  if (!registered) {
    registerAll();
    registered = true;
  }
}

/**
 * Create recurring background jobs on each worker tick (hourly reconcile and
 * abandoned-cart, daily backup and cleanup). Idempotency keys prevent duplicates.
 */
export function ensureRecurringJobs() {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const hour = now.toISOString().slice(0, 13);
  const existingOpen = (key) => !!get("SELECT id FROM jobs WHERE idempotency_key = ? AND status IN ('queued','running')", key);
  const ensure = (type, key, payload = {}) => {
    if (!existingOpen(key)) {
      const done = get("SELECT id FROM jobs WHERE idempotency_key = ?", key);
      if (!done) enqueueJob(type, payload, { idempotencyKey: key });
    }
  };
  ensure('reconcile', `recurring:reconcile:${hour}`);
  ensure('abandoned_cart', `recurring:abandoned_cart:${hour}`);
  ensure('backup', `recurring:backup:${day}`, {});
  ensure('cleanup', `recurring:cleanup:${day}`);
}
