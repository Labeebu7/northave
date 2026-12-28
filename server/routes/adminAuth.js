import express from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { get, all, run } from '../db.js';
import { ApiError, badRequest, notFound, conflict, unauthorized } from '../lib/http.js';
import { parse, passwordProblem } from '../lib/validate.js';
import { rateLimit } from '../lib/rateLimit.js';
import { audit } from '../lib/audit.js';
import { nowIso, randomToken, addMs } from '../lib/util.js';
import { hashPassword, verifyPassword, createSession, destroySession, inviteTokenHash, revokeAllSessions } from '../lib/auth.js';
import { emailSchema } from './schemas.js';

export const adminAuthRouter = express.Router();

adminAuthRouter.post(
  '/login',
  rateLimit({ windowMs: 15 * 60_000, max: 10, prefix: 'adminlogin', keyFn: (req) => `${req.ip}:${String(req.body?.email || '').toLowerCase()}` }),
  (req, res) => {
    const data = parse(z.object({ email: emailSchema, password: z.string().min(1).max(200) }), req.body);
    const user = get('SELECT * FROM users WHERE email = ?', data.email);
    // Always run a hash comparison to keep timing consistent.
    const ok = user ? verifyPassword(data.password, user.password_hash) : verifyPassword(data.password, '$2b$04$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvali');
    if (!user || !ok) throw unauthorized('Email or password is incorrect.');
    if (user.status !== 'active') throw new ApiError(403, 'account_disabled', 'This account is disabled.');
    if (!['admin', 'staff'].includes(user.role)) throw unauthorized('This account does not have admin access.');
    const now = nowIso();
    run('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?', now, now, user.id);
    createSession(user.id, 'admin', req, res);
    audit({ ...req, admin: { id: user.id, email: user.email } }, 'admin.login', 'user', String(user.id), 'Administrator signed in');
    const fresh = get('SELECT id, email, name, role, role_id FROM users WHERE id = ?', user.id);
    res.json({ user: fresh, message: 'Signed in.' });
  },
);

adminAuthRouter.post('/logout', (req, res) => {
  if (req.admin) audit(req, 'admin.logout', 'user', String(req.admin.id), 'Administrator signed out');
  destroySession(req, 'admin', res);
  res.json({ ok: true });
});

adminAuthRouter.get('/me', (req, res) => {
  if (!req.admin) return res.json({ user: null });
  res.json({ user: { id: req.admin.id, email: req.admin.email, name: req.admin.name, role: req.admin.role, role_name: req.admin.role_name, permissions: req.admin.permissions } });
});

adminAuthRouter.get('/invite/:token', rateLimit({ windowMs: 15 * 60_000, max: 30, prefix: 'inviteview' }), (req, res) => {
  const token = String(req.params.token || '');
  if (token.length < 20) throw notFound('This invitation link is not valid.');
  const invite = get('SELECT * FROM staff_invites WHERE token_hash = ?', inviteTokenHash(token));
  if (!invite || invite.accepted_at || invite.expires_at <= nowIso()) throw notFound('This invitation link is invalid or has expired. Ask an administrator for a new invite.');
  const role = get('SELECT id, name, description FROM roles WHERE id = ?', invite.role_id);
  res.json({ invite: { email: invite.email, role_name: role?.name || '', role_description: role?.description || '', expires_at: invite.expires_at } });
});

adminAuthRouter.post('/accept-invite', rateLimit({ windowMs: 15 * 60_000, max: 15, prefix: 'inviteaccept' }), (req, res) => {
  const data = parse(z.object({ token: z.string().min(20).max(200), name: z.string().trim().min(2).max(120), password: z.string().min(1).max(200) }), req.body);
  const problem = passwordProblem(data.password);
  if (problem) throw new ApiError(422, 'validation_error', 'Please correct the highlighted fields.', { password: problem });
  const invite = get('SELECT * FROM staff_invites WHERE token_hash = ?', inviteTokenHash(data.token));
  if (!invite || invite.accepted_at || invite.expires_at <= nowIso()) throw notFound('This invitation link is invalid or has expired.');
  const now = nowIso();
  let existing = get('SELECT * FROM users WHERE email = ?', invite.email);
  if (existing && existing.role === 'customer') {
    // Upgrade an existing customer account to staff rather than creating a duplicate.
  } else if (existing && existing.role === 'customer' && existing.status === 'disabled') {
    throw conflict('This email belongs to a disabled account. Contact an administrator.');
  }
  if (existing) {
    if (existing.status === 'disabled') throw conflict('This email belongs to a disabled account. Contact an administrator.');
    run("UPDATE users SET password_hash = ?, name = ?, role = 'staff', role_id = ?, status = 'active', updated_at = ? WHERE id = ?", hashPassword(data.password), data.name, invite.role_id, now, existing.id);
    revokeAllSessions(existing.id);
  } else {
    const r = run(
      "INSERT INTO users (email, password_hash, name, role, role_id, status, created_at, updated_at) VALUES (?, ?, ?, 'staff', ?, 'active', ?, ?)",
      invite.email, hashPassword(data.password), data.name, invite.role_id, now, now,
    );
    existing = get('SELECT * FROM users WHERE id = ?', Number(r.lastInsertRowid));
  }
  run('UPDATE staff_invites SET accepted_at = ? WHERE id = ?', now, invite.id);
  const tempReq = { ...req, admin: { id: existing.id, email: existing.email } };
  audit(tempReq, 'admin.invite_accepted', 'user', String(existing.id), 'Staff invitation accepted');
  res.json({ ok: true, message: 'Your staff account is ready. You can sign in now.' });
});

export const adminInviteBaseUrl = () => config.appUrl;
