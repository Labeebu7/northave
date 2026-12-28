import { get, all, run, parseJson } from '../db.js';
import { nowIso, addMs } from '../lib/util.js';
import { logger, logError } from '../lib/logger.js';

const handlers = new Map();
let running = false;

export function registerJobHandler(type, fn) {
  handlers.set(type, fn);
}

export const JOB_TYPES = ['supplier_submit', 'inventory_sync', 'reconcile', 'backup', 'abandoned_cart', 'cleanup'];

/** Add a job to the queue. Optional idempotencyKey prevents duplicates. */
export function enqueueJob(type, payload = {}, { runAt = null, maxAttempts = 3, idempotencyKey = null } = {}) {
  if (idempotencyKey) {
    const existing = get('SELECT * FROM jobs WHERE idempotency_key = ?', idempotencyKey);
    if (existing) return existing;
  }
  const now = nowIso();
  try {
    const res = run(
      `INSERT INTO jobs (type, payload, status, attempts, max_attempts, run_at, idempotency_key, created_at, updated_at)
       VALUES (?, ?, 'queued', 0, ?, ?, ?, ?, ?)`,
      type,
      JSON.stringify(payload || {}),
      Math.max(1, maxAttempts),
      runAt || now,
      idempotencyKey,
      now,
      now,
    );
    return get('SELECT * FROM jobs WHERE id = ?', Number(res.lastInsertRowid));
  } catch (err) {
    if (idempotencyKey) {
      const existing = get('SELECT * FROM jobs WHERE idempotency_key = ?', idempotencyKey);
      if (existing) return existing;
    }
    throw err;
  }
}

export function serializeJob(row) {
  return { ...row, payload: parseJson(row.payload, {}), result: parseJson(row.result, {}) };
}

/** Execute one job. Retries with exponential backoff; moves to dead-letter after max attempts. */
export async function runJob(jobId) {
  const job = get('SELECT * FROM jobs WHERE id = ?', jobId);
  if (!job) return { ok: false, error: 'Job not found' };
  if (job.status === 'done') return { ok: true, skipped: true };
  const handler = handlers.get(job.type);
  const attempts = job.attempts + 1;
  const started = nowIso();
  run("UPDATE jobs SET status = 'running', attempts = ?, started_at = ?, updated_at = ? WHERE id = ?", attempts, started, started, job.id);
  if (!handler) {
    const msg = `No handler registered for job type "${job.type}"`;
    run("UPDATE jobs SET status = 'dead', finished_at = ?, last_error = ?, updated_at = ? WHERE id = ?", nowIso(), msg, nowIso(), job.id);
    logError('error', 'job_no_handler', new Error(msg), { jobId: job.id, type: job.type });
    return { ok: false, error: msg };
  }
  try {
    const result = await handler(parseJson(job.payload, {}), job);
    const now = nowIso();
    run("UPDATE jobs SET status = 'done', finished_at = ?, last_error = '', result = ?, updated_at = ? WHERE id = ?", now, JSON.stringify(result ?? {}), now, job.id);
    logger.debug('job_done', { id: job.id, type: job.type });
    return { ok: true, result };
  } catch (err) {
    const now = Date.now();
    const message = String(err?.message || err).slice(0, 1000);
    if (attempts >= job.max_attempts) {
      run("UPDATE jobs SET status = 'dead', finished_at = ?, last_error = ?, updated_at = ? WHERE id = ?", nowIso(), message, nowIso(), job.id);
      logError('error', 'job_dead_letter', err, { jobId: job.id, type: job.type, attempts });
      run(
        `INSERT INTO alerts (type, severity, message, entity_type, entity_id, status, created_at) VALUES ('job_dead', 'warning', ?, 'job', ?, 'open', ?)`,
        `Background job ${job.type} (#${job.id}) failed ${attempts} times and needs attention: ${message}`,
        String(job.id),
        nowIso(),
      );
    } else {
      const backoff = Math.min(3600_000, 30_000 * 2 ** (attempts - 1));
      run("UPDATE jobs SET status = 'queued', run_at = ?, last_error = ?, updated_at = ? WHERE id = ?", addMs(backoff, now), message, nowIso(), job.id);
      logError('warn', 'job_failed_retry_scheduled', err, { jobId: job.id, type: job.type, attempts, retryInMs: backoff });
    }
    return { ok: false, error: message };
  }
}

/** Jobs stuck in "running" for more than 10 minutes are treated as interrupted and re-queued. */
export function resetStaleJobs() {
  const cutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const res = run("UPDATE jobs SET status = 'queued', run_at = ?, last_error = 'Recovered after interrupted run', updated_at = ? WHERE status = 'running' AND started_at < ?", nowIso(), nowIso(), cutoff);
  return res.changes;
}

export async function runDueJobs(limit = 10, { type = null } = {}) {
  if (running) return { processed: 0, busy: true };
  running = true;
  try {
    resetStaleJobs();
    const now = nowIso();
    const rows = type
      ? all("SELECT id FROM jobs WHERE status = 'queued' AND type = ? AND run_at <= ? ORDER BY run_at ASC, id ASC LIMIT ?", type, now, limit)
      : all("SELECT id FROM jobs WHERE status = 'queued' AND run_at <= ? ORDER BY run_at ASC, id ASC LIMIT ?", now, limit);
    let succeeded = 0;
    let failed = 0;
    for (const row of rows) {
      const result = await runJob(row.id);
      if (result.ok) succeeded += 1;
      else failed += 1;
    }
    return { processed: rows.length, succeeded, failed };
  } finally {
    running = false;
  }
}

/** Manually retry a job (resets attempts). */
export function retryJob(jobId) {
  const job = get('SELECT * FROM jobs WHERE id = ?', jobId);
  if (!job) return null;
  const now = nowIso();
  run("UPDATE jobs SET status = 'queued', attempts = 0, run_at = ?, last_error = '', finished_at = NULL, updated_at = ? WHERE id = ?", now, now, job.id);
  run("UPDATE alerts SET status = 'resolved', resolved_at = ? WHERE entity_type = 'job' AND entity_id = ? AND status = 'open'", now, String(job.id));
  return get('SELECT * FROM jobs WHERE id = ?', job.id);
}

export function listJobs({ status, type, limit = 50, offset = 0 } = {}) {
  const where = [];
  const params = [];
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  if (type) {
    where.push('type = ?');
    params.push(type);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = get(`SELECT COUNT(*) AS c FROM jobs ${whereSql}`, ...params).c;
  const rows = all(`SELECT * FROM jobs ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  return { items: rows.map(serializeJob), total };
}

export function jobSummary() {
  const rows = all('SELECT status, COUNT(*) AS count FROM jobs GROUP BY status');
  return Object.fromEntries(rows.map((r) => [r.status, r.count]));
}

export function hasJobHandler(type) {
  return handlers.has(type);
}
