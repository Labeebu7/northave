import express from 'express';
import fs from 'node:fs';
import { z } from 'zod';
import { get, all, run } from '../db.js';
import { ApiError, badRequest, notFound, conflict } from '../lib/http.js';
import { parse, passwordProblem } from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { requirePermission, verifyPassword, hashPassword, revokeAllSessions, createSession } from '../lib/auth.js';
import { nowIso, toInt } from '../lib/util.js';
import { getAiStatus, generateProductContent, suggestSeo, draftSupportReply, businessBrief, computeBiSummary, listAiRequests } from '../services/ai.js';
import { listResearchSources, runResearch, scoreProductCandidate } from '../services/research.js';
import { analyticsOverview } from '../services/analytics.js';
import { systemHealth } from '../services/health.js';
import { listJobs, jobSummary, enqueueJob, retryJob, runJob, serializeJob, JOB_TYPES, hasJobHandler } from '../services/jobs.js';
import { reprocessFailedWebhooks } from '../services/payments.js';
import { runReconciliation, listReconciliationRuns, listAlerts, resolveAlert } from '../services/reconciliation.js';
import { listBackups, createBackup, backupFilePath } from '../services/backup.js';

export const adminSystemRouter = express.Router();

adminSystemRouter.post('/profile/password', async (req, res) => {
  const data = parse(z.object({ current_password: z.string().min(1).max(200), new_password: z.string().min(1).max(200) }), req.body);
  const user = get('SELECT * FROM users WHERE id = ?', req.admin.id);
  if (!verifyPassword(data.current_password, user.password_hash)) {
    throw new ApiError(422, 'validation_error', 'Please correct the highlighted fields.', { current_password: 'Current password is incorrect.' });
  }
  const problem = passwordProblem(data.new_password);
  if (problem) throw new ApiError(422, 'validation_error', 'Please correct the highlighted fields.', { new_password: problem });
  run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', hashPassword(data.new_password), nowIso(), user.id);
  revokeAllSessions(user.id);
  createSession(user.id, 'admin', req, res);
  audit(req, 'admin.password_changed', 'user', String(user.id), 'Administrator changed password');
  res.json({ ok: true, message: 'Password updated. Other sessions were signed out.' });
});

/* ==================================================================== */
/* AI systems                                                           */
/* ==================================================================== */

adminSystemRouter.get('/ai/status', requirePermission('ai:read'), (_req, res) => {
  res.json({
    status: getAiStatus(),
    sources: listResearchSources(),
    features: [
      { key: 'content', label: 'Product content drafting', description: 'Draft subtitles, descriptions, tags and SEO fields for a product. You review and apply.' },
      { key: 'seo', label: 'SEO assistant', description: 'Suggest SEO titles, meta descriptions and keywords from page content.' },
      { key: 'support', label: 'Support reply drafts', description: 'Draft a reply to a support ticket for staff review.' },
      { key: 'bi', label: 'Business brief', description: 'Summarise real store numbers into a short brief.' },
      { key: 'research', label: 'Product research', description: 'Fetch verified listing data from configured providers and score a candidate.' },
    ],
  });
});

adminSystemRouter.get('/ai/logs', requirePermission('ai:read'), (req, res) => {
  res.json({ items: listAiRequests({ limit: toInt(req.query.limit, 50) }) });
});

adminSystemRouter.get('/ai/bi-summary', requirePermission('ai:read'), (req, res) => {
  res.json(computeBiSummary({ days: Math.min(365, Math.max(1, toInt(req.query.days, 30))) }));
});

adminSystemRouter.post('/ai/content', requirePermission('ai:write'), async (req, res) => {
  const data = parse(z.object({ product_id: z.coerce.number().int().positive(), tone: z.enum(['considered', 'warm', 'premium', 'technical', 'playful']).optional().default('considered') }), req.body);
  const product = get(
    'SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ?',
    data.product_id,
  );
  if (!product) throw notFound('Product not found');
  const result = await generateProductContent({ product, tone: data.tone, userId: req.admin.id });
  if (result.ok) audit(req, 'ai.product_content_generated', 'product', String(product.id), `AI draft generated for "${product.name}" (not saved)`);
  res.json(result);
});

