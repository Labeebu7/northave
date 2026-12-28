import express from 'express';
import { z } from 'zod';
import { get, all, run, tx, parseJson } from '../db.js';
import { ApiError, badRequest, notFound, conflict, unauthorized } from '../lib/http.js';
import { parse, passwordProblem } from '../lib/validate.js';
import { rateLimit } from '../lib/rateLimit.js';
import { audit } from '../lib/audit.js';
import { nowIso, randomToken, sha256, randomCode, addMs } from '../lib/util.js';
import { hashPassword, verifyPassword, createSession, destroySession, revokeAllSessions, requireCustomer } from '../lib/auth.js';
import { sendWelcome, sendPasswordResetEmail, sendCaseUpdate } from '../services/emails.js';
import { getCart, mergeCartsOnLogin } from '../services/cart.js';
import { getOrderById, getOrderDetail, serializeOrder, cancelOrder, getOrderItems } from '../services/orders.js';
import { createCase } from '../services/cases.js';
import { emailSchema, addressSchema, customerSafe, idParam } from './schemas.js';

export const authRouter = express.Router();
export const accountRouter = express.Router();

/* ==================================================================== */
/* Customer authentication                                              */
/* ==================================================================== */

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name.').max(120),
  email: emailSchema,
  password: z.string().min(1, 'Enter a password.').max(200),
  marketing_consent: z.boolean().optional().default(false),
  accept_terms: z.literal(true, { errorMap: () => ({ message: 'Please accept the terms and privacy policy.' }) }),
});

authRouter.post('/register', rateLimit({ windowMs: 3600_000, max: 15, prefix: 'register' }), async (req, res) => {
  const data = parse(registerSchema, req.body);
  const problem = passwordProblem(data.password);
  if (problem) throw new ApiError(422, 'validation_error', 'Please correct the highlighted fields.', { password: problem });
  if (get('SELECT id FROM users WHERE email = ?', data.email)) throw conflict('An account with this email already exists. Try signing in instead.');
  const now = nowIso();
  const resInsert = run(
    "INSERT INTO users (email, password_hash, name, role, status, marketing_consent, created_at, updated_at) VALUES (?, ?, ?, 'customer', 'active', ?, ?, ?)",
    data.email, hashPassword(data.password), data.name, data.marketing_consent ? 1 : 0, now, now,
  );
  const userId = Number(resInsert.lastInsertRowid);
  run('INSERT INTO consent_logs (user_id, email, type, granted, version, ip, created_at) VALUES (?, ?, ?, 1, ?, ?, ?)', userId, data.email, 'terms', 'v1', req.ip || '', now);
  if (data.marketing_consent) {
    run('INSERT INTO consent_logs (user_id, email, type, granted, version, ip, created_at) VALUES (?, ?, ?, 1, ?, ?, ?)', userId, data.email, 'marketing', 'signup-v1', req.ip || '', now);
  }
  const user = get('SELECT * FROM users WHERE id = ?', userId);
  req.customer = { ...customerSafe(user), status: 'active' };
  createSession(userId, 'customer', req, res);
  mergeCartsOnLogin(req, res);
  sendWelcome(user).catch(() => {});
  audit(req, 'customer.registered', 'user', String(userId), 'Customer account created');
  res.status(201).json({ user: customerSafe(user) });
});

