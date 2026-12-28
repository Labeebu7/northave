import { get, all } from '../db.js';
import { config } from '../config.js';
import { getGroup } from '../lib/settings.js';
import { getActivePaymentProvider } from './payments.js';
import { getAiStatus } from './ai.js';
import { lastBackup, backupFilePath } from './backup.js';
import { jobSummary } from './jobs.js';
import { nowIso } from '../lib/util.js';

/** Lightweight liveness check for load balancers. */
export function liveness() {
  let dbOk = false;
  try {
    dbOk = get('SELECT 1 AS ok').ok === 1;
  } catch {
    dbOk = false;
  }
  return { status: dbOk ? 'ok' : 'degraded', time: nowIso(), database: dbOk ? 'ok' : 'error' };
}

/** Full system health report for the admin control center. */
export function systemHealth() {
  const dbCheck = (() => {
    try {
      get('SELECT 1 AS ok');
      return 'ok';
    } catch (err) {
      return `error: ${err.message}`;
    }
  })();
  const jobs = jobSummary();
  const failedWebhooks = get("SELECT COUNT(*) AS c FROM webhook_events WHERE status = 'failed'")
    ? get("SELECT COUNT(*) AS c FROM webhook_events WHERE status = 'failed'").c
    : 0;
  const unprocessedWebhooks = get("SELECT COUNT(*) AS c FROM webhook_events WHERE status = 'received'").c;
  const openAlerts = get("SELECT COUNT(*) AS c FROM alerts WHERE status = 'open'").c;
  const criticalAlerts = get("SELECT COUNT(*) AS c FROM alerts WHERE status = 'open' AND severity = 'critical'").c;
  const errors24h = get("SELECT COUNT(*) AS c FROM error_logs WHERE level IN ('error','critical') AND created_at >= ?", new Date(Date.now() - 86400_000).toISOString()).c;
  const payment = getActivePaymentProvider();
  const ai = getAiStatus();
  const email = getGroup('email');
  const suppliers = all('SELECT id, name, adapter, status FROM suppliers ORDER BY id');
  const backup = lastBackup();
  const lastReconcile = get('SELECT * FROM reconciliation_runs ORDER BY id DESC LIMIT 1');
  const lastBackupAt = backup?.created_at || null;
  const backupStale = !lastBackupAt || Date.now() - new Date(lastBackupAt).getTime() > 48 * 3600 * 1000;
  if (backupStale) {
    // expose as a computed notice; reconciliation alerts are created separately
  }
  const seo = getGroup('seo');
  const maintenance = getGroup('maintenance');

  const integrations = {
    payments: {
      provider: payment.provider,
      configured: payment.configured,
      test_mode: payment.testMode,
      note: payment.configured ? (payment.provider === 'mock' ? 'Mock provider — no real money moves.' : 'Live provider configured.') : 'Missing credentials for the selected provider.',
    },
    email: {
      provider: email.provider,
      configured: email.provider === 'console' || !!config.resendApiKey,
      note: email.provider === 'console' ? 'Console adapter — emails are logged, not delivered.' : config.resendApiKey ? 'Resend API key present.' : 'RESEND_API_KEY is missing.',
    },
    ai: {
      available: ai.available,
      provider: ai.provider,
      model: ai.model,
      note: ai.available ? 'AI provider configured.' : ai.missing.join('; '),
    },
    suppliers: suppliers.map((s) => ({ ...s, configured: s.adapter !== 'printful' || !!config.printfulApiKey })),
    backups: {
      last_backup_at: lastBackupAt,
      last_backup_file_ok: backup ? !!backupFilePath(backup) : false,
      stale: backupStale,
      note: backupStale ? 'No backup in the last 48 hours. Run a backup now.' : 'Recent backup found.',
    },
  };

  const healthy = dbCheck === 'ok' && jobs.dead !== undefined ? dbCheck === 'ok' && !(jobs.dead > 0) && criticalAlerts === 0 : dbCheck === 'ok';

  return {
    status: healthy ? 'ok' : 'attention_needed',
    version: config.version,
    environment: config.env,
    time: nowIso(),
    uptime_seconds: Math.round(process.uptime()),
    database: dbCheck,
    memory_mb: Math.round(process.memoryUsage().rss / 1048576),
    jobs,
    webhooks: { failed: failedWebhooks, unprocessed: unprocessedWebhooks },
    alerts: { open: openAlerts, critical: criticalAlerts },
    errors_24h: errors24h,
    maintenance: { enabled: !!maintenance.enabled },
    seo_index_enabled: !!seo.index_enabled,
    integrations,
    reconciliation: lastReconcile ? { ran_at: lastReconcile.finished_at || lastReconcile.started_at, issues: lastReconcile.issues, summary: JSON.parse(lastReconcile.summary || '{}') } : null,
  };
}