adminSystemRouter.post('/ai/seo', requirePermission('ai:write'), async (req, res) => {
  const data = parse(z.object({ product_id: z.coerce.number().int().positive().optional(), page_id: z.coerce.number().int().positive().optional() }), req.body);
  let title = '';
  let text = '';
  let path = '';
  let entity = '';
  if (data.product_id) {
    const p = get('SELECT * FROM products WHERE id = ?', data.product_id);
    if (!p) throw notFound('Product not found');
    title = p.name;
    text = `${p.subtitle}\n${p.description}`;
    path = `/products/${p.slug}`;
    entity = 'product';
  } else if (data.page_id) {
    const pg = get('SELECT * FROM pages WHERE id = ?', data.page_id);
    if (!pg) throw notFound('Page not found');
    title = pg.title;
    text = `${pg.excerpt}\n${pg.body}`;
    path = `/pages/${pg.slug}`;
    entity = 'page';
  } else {
    throw badRequest('Choose a product or a page.');
  }
  const result = await suggestSeo({ title, text, urlPath: path, userId: req.admin.id });
  if (result.ok) audit(req, 'ai.seo_suggested', entity, String(data.product_id || data.page_id), `SEO suggestions generated for "${title}" (not saved)`);
  res.json(result);
});

adminSystemRouter.post('/ai/support-reply', requirePermission('ai:write'), async (req, res) => {
  const data = parse(z.object({ ticket_id: z.coerce.number().int().positive() }), req.body);
  const ticket = get('SELECT * FROM support_tickets WHERE id = ?', data.ticket_id);
  if (!ticket) throw notFound('Ticket not found');
  const messages = all('SELECT * FROM ticket_messages WHERE ticket_id = ? ORDER BY id ASC', ticket.id);
  const result = await draftSupportReply({ ticket, messages, userId: req.admin.id });
  if (result.ok) audit(req, 'ai.support_draft_generated', 'ticket', ticket.ticket_number, 'AI reply draft generated (not sent)');
  res.json(result);
});

adminSystemRouter.post('/ai/business-brief', requirePermission('ai:write'), async (req, res) => {
  const data = parse(z.object({ days: z.coerce.number().int().min(1).max(365).optional().default(30) }), req.body);
  const result = await businessBrief({ days: data.days, userId: req.admin.id });
  if (result.ok) audit(req, 'ai.business_brief_generated', 'analytics', String(data.days), 'AI business brief generated');
  res.json(result);
});

adminSystemRouter.get('/ai/research-sources', requirePermission('ai:read'), (_req, res) => {
  res.json({ items: listResearchSources() });
});

adminSystemRouter.post('/ai/research', requirePermission('ai:write'), async (req, res) => {
  const data = parse(
    z.object({
      query: z.string().trim().min(2, 'Enter a product or keyword.').max(120),
      source_slugs: z.array(z.string().trim().max(50)).max(10).optional().default([]),
      asking_price_cents: z.coerce.number().int().min(1).max(100_000_000).nullable().optional().default(null),
      unit_cost_cents: z.coerce.number().int().min(0).max(100_000_000).nullable().optional().default(null),
    }),
    req.body,
  );
  const result = await runResearch({ query: data.query, sourceSlugs: data.source_slugs, userId: req.admin.id, askingPriceCents: data.asking_price_cents, unitCostCents: data.unit_cost_cents });
  audit(req, 'ai.research_run', 'research', data.query, result.ok ? `Research returned ${result.stats?.count || 0} verified observations` : `Research unavailable: ${result.reason || 'no data'}`);
  res.json(result);
});

adminSystemRouter.post('/ai/score', requirePermission('ai:write'), (req, res) => {
  const data = parse(
    z.object({
      asking_price_cents: z.coerce.number().int().min(1).max(100_000_000),
      unit_cost_cents: z.coerce.number().int().min(0).max(100_000_000),
      target_margin_percent: z.coerce.number().min(1).max(95).optional().default(40),
      stats: z.object({ count: z.coerce.number().int().min(0), median_price_cents: z.coerce.number().int().min(1), min_price_cents: z.coerce.number().int().min(1), max_price_cents: z.coerce.number().int().min(1), currency: z.string().max(5).optional().default('USD') }),
    }),
    req.body,
  );
  res.json(scoreProductCandidate({ askingPriceCents: data.asking_price_cents, unitCostCents: data.unit_cost_cents, stats: data.stats, targetMarginPercent: data.target_margin_percent }));
});

