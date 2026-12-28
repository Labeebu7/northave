import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { get, run, parseJson } from '../db.js';
import { nowIso, randomToken, sha256, addMs } from './util.js';
import { unauthorized, forbidden } from './http.js';
import { getGroup } from './settings.js';

export const ALL_PERMISSIONS = [
  { key: 'products:read', label: 'View products' },
  { key: 'products:write', label: 'Create and edit products' },
  { key: 'orders:read', label: 'View orders' },
  { key: 'orders:write', label: 'Manage orders, shipments and refunds' },
  { key: 'customers:read', label: 'View customers' },
  { key: 'customers:write', label: 'Edit customers' },
  { key: 'suppliers:read', label: 'View suppliers' },
  { key: 'suppliers:write', label: 'Manage suppliers and sync' },
  { key: 'promotions:read', label: 'View promotions' },
  { key: 'promotions:write', label: 'Manage promotions' },
  { key: 'content:read', label: 'View store content' },
  { key: 'content:write', label: 'Edit pages, menus and homepage' },
  { key: 'settings:read', label: 'View settings' },
  { key: 'settings:write', label: 'Change store settings' },
  { key: 'staff:read', label: 'View staff and roles' },
  { key: 'staff:write', label: 'Manage staff, roles and invitations' },
  { key: 'ops:read', label: 'View business cases' },
  { key: 'ops:write', label: 'Manage business cases and refunds' },
  { key: 'expenses:read', label: 'View expenses' },
  { key: 'expenses:write', label: 'Manage expenses' },
  { key: 'analytics:read', label: 'View analytics' },
  { key: 'ai:read', label: 'View AI systems' },
  { key: 'ai:write', label: 'Run AI tools' },
  { key: 'system:read', label: 'View system health and jobs' },
  { key: 'system:write', label: 'Run jobs, reconciliation and backups' },
  { key: 'security:read', label: 'View audit and security logs' },
];
export const PERMISSION_KEYS = ALL_PERMISSIONS.map((p) => p.key);

const COOKIE_CUSTOMER = 'nh_sid';
const COOKIE_ADMIN = 'nh_admin_sid';
const MAX_COOKIE_AGE = 400 * 24 * 3600 * 1000; // cookie lives long; server expiry is authoritative

const BCRYPT_ROUNDS = config.isTest ? 4 : 12;

export function hashPassword(password) {
  return bcrypt.hashSync(String(password), BCRYPT_ROUNDS);
}

export function verifyPassword(password, hash) {
  try {
    return bcrypt.compareSync(String(password), String(hash || ''));
  } catch {
    return false;
  }
}

function cookieName(kind) {
  return kind === 'admin' ? COOKIE_ADMIN : COOKIE_CUSTOMER;
}

export function createSession(userId, kind, req, res) {
  const security = getGroup('security');
  const hours = kind === 'admin' ? Number(security.admin_session_hours) || 8 : (Number(security.customer_session_days) || 30) * 24;
  const token = randomToken(32);
  const tokenHash = sha256(token);
  const expiresAt = addMs(Math.max(1, hours) * 3600 * 1000);
  run(
    'INSERT INTO sessions (token_hash, user_id, kind, expires_at, created_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)',
    tokenHash,
    userId,
    kind,
    expiresAt,
    nowIso(),
    String(req.ip || '').slice(0, 100),
    String(req.headers['user-agent'] || '').slice(0, 300),
  );
  res.cookie(cookieName(kind), token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    path: '/',
    maxAge: MAX_COOKIE_AGE,
  });
  return { tokenHash, expiresAt };
}

function readToken(req, kind) {
  const cookies = req.cookies || {};
  return cookies[cookieName(kind)] || '';
}

export function destroySession(req, kind, res) {
  const token = readToken(req, kind);
  if (token) {
    run('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL', nowIso(), sha256(token));
  }
  res.clearCookie(cookieName(kind), { path: '/' });
}

export function revokeAllSessions(userId, kind = null) {
  if (kind) {
    run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND kind = ? AND revoked_at IS NULL', nowIso(), userId, kind);
  } else {
    run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso(), userId);
  }
}

function sessionUser(req, kind) {
  const token = readToken(req, kind);
  if (!token) return null;
  const tokenHash = sha256(token);
  const row = get(
    `SELECT s.token_hash, s.expires_at, s.revoked_at, u.id AS user_id, u.email, u.name, u.role, u.role_id,
            u.status, u.phone, u.marketing_consent, u.created_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.kind = ?`,
    tokenHash,
    kind,
  );
  if (!row || row.revoked_at) return null;
  if (row.user_id === null || row.email === undefined) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) return null;
  if (row.status !== 'active') return null;
  const user = {
    id: row.user_id,
    email: row.email,
    name: row.name,
    role: row.role,
    role_id: row.role_id,
    status: row.status,
    phone: row.phone,
    marketing_consent: !!row.marketing_consent,
    created_at: row.created_at,
    session_hash: row.token_hash,
  };
  if (kind === 'admin') {
    if (!['admin', 'staff'].includes(row.role)) return null;
    let permissions = [];
    let roleName = row.role;
    if (row.role === 'admin') {
      permissions = ['*'];
      roleName = 'Administrator';
    }
    if (row.role_id) {
      const role = get('SELECT name, permissions FROM roles WHERE id = ?', row.role_id);
      if (role) {
        roleName = role.name;
        const perms = parseJson(role.permissions, []);
        if (row.role === 'admin' || perms.includes('*')) permissions = ['*'];
        else permissions = Array.from(new Set(perms));
      }
    }
    user.permissions = permissions;
    user.role_name = roleName;
  }
  return user;
}

/** Middleware: attach req.customer and req.admin when valid session cookies exist. */
export function attachAuth(req, _res, next) {
  req.customer = sessionUser(req, 'customer');
  req.admin = sessionUser(req, 'admin');
  next();
}

export function requireCustomer(req, _res, next) {
  if (!req.customer || req.customer.status !== 'active') return next(unauthorized('Please sign in to continue.'));
  return next();
}

export function requireAdmin(req, _res, next) {
  if (!req.admin) return next(unauthorized('Administrator sign-in required.'));
  return next();
}

export function hasPermission(admin, permission) {
  if (!admin) return false;
  return admin.permissions.includes('*') || admin.permissions.includes(permission);
}

export function requirePermission(permission) {
  return (req, _res, next) => {
    if (!req.admin) return next(unauthorized('Administrator sign-in required.'));
    if (!hasPermission(req.admin, permission)) return next(forbidden('Your role does not allow this action.'));
    return next();
  };
}

export function inviteTokenHash(token) {
  return sha256(`${config.invitePepper}:${token}`);
}

export function cleanupExpiredSessions() {
  const now = nowIso();
  const res = run('DELETE FROM sessions WHERE expires_at < ?', new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString());
  run('DELETE FROM password_reset_tokens WHERE expires_at < ?', now);
  return res.changes;
}
