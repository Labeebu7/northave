import { run } from '../db.js';
import { nowIso } from './util.js';
import { logger } from './logger.js';

function actorFrom(req) {
  if (req?.admin) return { id: req.admin.id, type: 'staff', email: req.admin.email };
  if (req?.customer) return { id: req.customer.id, type: 'customer', email: req.customer.email };
  return { id: null, type: 'system', email: '' };
}

/** Record an audit event. Never throws. */
export function audit(req, action, entityType = '', entityId = '', summary = '', metadata = {}) {
  try {
    const actor = actorFrom(req);
    run(
      `INSERT INTO audit_logs (actor_id, actor_type, actor_email, action, entity_type, entity_id, summary, metadata, ip, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      actor.id,
      actor.type,
      actor.email,
      action,
      String(entityType || ''),
      String(entityId ?? ''),
      summary,
      JSON.stringify(metadata || {}),
      req?.ip || '',
      nowIso(),
    );
  } catch (err) {
    logger.warn('audit_write_failed', { error: err.message });
  }
}

export function auditSystem(action, entityType = '', entityId = '', summary = '', metadata = {}) {
  audit(null, action, entityType, entityId, summary, metadata);
}