/* ==================================================================== */
/* Analytics                                                            */
/* ==================================================================== */

adminSystemRouter.get('/analytics/overview', requirePermission('analytics:read'), (req, res) => {
  res.json(analyticsOverview({ days: toInt(req.query.days, 30) }));
});

adminSystemRouter.get('/analytics/bi', requirePermission('analytics:read'), (req, res) => {
  res.json(computeBiSummary({ days: Math.min(365, Math.max(1, toInt(req.query.days, 30))) }));
});

/* ==================================================================== */
/* System health, jobs, webhooks, reconciliation, backups, alerts       */
/* ==================================================================== */

adminSystemRouter.get('/system/health', requirePermission('system:read'), (_req, res) => {
  res.json(systemHealth());
});

adminSystemRouter.get('/system/jobs', requirePermission('system:read'), (req, res) => {
  const page = Math.max(1, toInt(req.query.page, 1));
  const limit = Math.min(100, Math.max(1, toInt(req.query.limit, 30)));
  const result = listJobs({ status: String(req.query.status || '').trim(), type: String(req.query.type || '').trim(), limit, offset: (page - 1) * limit });
  res.json({ ...result, page, summary: jobSummary(), types: JOB_TYPES, registered: JOB_TYPES.filter((t) => hasJobHandler(t)) });
});

adminSystemRouter.post('/system/jobs', requirePermission('system:write'), async (req, res) => {
  const data = parse(
    z.object({
      type: z.enum(JOB_TYPES),
      payload: z.record(z.any()).optional().default({}),
      run_now: z.boolean().optional().default(false),
      max_attempts: z.coerce.number().int().min(1).max(5).optional().default(3),
    }),
    req.body,
  );
  const job = enqueueJob(data.type, data.payload, { maxAttempts: data.max_attempts, idempotencyKey: data.run_now ? null : `manual:${data.type}:${Date.now()}` });
  let result = null;
  if (data.run_now) result = await runJob(job.id);
  audit(req, 'system.job_enqueued', 'job', String(job.id), `Job ${data.type} queued${data.run_now ? ' and run now' : ''}`);
  res.status(201).json({ job: serializeJob(get('SELECT * FROM jobs WHERE id = ?', job.id)), result });
});

adminSystemRouter.post('/system/jobs/:id/retry', requirePermission('system:write'), async (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM jobs WHERE id = ?', id) : null;
  if (!existing) throw notFound('Job not found');
  retryJob(id);
  const result = await runJob(id);
  audit(req, 'system.job_retried', 'job', String(id), `Job ${existing.type} retried`);
  res.json({ job: serializeJob(get('SELECT * FROM jobs WHERE id = ?', id)), result });
});

adminSystemRouter.get('/system/webhooks', requirePermission('system:read'), (req, res) => {
  const status = String(req.query.status || '').trim();
  const where = status ? 'WHERE status = ?' : '';
  const params = status ? [status] : [];
  const items = all(`SELECT id, provider, event_id, type, signature_valid, status, error, received_at, processed_at FROM webhook_events ${where} ORDER BY id DESC LIMIT 100`, ...params);
  const counts = Object.fromEntries(all('SELECT status, COUNT(*) AS c FROM webhook_events GROUP BY status').map((r) => [r.status, r.c]));
  res.json({ items, counts });
});

adminSystemRouter.post('/system/webhooks/reprocess', requirePermission('system:write'), async (req, res) => {
  const results = await reprocessFailedWebhooks();
  audit(req, 'system.webhooks_reprocessed', 'webhook', 'payments', `Reprocessed ${results.length} failed webhook event(s)`);
  res.json({ processed: results.length, results });
});

adminSystemRouter.post('/system/reconcile', requirePermission('system:write'), async (req, res) => {
  const summary = await runReconciliation();
  audit(req, 'system.reconciled', 'system', 'reconciliation', `Reconciliation run: ${summary.issues_found} issue(s), ${summary.repaired.length} repaired`);
  res.json(summary);
});

adminSystemRouter.get('/system/reconciliations', requirePermission('system:read'), (_req, res) => {
  res.json({ items: listReconciliationRuns(20) });
});

adminSystemRouter.get('/system/alerts', requirePermission('system:read'), (req, res) => {
  res.json({ items: listAlerts({ status: String(req.query.status ?? 'open') || null, limit: 100 }) });
});