authRouter.post('/login', rateLimit({ windowMs: 15 * 60_000, max: 12, prefix: 'login', keyFn: (req) => `${req.ip}:${String(req.body?.email || '').toLowerCase()}` }), (req, res) => {
  const data = parse(z.object({ email: emailSchema, password: z.string().min(1).max(200) }), req.body);
  const user = get('SELECT * FROM users WHERE email = ?', data.email);
  if (!user || !verifyPassword(data.password, user.password_hash)) throw unauthorized('Email or password is incorrect.');
  if (user.status === 'disabled') throw new ApiError(403, 'account_disabled', 'This account has been disabled. Contact support for help.');
  if (user.status !== 'active') throw unauthorized('Email or password is incorrect.');
  const now = nowIso();
  run('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?', now, now, user.id);
  const isStaff = ['admin', 'staff'].includes(user.role);
  if (isStaff) {
    // Owner and staff sign in from the normal sign-in page and go to the control centre.
    createSession(user.id, 'admin', req, res);
    audit({ ...req, admin: { id: user.id, email: user.email } }, 'admin.login', 'user', String(user.id), 'Administrator signed in');
    return res.json({ user: customerSafe({ ...user, last_login_at: now }), admin: true });
  }
  req.customer = { ...customerSafe(user), status: 'active' };
  createSession(user.id, 'customer', req, res);
  mergeCartsOnLogin(req, res);
  audit(req, 'customer.login', 'user', String(user.id), 'Customer signed in');
  return res.json({ user: customerSafe({ ...user, last_login_at: now }), admin: false });
});

authRouter.post('/logout', (req, res) => {
  destroySession(req, 'customer', res);
  res.json({ ok: true });
});

authRouter.get('/me', (req, res) => {
  if (!req.customer) return res.json({ user: null, counts: null });
  const u = req.customer;
  const counts = {
    wishlist: get('SELECT COUNT(*) AS c FROM wishlist_items WHERE user_id = ?', u.id).c,
    open_orders: get("SELECT COUNT(*) AS c FROM orders o JOIN users us ON us.id = ? WHERE o.user_id = ? AND o.status NOT IN ('completed','cancelled','refunded','returned')", u.id, u.id).c,
  };
  res.json({ user: customerSafe(u), counts });
});

authRouter.post('/forgot-password', rateLimit({ windowMs: 15 * 60_000, max: 6, prefix: 'forgot' }), async (req, res) => {
  const data = parse(z.object({ email: emailSchema }), req.body);
  const user = get("SELECT * FROM users WHERE email = ? AND status = 'active' AND role = 'customer'", data.email);
  const message = 'If an account exists for that email, a password reset link has been sent.';
  if (user) {
    const token = randomToken(32);
    const now = nowIso();
    run('INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)', sha256(token), user.id, addMs(30 * 60_000), now);
    const link = `${(await import('../config.js')).config.appUrl}/account/reset-password?token=${token}`;
    sendPasswordResetEmail(user.email, link).catch(() => {});
    audit(req, 'customer.password_reset_requested', 'user', String(user.id), 'Password reset email requested');
  }
  res.json({ ok: true, message });
});

authRouter.post('/reset-password', rateLimit({ windowMs: 15 * 60_000, max: 12, prefix: 'reset' }), (req, res) => {
  const data = parse(z.object({ token: z.string().min(20).max(200), password: z.string().min(1).max(200) }), req.body);
  const problem = passwordProblem(data.password);
  if (problem) throw new ApiError(422, 'validation_error', 'Please correct the highlighted fields.', { password: problem });
  const row = get('SELECT * FROM password_reset_tokens WHERE token_hash = ?', sha256(data.token));
  if (!row || row.used_at || row.expires_at <= nowIso()) throw badRequest('This reset link is invalid or has expired. Request a new one.');
  const user = get('SELECT * FROM users WHERE id = ?', row.user_id);
  if (!user || user.status !== 'active') throw badRequest('This reset link is invalid or has expired. Request a new one.');
  const now = nowIso();
  run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', hashPassword(data.password), now, user.id);
  run('UPDATE password_reset_tokens SET used_at = ? WHERE token_hash = ?', now, row.token_hash);
  revokeAllSessions(user.id, 'customer');
  audit(req, 'customer.password_reset', 'user', String(user.id), 'Password reset completed');
  res.json({ ok: true, message: 'Your password has been updated. You can sign in now.' });
});

/* ==================================================================== */
/* Customer account                                                     */
/* ==================================================================== */

accountRouter.use(requireCustomer);

function linkGuestOrders(user) {
  run('UPDATE orders SET user_id = ? WHERE user_id IS NULL AND LOWER(email) = LOWER(?)', user.id, user.email);
  run('UPDATE support_tickets SET user_id = ? WHERE user_id IS NULL AND LOWER(email) = LOWER(?)', user.id, user.email);
}