adminSystemRouter.post('/system/alerts/:id/resolve', requirePermission('system:write'), (req, res) => {
  const id = toInt(req.params.id);
  if (!id) throw badRequest('Invalid alert id');
  const alert = resolveAlert(id, req.admin.id);
  if (!alert) throw notFound('Alert not found');
  audit(req, 'system.alert_resolved', 'alert', String(id), `Alert resolved: ${alert.type}`);
  res.json({ alert });
});

adminSystemRouter.get('/system/backups', requirePermission('system:read'), (_req, res) => {
  res.json({ items: listBackups() });
});

adminSystemRouter.post('/system/backups', requirePermission('system:write'), (req, res) => {
  const backup = createBackup({ kind: 'manual', actorId: req.admin.id });
  audit(req, 'system.backup_created', 'backup', String(backup.id), `Manual backup created (${backup.filename})`);
  res.status(201).json({ backup });
});

adminSystemRouter.get('/system/backups/:id/download', requirePermission('system:write'), (req, res) => {
  const id = toInt(req.params.id);
  const backup = id ? get('SELECT * FROM backups WHERE id = ?', id) : null;
  if (!backup) throw notFound('Backup not found');
  const file = backupFilePath(backup);
  if (!file) throw notFound('Backup file is missing from disk');
  audit(req, 'system.backup_downloaded', 'backup', String(id), `Backup downloaded: ${backup.filename}`);
  res.download(file, backup.filename);
});

/* ==================================================================== */
/* Security: audit logs, error logs, admin sessions                    */
/* ==================================================================== */

adminSystemRouter.get('/security/audit-logs', requirePermission('security:read'), (req, res) => {
  const page = Math.max(1, toInt(req.query.page, 1));
  const limit = Math.min(100, Math.max(1, toInt(req.query.limit, 40)));
  const where = ['1 = 1'];
  const params = [];
  if (req.query.q) {
    where.push('(action LIKE ? OR summary LIKE ? OR actor_email LIKE ? OR entity_id LIKE ?)');
    const like = `%${String(req.query.q)}%`;
    params.push(like, like, like, like);
  }
  if (req.query.actor_type) {
    where.push('actor_type = ?');
    params.push(String(req.query.actor_type));
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const total = get(`SELECT COUNT(*) AS c FROM audit_logs ${whereSql}`, ...params).c;
  const items = all(`SELECT * FROM audit_logs ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`, ...params, limit, (page - 1) * limit).map((a) => ({ ...a, metadata: JSON.parse(a.metadata || '{}') }));
  res.json({ items, total, page, limit });
});

adminSystemRouter.get('/security/error-logs', requirePermission('security:read'), (req, res) => {
  const page = Math.max(1, toInt(req.query.page, 1));
  const limit = Math.min(100, Math.max(1, toInt(req.query.limit, 40)));
  const total = get('SELECT COUNT(*) AS c FROM error_logs').c;
  const items = all('SELECT * FROM error_logs ORDER BY id DESC LIMIT ? OFFSET ?', limit, (page - 1) * limit);
  res.json({ items, total, page, limit });
});

adminSystemRouter.get('/security/sessions', requirePermission('security:read'), (req, res) => {
  const items = all(
    `SELECT substr(s.token_hash, 1, 12) AS id, s.user_id, u.email, u.name, s.created_at, s.expires_at, s.ip, s.user_agent
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.kind = 'admin' AND s.revoked_at IS NULL AND s.expires_at > ? ORDER BY s.created_at DESC`,
    nowIso(),
  ).map((s) => ({ ...s, current: req.admin.session_hash.startsWith(s.id) }));
  res.json({ items });
});

adminSystemRouter.delete('/security/sessions/:prefix', requirePermission('security:write'), (req, res) => {
  const prefix = String(req.params.prefix || '');
  if (!/^[a-f0-9]{8,64}$/.test(prefix)) throw badRequest('Invalid session id');
  if (req.admin.session_hash.startsWith(prefix)) throw conflict('You cannot revoke your own current session.');
  const result = run("UPDATE sessions SET revoked_at = ? WHERE kind = 'admin' AND token_hash LIKE ? AND revoked_at IS NULL", nowIso(), `${prefix}%`);
  audit(req, 'security.session_revoked', 'session', prefix, `Revoked ${result.changes} admin session(s)`);
  res.json({ revoked: result.changes });
});