function ownedOrder(req, orderNumber) {
  linkGuestOrders(req.customer);
  const order = getOrderById(orderNumber);
  if (!order || order.user_id !== req.customer.id) throw notFound('Order not found');
  return order;
}

accountRouter.get('/orders', (req, res) => {
  linkGuestOrders(req.customer);
  const orders = all('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC', req.customer.id);
  const items = orders.map((o) => ({
    ...serializeOrder(o),
    items: getOrderItems(o.id).map((i) => ({ id: i.id, product_id: i.product_id, name: i.name, quantity: i.quantity, unit_price_cents: i.unit_price_cents, total_cents: i.total_cents, image_url: i.image_url })),
  }));
  res.json({ items });
});

accountRouter.get('/orders/:orderNumber', (req, res) => {
  const order = ownedOrder(req, req.params.orderNumber);
  const detail = getOrderDetail(order.id);
  detail.events = detail.events.filter((e) => !String(e.type).startsWith('risk.'));
  res.json(detail);
});

accountRouter.post('/orders/:orderNumber/cancel', (req, res) => {
  const order = ownedOrder(req, req.params.orderNumber);
  const data = parse(z.object({ reason: z.string().trim().max(500).optional().default('') }), req.body);
  if (!['pending_payment', 'payment_review'].includes(order.status)) {
    throw conflict('This order can no longer be cancelled online. Contact support and we will help.', { code: 'cannot_cancel' });
  }
  const updated = cancelOrder(order, { actorType: 'customer', actorId: req.customer.id, reason: data.reason || 'Cancelled by customer' });
  audit(req, 'order.cancelled_by_customer', 'order', order.order_number, data.reason || 'Cancelled by customer');
  res.json({ order: serializeOrder(updated) });
});

const returnSchema = z.object({
  type: z.enum(['return', 'damaged_claim', 'incorrect_claim']),
  description: z.string().trim().min(5, 'Tell us what happened.').max(2000),
  items: z
    .array(z.object({ order_item_id: z.coerce.number().int().positive(), quantity: z.coerce.number().int().min(1).max(50), reason: z.string().trim().max(300).optional().default('') }))
    .min(1, 'Choose at least one item.'),
});

accountRouter.post('/orders/:orderNumber/returns', async (req, res) => {
  const order = ownedOrder(req, req.params.orderNumber);
  const data = parse(returnSchema, req.body);
  const allowedStatuses = data.type === 'return' ? ['delivered', 'completed', 'returned'] : ['shipped', 'in_transit', 'delivered', 'completed', 'returned'];
  if (!allowedStatuses.includes(order.status)) {
    throw conflict(data.type === 'return' ? 'You can request a return after the order has been delivered.' : 'You can report a damaged or incorrect item after the order has shipped.', { code: 'order_not_eligible' });
  }
  const items = getOrderItems(order.id);
  const claimedRows = all(
    `SELECT ri.order_item_id, COALESCE(SUM(ri.quantity), 0) AS qty FROM return_items ri JOIN cases c ON c.id = ri.case_id
     WHERE c.order_id = ? AND c.status != 'rejected' GROUP BY ri.order_item_id`,
    order.id,
  );
  const claimed = Object.fromEntries(claimedRows.map((r) => [r.order_item_id, r.qty]));
  let amount = 0;
  const validItems = [];
  for (const reqItem of data.items) {
    const oi = items.find((i) => i.id === reqItem.order_item_id);
    if (!oi) throw badRequest('One of the items does not belong to this order.');
    const already = (claimed[oi.id] || 0) + oi.returned_qty;
    const maxQty = oi.quantity - already;
    if (reqItem.quantity > maxQty) {
      throw badRequest(maxQty <= 0 ? `All units of ${oi.name} are already covered by another request.` : `You can request at most ${maxQty} of ${oi.name}.`);
    }
    amount += oi.unit_price_cents * reqItem.quantity;
    validItems.push({ order_item_id: oi.id, quantity: reqItem.quantity, reason: reqItem.reason || data.description.slice(0, 100) });
  }
  const labels = { return: 'Return request', damaged_claim: 'Damaged item claim', incorrect_claim: 'Incorrect item claim' };
  const c = createCase({
    type: data.type,
    orderId: order.id,
    customerEmail: order.email,
    userId: req.customer.id,
    subject: `${labels[data.type]} for order ${order.order_number}`,
    description: data.description,
    priority: data.type === 'return' ? 'normal' : 'high',
    amountCents: amount,
    items: validItems,
    actorType: 'customer',
    actorId: req.customer.id,
  });
  sendCaseUpdate(c, `We received your ${labels[data.type].toLowerCase()} for order ${order.order_number}. Reference: ${c.case_number}. Our team will review it and reply by email.`).catch(() => {});
  audit(req, 'case.created_by_customer', 'case', c.case_number, `${labels[data.type]} for ${order.order_number}`);
  res.status(201).json({ case: { case_number: c.case_number, type: c.type, status: c.status, created_at: c.created_at } });
});

/* ----------------------------- addresses ----------------------------- */

accountRouter.get('/addresses', (req, res) => {
  res.json({ items: all('SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default_shipping DESC, id DESC', req.customer.id) });
});

accountRouter.post('/addresses', (req, res) => {
  const data = parse(addressSchema.extend({ label: z.string().trim().max(40).optional().default(''), is_default_shipping: z.boolean().optional().default(false), is_default_billing: z.boolean().optional().default(false) }), req.body);
  const count = get('SELECT COUNT(*) AS c FROM addresses WHERE user_id = ?', req.customer.id).c;
  if (count >= 20) throw conflict('You can save up to 20 addresses. Remove one first.');
  const makeDefaultShipping = data.is_default_shipping || count === 0;
  if (makeDefaultShipping) run('UPDATE addresses SET is_default_shipping = 0 WHERE user_id = ?', req.customer.id);
  if (data.is_default_billing) run('UPDATE addresses SET is_default_billing = 0 WHERE user_id = ?', req.customer.id);
  const now = nowIso();
  const r = run(
    'INSERT INTO addresses (user_id, label, full_name, line1, line2, city, region, postal_code, country, phone, is_default_shipping, is_default_billing, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    req.customer.id, data.label, data.full_name, data.line1, data.line2, data.city, data.region, data.postal_code, data.country, data.phone, makeDefaultShipping ? 1 : 0, data.is_default_billing ? 1 : 0, now,
  );
  res.status(201).json({ address: get('SELECT * FROM addresses WHERE id = ?', Number(r.lastInsertRowid)) });
});

accountRouter.put('/addresses/:id', (req, res) => {
  const id = idParam(req.params.id);
  const existing = id ? get('SELECT * FROM addresses WHERE id = ? AND user_id = ?', id, req.customer.id) : null;
  if (!existing) throw notFound('Address not found');
  const data = parse(addressSchema.extend({ label: z.string().trim().max(40).optional().default(''), is_default_shipping: z.boolean().optional().default(false), is_default_billing: z.boolean().optional().default(false) }), req.body);
  if (data.is_default_shipping) run('UPDATE addresses SET is_default_shipping = 0 WHERE user_id = ?', req.customer.id);
  if (data.is_default_billing) run('UPDATE addresses SET is_default_billing = 0 WHERE user_id = ?', req.customer.id);
  run(
    'UPDATE addresses SET label = ?, full_name = ?, line1 = ?, line2 = ?, city = ?, region = ?, postal_code = ?, country = ?, phone = ?, is_default_shipping = ?, is_default_billing = ? WHERE id = ? AND user_id = ?',
    data.label, data.full_name, data.line1, data.line2, data.city, data.region, data.postal_code, data.country, data.phone,
    data.is_default_shipping ? 1 : existing.is_default_shipping, data.is_default_billing ? 1 : existing.is_default_billing, id, req.customer.id,
  );
  res.json({ address: get('SELECT * FROM addresses WHERE id = ?', id) });
});

accountRouter.delete('/addresses/:id', (req, res) => {
  const id = idParam(req.params.id);
  const r = id ? run('DELETE FROM addresses WHERE id = ? AND user_id = ?', id, req.customer.id) : { changes: 0 };
  if (!r.changes) throw notFound('Address not found');
  res.json({ ok: true });
});

/* ----------------------------- wishlist ----------------------------- */

accountRouter.get('/wishlist', (req, res) => {
  const rows = all(
    `SELECT p.id, p.slug, p.name, p.subtitle, p.price_cents, p.compare_at_cents, p.image_url, p.stock, p.reserved, p.status, w.created_at AS added_at
     FROM wishlist_items w JOIN products p ON p.id = w.product_id WHERE w.user_id = ? ORDER BY w.created_at DESC`,
    req.customer.id,
  );
  res.json({
    items: rows.map((r) => ({
      product_id: r.id, slug: r.slug, name: r.name, subtitle: r.subtitle, price_cents: r.price_cents, compare_at_cents: r.compare_at_cents,
      image_url: r.image_url, available: Math.max(0, r.stock - r.reserved), in_stock: r.status === 'active' && r.stock - r.reserved > 0, added_at: r.added_at,
    })),
  });
});

accountRouter.post('/wishlist', (req, res) => {
  const data = parse(z.object({ product_id: z.coerce.number().int().positive() }), req.body);
  const product = get("SELECT id FROM products WHERE id = ? AND status = 'active'", data.product_id);
  if (!product) throw notFound('Product not found');
  run('INSERT OR IGNORE INTO wishlist_items (user_id, product_id, created_at) VALUES (?, ?, ?)', req.customer.id, product.id, nowIso());
  res.status(201).json({ ok: true });
});

accountRouter.delete('/wishlist/:productId', (req, res) => {
  const pid = idParam(req.params.productId);
  if (pid) run('DELETE FROM wishlist_items WHERE user_id = ? AND product_id = ?', req.customer.id, pid);
  res.json({ ok: true });
});

/* ----------------------------- profile & security ----------------------------- */

accountRouter.patch('/profile', (req, res) => {
  const data = parse(
    z.object({ name: z.string().trim().min(2).max(120).optional(), phone: z.string().trim().max(40).optional(), marketing_consent: z.boolean().optional() }),
    req.body,
  );
  const user = get('SELECT * FROM users WHERE id = ?', req.customer.id);
  const name = data.name ?? user.name;
  const phone = data.phone ?? user.phone;
  const consent = data.marketing_consent === undefined ? user.marketing_consent : data.marketing_consent ? 1 : 0;
  if (data.marketing_consent !== undefined && !!data.marketing_consent !== !!user.marketing_consent) {
    run('INSERT INTO consent_logs (user_id, email, type, granted, version, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', user.id, user.email, 'marketing', consent ? 1 : 0, 'profile', req.ip || '', nowIso());
  }
  run('UPDATE users SET name = ?, phone = ?, marketing_consent = ?, updated_at = ? WHERE id = ?', name, phone, consent, nowIso(), user.id);
  const updated = get('SELECT * FROM users WHERE id = ?', user.id);
  res.json({ user: customerSafe(updated) });
});

accountRouter.post('/password', (req, res) => {
  const data = parse(z.object({ current_password: z.string().min(1).max(200), new_password: z.string().min(1).max(200) }), req.body);
  const user = get('SELECT * FROM users WHERE id = ?', req.customer.id);
  if (!verifyPassword(data.current_password, user.password_hash)) {
    throw new ApiError(422, 'validation_error', 'Please correct the highlighted fields.', { current_password: 'Current password is incorrect.' });
  }
  const problem = passwordProblem(data.new_password);
  if (problem) throw new ApiError(422, 'validation_error', 'Please correct the highlighted fields.', { new_password: problem });
  run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', hashPassword(data.new_password), nowIso(), user.id);
  revokeAllSessions(user.id, 'customer');
  req.customer = { ...customerSafe(user), status: 'active' };
  createSession(user.id, 'customer', req, res);
  audit(req, 'customer.password_changed', 'user', String(user.id), 'Customer changed password');
  res.json({ ok: true, message: 'Password updated.' });
});

/* ----------------------------- privacy: export & delete ----------------------------- */

accountRouter.post('/data-export', (req, res) => {
  const user = get('SELECT * FROM users WHERE id = ?', req.customer.id);
  const orders = all('SELECT * FROM orders WHERE user_id = ? OR LOWER(email) = LOWER(?)', user.id, user.email).map((o) => ({
    ...serializeOrder(o),
    items: getOrderItems(o.id),
    events: all("SELECT type, from_status, to_status, message, created_at FROM order_events WHERE order_id = ? AND type NOT LIKE 'risk.%' ORDER BY id", o.id),
  }));
  const tickets = all('SELECT * FROM support_tickets WHERE user_id = ? OR LOWER(email) = LOWER(?)', user.id, user.email).map((t) => ({
    ...t,
    messages: all('SELECT author_type, author_name, body, created_at FROM ticket_messages WHERE ticket_id = ? AND is_internal = 0 ORDER BY id', t.id),
  }));
  const exportData = {
    exported_at: nowIso(),
    notice: 'This file contains the personal data we hold about you at the time of export.',
    account: { ...customerSafe(user), created_at: user.created_at, last_login_at: user.last_login_at },
    addresses: all('SELECT label, full_name, line1, line2, city, region, postal_code, country, phone FROM addresses WHERE user_id = ?', user.id),
    orders,
    wishlist: all('SELECT p.name, p.sku, w.created_at FROM wishlist_items w JOIN products p ON p.id = w.product_id WHERE w.user_id = ?', user.id),
    support_tickets: tickets,
    consents: all('SELECT type, granted, version, created_at FROM consent_logs WHERE user_id = ? OR LOWER(email) = LOWER(?) ORDER BY id', user.id, user.email),
    marketing: all('SELECT email, status, consented_at, unsubscribed_at FROM newsletter_subscribers WHERE LOWER(email) = LOWER(?)', user.email),
  };
  run("INSERT INTO data_requests (user_id, email, type, status, note, created_at, completed_at) VALUES (?, ?, 'export', 'completed', 'Data export generated.', ?, ?)", user.id, user.email, nowIso(), nowIso());
  audit(req, 'customer.data_export', 'user', String(user.id), 'Customer exported their data');
  res.setHeader('Content-Disposition', `attachment; filename="northave-data-export-${user.id}.json"`);
  res.json(exportData);
});

accountRouter.post('/delete', (req, res) => {
  const data = parse(z.object({ password: z.string().min(1).max(200), confirm: z.literal('DELETE', { errorMap: () => ({ message: 'Type DELETE to confirm.' }) }) }), req.body);
  const user = get('SELECT * FROM users WHERE id = ?', req.customer.id);
  if (!verifyPassword(data.password, user.password_hash)) {
    throw new ApiError(422, 'validation_error', 'Please correct the highlighted fields.', { password: 'Password is incorrect.' });
  }
  const oldEmail = user.email;
  const now = nowIso();
  const anonEmail = `deleted-${user.id}-${randomCode(6).toLowerCase()}@deleted.invalid`;
  tx(() => {
    run("UPDATE users SET email = ?, name = 'Deleted customer', password_hash = ?, phone = '', marketing_consent = 0, status = 'deleted', updated_at = ? WHERE id = ?", anonEmail, hashPassword(randomToken(24)), now, user.id);
    run('DELETE FROM addresses WHERE user_id = ?', user.id);
    run('DELETE FROM wishlist_items WHERE user_id = ?', user.id);
    run('DELETE FROM cart_items WHERE cart_id IN (SELECT id FROM carts WHERE user_id = ?)', user.id);
    run("UPDATE carts SET status = 'abandoned', user_id = NULL WHERE user_id = ?", user.id);
    run('UPDATE newsletter_subscribers SET email = ?, status = ?, unsubscribed_at = ? WHERE LOWER(email) = LOWER(?)', anonEmail, 'unsubscribed', now, oldEmail);
    const orderRows = all('SELECT id, order_number, shipping_address FROM orders WHERE user_id = ? OR LOWER(email) = LOWER(?)', user.id, oldEmail);
    for (const o of orderRows) {
      const addr = parseJson(o.shipping_address, {});
      run('UPDATE orders SET user_id = NULL, email = ?, shipping_address = ?, billing_address = ?, ip = ?, user_agent = ?, updated_at = ? WHERE id = ?', `redacted-${o.order_number.toLowerCase()}@deleted.invalid`, JSON.stringify({ country: addr.country || '', redacted: true }), JSON.stringify({ redacted: true }), '', '', now, o.id);
    }
    run('UPDATE cases SET user_id = NULL, customer_email = ? WHERE user_id = ? OR LOWER(customer_email) = LOWER(?)', 'redacted@deleted.invalid', user.id, oldEmail);
    run('UPDATE support_tickets SET user_id = NULL, email = ?, name = ? WHERE user_id = ? OR LOWER(email) = LOWER(?)', 'redacted@deleted.invalid', 'Deleted customer', user.id, oldEmail);
    run('UPDATE consent_logs SET user_id = NULL, email = ? WHERE user_id = ? OR LOWER(email) = LOWER(?)', 'redacted@deleted.invalid', user.id, oldEmail);
    run('DELETE FROM password_reset_tokens WHERE user_id = ?', user.id);
    run('DELETE FROM sessions WHERE user_id = ?', user.id);
    run("INSERT INTO data_requests (user_id, email, type, status, note, created_at, completed_at) VALUES (?, ?, 'deletion', 'completed', 'Account anonymised. Order records kept without personal details for accounting.', ?, ?)", user.id, 'redacted@deleted.invalid', now, now);
  });
  destroySession(req, 'customer', res);
  res.json({ ok: true, message: 'Your account has been deleted.' });
});

/* ----------------------------- account tickets ----------------------------- */

accountRouter.get('/tickets', (req, res) => {
  const items = all('SELECT ticket_number, subject, category, status, created_at, updated_at FROM support_tickets WHERE user_id = ? OR LOWER(email) = LOWER(?) ORDER BY id DESC', req.customer.id, req.customer.email);
  res.json({ items });
});

accountRouter.get('/tickets/:ticketNumber', (req, res) => {
  const ticket = get('SELECT * FROM support_tickets WHERE ticket_number = ? AND (user_id = ? OR LOWER(email) = LOWER(?))', req.params.ticketNumber.toUpperCase(), req.customer.id, req.customer.email);
  if (!ticket) throw notFound('Ticket not found');
  const messages = all('SELECT id, author_type, author_name, body, created_at FROM ticket_messages WHERE ticket_id = ? AND is_internal = 0 ORDER BY id ASC', ticket.id);
  res.json({ ticket: { ticket_number: ticket.ticket_number, subject: ticket.subject, category: ticket.category, status: ticket.status, created_at: ticket.created_at }, messages });
});

accountRouter.post('/tickets/:ticketNumber/replies', (req, res) => {
  const data = parse(z.object({ body: z.string().trim().min(2).max(4000) }), req.body);
  const ticket = get('SELECT * FROM support_tickets WHERE ticket_number = ? AND (user_id = ? OR LOWER(email) = LOWER(?))', req.params.ticketNumber.toUpperCase(), req.customer.id, req.customer.email);
  if (!ticket) throw notFound('Ticket not found');
  if (ticket.status === 'closed') throw conflict('This ticket is closed. Open a new request instead.');
  const now = nowIso();
  run('INSERT INTO ticket_messages (ticket_id, author_type, author_id, author_name, body, is_internal, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)', ticket.id, 'customer', req.customer.id, req.customer.name, data.body, now);
  run("UPDATE support_tickets SET status = 'open', updated_at = ? WHERE id = ?", now, ticket.id);
  res.status(201).json({ ok: true });
});
