import express from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { get, all, run, tx, parseJson } from '../db.js';
import { ApiError, badRequest, notFound, conflict, validationError } from '../lib/http.js';
import { parse, uniqueSlug } from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { ALL_PERMISSIONS, PERMISSION_KEYS, requirePermission, inviteTokenHash, revokeAllSessions } from '../lib/auth.js';
import { getGroup, getAllGroups, setGroup, SETTING_DEFAULTS } from '../lib/settings.js';
import { nowIso, toInt, randomToken, slugify, addMs } from '../lib/util.js';
import { listResearchSources } from '../services/research.js';
import { getAiStatus } from '../services/ai.js';
import { serializeSupplier, adapterStatus, syncSupplierInventory, SUPPLIER_ADAPTERS } from '../services/suppliers.js';
import { sendInviteEmail } from '../services/emails.js';

export const adminContentRouter = express.Router();

const IMAGE_REF = z.string().trim().max(500).refine((v) => v === '' || v.startsWith('/images/') || v.startsWith('/uploads/') || /^https?:\/\//.test(v), 'Use /images/, /uploads/ or an https:// URL.');

/* ==================================================================== */
/* Promotions                                                           */
/* ==================================================================== */

const promoSchema = z.object({
  code: z.string().trim().min(3).max(30).regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, dashes and underscores only.'),
  name: z.string().trim().max(120).optional().default(''),
  type: z.enum(['percent', 'fixed', 'free_shipping']),
  value: z.coerce.number().int().min(0).max(100_000_000).optional().default(0),
  min_subtotal_cents: z.coerce.number().int().min(0).max(100_000_000).optional().default(0),
  max_discount_cents: z.coerce.number().int().min(0).max(100_000_000).nullable().optional().default(null),
  starts_at: z.string().trim().max(40).nullable().optional().default(null),
  ends_at: z.string().trim().max(40).nullable().optional().default(null),
  usage_limit: z.coerce.number().int().min(1).max(1_000_000).nullable().optional().default(null),
  per_customer_limit: z.coerce.number().int().min(0).max(1000).optional().default(0),
  applies_to: z.object({ category_ids: z.array(z.coerce.number().int().positive()).max(100).optional().default([]), product_ids: z.array(z.coerce.number().int().positive()).max(200).optional().default([]) }).optional().default({ category_ids: [], product_ids: [] }),
  status: z.enum(['active', 'inactive']).optional().default('active'),
});

function validatePromo(data) {
  if (data.type === 'percent' && (data.value < 1 || data.value > 100)) throw validationError('Invalid promotion', { value: 'Percent must be between 1 and 100.' });
  if (data.type === 'fixed' && data.value < 1) throw validationError('Invalid promotion', { value: 'Fixed discount must be at least 1 cent.' });
  for (const key of ['starts_at', 'ends_at']) {
    if (data[key] && Number.isNaN(new Date(data[key]).getTime())) throw validationError('Invalid promotion', { [key]: 'Enter a valid date and time.' });
  }
  if (data.starts_at && data.ends_at && new Date(data.ends_at) <= new Date(data.starts_at)) throw validationError('Invalid promotion', { ends_at: 'End date must be after the start date.' });
}

adminContentRouter.get('/promotions', requirePermission('promotions:read'), (_req, res) => {
  const items = all('SELECT * FROM promotions ORDER BY id DESC').map((p) => ({ ...p, applies_to: parseJson(p.applies_to, {}) }));
  res.json({ items });
});

adminContentRouter.post('/promotions', requirePermission('promotions:write'), (req, res) => {
  const data = parse(promoSchema, req.body);
  validatePromo(data);
  const code = data.code.toUpperCase();
  if (get('SELECT id FROM promotions WHERE UPPER(code) = ?', code)) throw conflict(`Code ${code} already exists.`);
  const now = nowIso();
  const r = run(
    `INSERT INTO promotions (code, name, type, value, min_subtotal_cents, max_discount_cents, starts_at, ends_at, usage_limit, used_count, per_customer_limit, applies_to, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
    code, data.name, data.type, data.value, data.min_subtotal_cents, data.max_discount_cents, data.starts_at || null, data.ends_at || null, data.usage_limit,
    data.per_customer_limit, JSON.stringify(data.applies_to), data.status, now, now,
  );
  audit(req, 'promotion.created', 'promotion', String(r.lastInsertRowid), `Promotion ${code} created`);
  res.status(201).json({ promotion: get('SELECT * FROM promotions WHERE id = ?', Number(r.lastInsertRowid)) });
});

adminContentRouter.put('/promotions/:id', requirePermission('promotions:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM promotions WHERE id = ?', id) : null;
  if (!existing) throw notFound('Promotion not found');
  const patch = parse(promoSchema.partial(), req.body);
  const merged = { ...existing, ...patch, applies_to: patch.applies_to ?? parseJson(existing.applies_to, {}) };
  validatePromo(merged);
  const code = merged.code.toUpperCase();
  if (get('SELECT id FROM promotions WHERE UPPER(code) = ? AND id != ?', code, id)) throw conflict(`Code ${code} already exists.`);
  run(
    `UPDATE promotions SET code = ?, name = ?, type = ?, value = ?, min_subtotal_cents = ?, max_discount_cents = ?, starts_at = ?, ends_at = ?, usage_limit = ?, per_customer_limit = ?, applies_to = ?, status = ?, updated_at = ? WHERE id = ?`,
    code, merged.name, merged.type, merged.value, merged.min_subtotal_cents, merged.max_discount_cents ?? null, merged.starts_at || null, merged.ends_at || null, merged.usage_limit ?? null,
    merged.per_customer_limit, JSON.stringify(merged.applies_to), merged.status, nowIso(), id,
  );
  audit(req, 'promotion.updated', 'promotion', String(id), `Promotion ${code} updated`);
  res.json({ promotion: get('SELECT * FROM promotions WHERE id = ?', id) });
});

adminContentRouter.get('/promotions/:id/redemptions', requirePermission('promotions:read'), (req, res) => {
  const id = toInt(req.params.id);
  const items = all('SELECT r.*, o.order_number FROM promotion_redemptions r LEFT JOIN orders o ON o.id = r.order_id WHERE r.promotion_id = ? ORDER BY r.id DESC LIMIT 200', id);
  res.json({ items });
});

adminContentRouter.delete('/promotions/:id', requirePermission('promotions:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM promotions WHERE id = ?', id) : null;
  if (!existing) throw notFound('Promotion not found');
  run('DELETE FROM promotions WHERE id = ?', id);
  audit(req, 'promotion.deleted', 'promotion', String(id), `Promotion ${existing.code} deleted`);
  res.json({ deleted: true });
});

/* ==================================================================== */
/* Pages, menus, homepage                                               */
/* ==================================================================== */

const pageSchema = z.object({
  slug: z.string().trim().max(90).optional().default(''),
  title: z.string().trim().min(2).max(160),
  excerpt: z.string().trim().max(400).optional().default(''),
  body: z.string().trim().max(30000).optional().default(''),
  status: z.enum(['draft', 'published']).optional().default('draft'),
  template: z.enum(['page', 'policy']).optional().default('page'),
  show_in_footer: z.boolean().optional().default(false),
  seo_title: z.string().trim().max(70).optional().default(''),
  seo_description: z.string().trim().max(160).optional().default(''),
});

adminContentRouter.get('/pages', requirePermission('content:read'), (_req, res) => {
  res.json({ items: all('SELECT * FROM pages ORDER BY title').map((p) => ({ ...p, show_in_footer: !!p.show_in_footer })) });
});

adminContentRouter.get('/pages/:id', requirePermission('content:read'), (req, res) => {
  const id = toInt(req.params.id);
  const page = id ? get('SELECT * FROM pages WHERE id = ?', id) : null;
  if (!page) throw notFound('Page not found');
  res.json({ page });
});

adminContentRouter.post('/pages', requirePermission('content:write'), (req, res) => {
  const data = parse(pageSchema, req.body);
  const now = nowIso();
  const slug = uniqueSlug('pages', data.slug || data.title);
  const r = run(
    'INSERT INTO pages (slug, title, excerpt, body, status, template, show_in_footer, seo_title, seo_description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    slug, data.title, data.excerpt, data.body, data.status, data.template, data.show_in_footer ? 1 : 0, data.seo_title, data.seo_description, now, now,
  );
  audit(req, 'page.created', 'page', String(r.lastInsertRowid), `Page "${data.title}" created`);
  res.status(201).json({ page: get('SELECT * FROM pages WHERE id = ?', Number(r.lastInsertRowid)) });
});

adminContentRouter.put('/pages/:id', requirePermission('content:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM pages WHERE id = ?', id) : null;
  if (!existing) throw notFound('Page not found');
  const patch = parse(pageSchema.partial(), req.body);
  const merged = { ...existing, ...patch };
  const slug = patch.slug && patch.slug !== existing.slug ? uniqueSlug('pages', patch.slug, id) : existing.slug;
  run(
    'UPDATE pages SET slug = ?, title = ?, excerpt = ?, body = ?, status = ?, template = ?, show_in_footer = ?, seo_title = ?, seo_description = ?, updated_at = ? WHERE id = ?',
    slug, merged.title, merged.excerpt || '', merged.body || '', merged.status, merged.template || 'page', merged.show_in_footer ? 1 : 0, merged.seo_title || '', merged.seo_description || '', nowIso(), id,
  );
  audit(req, 'page.updated', 'page', String(id), `Page "${merged.title}" updated`);
  res.json({ page: get('SELECT * FROM pages WHERE id = ?', id) });
});

adminContentRouter.delete('/pages/:id', requirePermission('content:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM pages WHERE id = ?', id) : null;
  if (!existing) throw notFound('Page not found');
  run('DELETE FROM pages WHERE id = ?', id);
  audit(req, 'page.deleted', 'page', String(id), `Page "${existing.title}" deleted`);
  res.json({ deleted: true });
});

const menuSchema = z.object({
  location: z.enum(['header', 'footer', 'footer_legal']),
  label: z.string().trim().min(1).max(60),
  url: z.string().trim().min(1).max(300).refine((v) => v.startsWith('/') || /^https?:\/\//.test(v), 'Use a path like /shop or a full https:// link.'),
  position: z.coerce.number().int().min(0).max(999).optional().default(0),
  is_active: z.boolean().optional().default(true),
});

adminContentRouter.get('/menu-items', requirePermission('content:read'), (_req, res) => {
  res.json({ items: all('SELECT * FROM menu_items ORDER BY location, position, id').map((m) => ({ ...m, is_active: !!m.is_active })) });
});

adminContentRouter.post('/menu-items', requirePermission('content:write'), (req, res) => {
  const data = parse(menuSchema, req.body);
  const max = get('SELECT COALESCE(MAX(position), -1) AS m FROM menu_items WHERE location = ?', data.location).m;
  const r = run('INSERT INTO menu_items (location, label, url, position, is_active) VALUES (?, ?, ?, ?, ?)', data.location, data.label, data.url, data.position || max + 1, data.is_active ? 1 : 0);
  audit(req, 'menu.created', 'menu_item', String(r.lastInsertRowid), `Menu item "${data.label}" added to ${data.location}`);
  res.status(201).json({ item: get('SELECT * FROM menu_items WHERE id = ?', Number(r.lastInsertRowid)) });
});

adminContentRouter.put('/menu-items/reorder', requirePermission('content:write'), (req, res) => {
  const data = parse(z.object({ ids: z.array(z.coerce.number().int().positive()).min(1).max(100) }), req.body);
  tx(() => {
    data.ids.forEach((id, index) => run('UPDATE menu_items SET position = ? WHERE id = ?', index, id));
  });
  res.json({ ok: true });
});

adminContentRouter.put('/menu-items/:id', requirePermission('content:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM menu_items WHERE id = ?', id) : null;
  if (!existing) throw notFound('Menu item not found');
  const patch = parse(menuSchema.partial(), req.body);
  const m = { ...existing, ...patch };
  run('UPDATE menu_items SET location = ?, label = ?, url = ?, position = ?, is_active = ? WHERE id = ?', m.location, m.label, m.url, m.position, m.is_active ? 1 : 0, id);
  audit(req, 'menu.updated', 'menu_item', String(id), `Menu item "${m.label}" updated`);
  res.json({ item: get('SELECT * FROM menu_items WHERE id = ?', id) });
});

adminContentRouter.delete('/menu-items/:id', requirePermission('content:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM menu_items WHERE id = ?', id) : null;
  if (!existing) throw notFound('Menu item not found');
  run('DELETE FROM menu_items WHERE id = ?', id);
  audit(req, 'menu.deleted', 'menu_item', String(id), `Menu item "${existing.label}" deleted`);
  res.json({ deleted: true });
});

const SECTION_TYPES = ['hero', 'benefits', 'featured_products', 'category_grid', 'editorial', 'newsletter'];
const sectionSchema = z.object({
  type: z.enum(SECTION_TYPES),
  title: z.string().trim().max(160).optional().default(''),
  subtitle: z.string().trim().max(400).optional().default(''),
  body: z.string().trim().max(3000).optional().default(''),
  cta_label: z.string().trim().max(60).optional().default(''),
  cta_url: z.string().trim().max(300).refine((v) => v === '' || v.startsWith('/') || /^https?:\/\//.test(v), 'Use /path or https:// URL.').optional().default(''),
  image_url: IMAGE_REF.optional().default(''),
  config: z.record(z.any()).optional().default({}),
  position: z.coerce.number().int().min(0).max(999).optional().default(0),
  is_active: z.boolean().optional().default(true),
});

adminContentRouter.get('/homepage-sections', requirePermission('content:read'), (_req, res) => {
  res.json({
    items: all('SELECT * FROM homepage_sections ORDER BY position, id').map((s) => ({ ...s, config: parseJson(s.config, {}), is_active: !!s.is_active })),
    types: SECTION_TYPES,
  });
});

adminContentRouter.post('/homepage-sections', requirePermission('content:write'), (req, res) => {
  const data = parse(sectionSchema, req.body);
  const now = nowIso();
  const max = get('SELECT COALESCE(MAX(position), -1) AS m FROM homepage_sections').m;
  const r = run(
    'INSERT INTO homepage_sections (type, title, subtitle, body, cta_label, cta_url, image_url, config, position, is_active, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    data.type, data.title, data.subtitle, data.body, data.cta_label, data.cta_url, data.image_url, JSON.stringify(data.config), data.position || max + 1, data.is_active ? 1 : 0, now,
  );
  audit(req, 'homepage.section_created', 'homepage_section', String(r.lastInsertRowid), `Homepage section "${data.type}" added`);
  res.status(201).json({ section: get('SELECT * FROM homepage_sections WHERE id = ?', Number(r.lastInsertRowid)) });
});

adminContentRouter.put('/homepage-sections/reorder', requirePermission('content:write'), (req, res) => {
  const data = parse(z.object({ ids: z.array(z.coerce.number().int().positive()).min(1).max(50) }), req.body);
  tx(() => data.ids.forEach((id, i) => run('UPDATE homepage_sections SET position = ? WHERE id = ?', i, id)));
  res.json({ ok: true });
});

adminContentRouter.put('/homepage-sections/:id', requirePermission('content:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM homepage_sections WHERE id = ?', id) : null;
  if (!existing) throw notFound('Section not found');
  const patch = parse(sectionSchema.partial(), req.body);
  const m = { ...existing, ...patch, config: patch.config ?? parseJson(existing.config, {}) };
  run('UPDATE homepage_sections SET type = ?, title = ?, subtitle = ?, body = ?, cta_label = ?, cta_url = ?, image_url = ?, config = ?, position = ?, is_active = ?, updated_at = ? WHERE id = ?', m.type, m.title, m.subtitle, m.body, m.cta_label, m.cta_url, m.image_url, JSON.stringify(m.config || {}), m.position, m.is_active ? 1 : 0, nowIso(), id);
  audit(req, 'homepage.section_updated', 'homepage_section', String(id), `Homepage section "${m.type}" updated`);
  res.json({ section: get('SELECT * FROM homepage_sections WHERE id = ?', id) });
});

adminContentRouter.delete('/homepage-sections/:id', requirePermission('content:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM homepage_sections WHERE id = ?', id) : null;
  if (!existing) throw notFound('Section not found');
  run('DELETE FROM homepage_sections WHERE id = ?', id);
  audit(req, 'homepage.section_deleted', 'homepage_section', String(id), `Homepage section "${existing.type}" deleted`);
  res.json({ deleted: true });
});

/* ==================================================================== */
/* Settings, currencies, shipping, tax                                  */
/* ==================================================================== */

adminContentRouter.get('/settings', requirePermission('settings:read'), (_req, res) => {
  const payment = getGroup('payments');
  const ai = getAiStatus();
  res.json({
    groups: getAllGroups(),
    meta: {
      settingKeys: Object.fromEntries(Object.entries(SETTING_DEFAULTS).map(([g, obj]) => [g, Object.keys(obj)])),
      permissions: ALL_PERMISSIONS,
      providers: {
        payments: { selected: payment.provider, test_mode: payment.test_mode, stripe_key_present: !!config.stripeSecretKey, stripe_webhook_present: !!config.stripeWebhookSecret, publishable_key_present: !!(payment.stripe_publishable_key || config.stripePublishableKey) },
        email: { selected: getGroup('email').provider, resend_key_present: !!config.resendApiKey },
        ai: { ...ai, api_key_present: !!config.aiApiKey },
        suppliers: SUPPLIER_ADAPTERS.map((a) => ({ ...a, ...adapterStatus(a.id) })),
        research: listResearchSources().map((s) => ({ slug: s.slug, name: s.name, status: s.provider.status, missing_env: s.provider.missing_env })),
      },
    },
  });
});

adminContentRouter.put('/settings/:group', requirePermission('settings:write'), (req, res) => {
  const group = String(req.params.group);
  if (!Object.prototype.hasOwnProperty.call(SETTING_DEFAULTS, group)) throw notFound('Unknown settings group');
  const patch = req.body && typeof req.body === 'object' && req.body.values && typeof req.body.values === 'object' ? req.body.values : req.body;
  const saved = setGroup(group, patch, req.admin.id);
  audit(req, 'settings.updated', 'settings', group, `Settings group "${group}" updated`, { keys: Object.keys(patch || {}) });
  res.json({ group, values: saved });
});

adminContentRouter.get('/currencies', requirePermission('settings:read'), (_req, res) => {
  res.json({ items: all('SELECT * FROM currencies ORDER BY position, code').map((c) => ({ ...c, is_active: !!c.is_active })) });
});

const currencySchema = z.object({
  code: z.string().trim().toUpperCase().length(3, 'Use a 3-letter code like EUR.'),
  name: z.string().trim().min(2).max(60),
  symbol: z.string().trim().min(1).max(6),
  rate: z.coerce.number().positive().max(100000),
  is_active: z.boolean().optional().default(true),
  position: z.coerce.number().int().min(0).max(999).optional().default(0),
});

adminContentRouter.post('/currencies', requirePermission('settings:write'), (req, res) => {
  const data = parse(currencySchema, req.body);
  if (get('SELECT code FROM currencies WHERE code = ?', data.code)) throw conflict(`Currency ${data.code} already exists.`);
  run('INSERT INTO currencies (code, name, symbol, rate, is_active, position) VALUES (?, ?, ?, ?, ?, ?)', data.code, data.name, data.symbol, data.rate, data.is_active ? 1 : 0, data.position);
  audit(req, 'currency.created', 'currency', data.code, `Currency ${data.code} added`);
  res.status(201).json({ currency: get('SELECT * FROM currencies WHERE code = ?', data.code) });
});

adminContentRouter.put('/currencies/:code', requirePermission('settings:write'), (req, res) => {
  const code = String(req.params.code).toUpperCase();
  const existing = get('SELECT * FROM currencies WHERE code = ?', code);
  if (!existing) throw notFound('Currency not found');
  const patch = parse(currencySchema.partial(), req.body);
  const base = getGroup('store').base_currency;
  const m = { ...existing, ...patch };
  if (code === base && (m.rate !== 1 || !m.is_active)) throw conflict('The base currency must stay active with a rate of 1.');
  run('UPDATE currencies SET name = ?, symbol = ?, rate = ?, is_active = ?, position = ? WHERE code = ?', m.name, m.symbol, code === base ? 1 : m.rate, m.is_active ? 1 : 0, m.position, code);
  audit(req, 'currency.updated', 'currency', code, `Currency ${code} updated`);
  res.json({ currency: get('SELECT * FROM currencies WHERE code = ?', code) });
});

adminContentRouter.delete('/currencies/:code', requirePermission('settings:write'), (req, res) => {
  const code = String(req.params.code).toUpperCase();
  if (code === getGroup('store').base_currency) throw conflict('You cannot delete the base currency.');
  const existing = get('SELECT * FROM currencies WHERE code = ?', code);
  if (!existing) throw notFound('Currency not found');
  run('DELETE FROM currencies WHERE code = ?', code);
  audit(req, 'currency.deleted', 'currency', code, `Currency ${code} deleted`);
  res.json({ deleted: true });
});

const zoneSchema = z.object({
  name: z.string().trim().min(2).max(100),
  countries: z.array(z.string().trim().toUpperCase()).min(1).max(250).refine((arr) => arr.every((c) => c === '*' || /^[A-Z]{2}$/.test(c)), 'Use 2-letter country codes or * for the rest of the world.'),
  is_active: z.boolean().optional().default(true),
  position: z.coerce.number().int().min(0).max(999).optional().default(0),
});

adminContentRouter.get('/shipping/zones', requirePermission('settings:read'), (_req, res) => {
  const zones = all('SELECT * FROM shipping_zones ORDER BY position, id').map((z) => ({
    ...z,
    countries: parseJson(z.countries, []),
    is_active: !!z.is_active,
    methods: all('SELECT * FROM shipping_methods WHERE zone_id = ? ORDER BY rate_cents, id', z.id).map((m) => ({ ...m, is_active: !!m.is_active })),
  }));
  res.json({ items: zones });
});

adminContentRouter.post('/shipping/zones', requirePermission('settings:write'), (req, res) => {
  const data = parse(zoneSchema, req.body);
  const now = nowIso();
  const r = run('INSERT INTO shipping_zones (name, countries, is_active, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', data.name, JSON.stringify(data.countries), data.is_active ? 1 : 0, data.position, now, now);
  audit(req, 'shipping.zone_created', 'shipping_zone', String(r.lastInsertRowid), `Shipping zone "${data.name}" created`);
  res.status(201).json({ zone: { ...get('SELECT * FROM shipping_zones WHERE id = ?', Number(r.lastInsertRowid)), countries: data.countries } });
});

adminContentRouter.put('/shipping/zones/:id', requirePermission('settings:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM shipping_zones WHERE id = ?', id) : null;
  if (!existing) throw notFound('Shipping zone not found');
  const patch = parse(zoneSchema.partial(), req.body);
  const m = { ...existing, ...patch, countries: patch.countries ?? parseJson(existing.countries, []) };
  run('UPDATE shipping_zones SET name = ?, countries = ?, is_active = ?, position = ?, updated_at = ? WHERE id = ?', m.name, JSON.stringify(m.countries), m.is_active ? 1 : 0, m.position, nowIso(), id);
  audit(req, 'shipping.zone_updated', 'shipping_zone', String(id), `Shipping zone "${m.name}" updated`);
  res.json({ zone: { ...get('SELECT * FROM shipping_zones WHERE id = ?', id), countries: m.countries } });
});

adminContentRouter.delete('/shipping/zones/:id', requirePermission('settings:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM shipping_zones WHERE id = ?', id) : null;
  if (!existing) throw notFound('Shipping zone not found');
  run('DELETE FROM shipping_zones WHERE id = ?', id);
  audit(req, 'shipping.zone_deleted', 'shipping_zone', String(id), `Shipping zone "${existing.name}" deleted`);
  res.json({ deleted: true });
});

const methodSchema = z.object({
  zone_id: z.coerce.number().int().positive(),
  name: z.string().trim().min(2).max(100),
  code: z.string().trim().min(2).max(40).regex(/^[a-z0-9_-]+$/i, 'Use letters, numbers, dashes.'),
  description: z.string().trim().max(300).optional().default(''),
  rate_cents: z.coerce.number().int().min(0).max(10_000_000),
  free_over_cents: z.coerce.number().int().min(0).max(100_000_000).nullable().optional().default(null),
  min_days: z.coerce.number().int().min(0).max(120).optional().default(2),
  max_days: z.coerce.number().int().min(0).max(180).optional().default(5),
  is_active: z.boolean().optional().default(true),
});

adminContentRouter.post('/shipping/methods', requirePermission('settings:write'), (req, res) => {
  const data = parse(methodSchema, req.body);
  if (!get('SELECT id FROM shipping_zones WHERE id = ?', data.zone_id)) throw badRequest('Shipping zone not found.');
  if (data.max_days < data.min_days) throw validationError('Invalid shipping method', { max_days: 'Must be greater than or equal to the minimum days.' });
  const now = nowIso();
  const r = run(
    'INSERT INTO shipping_methods (zone_id, name, code, description, rate_cents, free_over_cents, min_days, max_days, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    data.zone_id, data.name, data.code, data.description, data.rate_cents, data.free_over_cents, data.min_days, data.max_days, data.is_active ? 1 : 0, now, now,
  );
  audit(req, 'shipping.method_created', 'shipping_method', String(r.lastInsertRowid), `Shipping method "${data.name}" created`);
  res.status(201).json({ method: get('SELECT * FROM shipping_methods WHERE id = ?', Number(r.lastInsertRowid)) });
});

adminContentRouter.put('/shipping/methods/:id', requirePermission('settings:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM shipping_methods WHERE id = ?', id) : null;
  if (!existing) throw notFound('Shipping method not found');
  const patch = parse(methodSchema.partial(), req.body);
  const m = { ...existing, ...patch };
  if (m.max_days < m.min_days) throw validationError('Invalid shipping method', { max_days: 'Must be greater than or equal to the minimum days.' });
  run(
    'UPDATE shipping_methods SET zone_id = ?, name = ?, code = ?, description = ?, rate_cents = ?, free_over_cents = ?, min_days = ?, max_days = ?, is_active = ?, updated_at = ? WHERE id = ?',
    m.zone_id, m.name, m.code, m.description || '', m.rate_cents, m.free_over_cents ?? null, m.min_days, m.max_days, m.is_active ? 1 : 0, nowIso(), id,
  );
  audit(req, 'shipping.method_updated', 'shipping_method', String(id), `Shipping method "${m.name}" updated`);
  res.json({ method: get('SELECT * FROM shipping_methods WHERE id = ?', id) });
});

adminContentRouter.delete('/shipping/methods/:id', requirePermission('settings:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM shipping_methods WHERE id = ?', id) : null;
  if (!existing) throw notFound('Shipping method not found');
  run('DELETE FROM shipping_methods WHERE id = ?', id);
  audit(req, 'shipping.method_deleted', 'shipping_method', String(id), `Shipping method "${existing.name}" deleted`);
  res.json({ deleted: true });
});

const taxSchema = z.object({
  name: z.string().trim().min(2).max(100),
  country: z.string().trim().toUpperCase().max(2).refine((v) => v === '*' || /^[A-Z]{2}$/.test(v), 'Use a 2-letter country code or *.'),
  region: z.string().trim().max(60).optional().default(''),
  rate_percent: z.coerce.number().min(0).max(100),
  is_active: z.boolean().optional().default(true),
});

adminContentRouter.get('/tax/rates', requirePermission('settings:read'), (_req, res) => {
  res.json({ items: all('SELECT * FROM tax_rates ORDER BY country, region, id').map((t) => ({ ...t, is_active: !!t.is_active })) });
});

adminContentRouter.post('/tax/rates', requirePermission('settings:write'), (req, res) => {
  const data = parse(taxSchema, req.body);
  const now = nowIso();
  const r = run('INSERT INTO tax_rates (name, country, region, rate_percent, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', data.name, data.country, data.region, data.rate_percent, data.is_active ? 1 : 0, now, now);
  audit(req, 'tax.rate_created', 'tax_rate', String(r.lastInsertRowid), `Tax rate "${data.name}" created`);
  res.status(201).json({ rate: get('SELECT * FROM tax_rates WHERE id = ?', Number(r.lastInsertRowid)) });
});

adminContentRouter.put('/tax/rates/:id', requirePermission('settings:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM tax_rates WHERE id = ?', id) : null;
  if (!existing) throw notFound('Tax rate not found');
  const patch = parse(taxSchema.partial(), req.body);
  const m = { ...existing, ...patch };
  run('UPDATE tax_rates SET name = ?, country = ?, region = ?, rate_percent = ?, is_active = ?, updated_at = ? WHERE id = ?', m.name, m.country, m.region || '', m.rate_percent, m.is_active ? 1 : 0, nowIso(), id);
  audit(req, 'tax.rate_updated', 'tax_rate', String(id), `Tax rate "${m.name}" updated`);
  res.json({ rate: get('SELECT * FROM tax_rates WHERE id = ?', id) });
});

adminContentRouter.delete('/tax/rates/:id', requirePermission('settings:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM tax_rates WHERE id = ?', id) : null;
  if (!existing) throw notFound('Tax rate not found');
  run('DELETE FROM tax_rates WHERE id = ?', id);
  audit(req, 'tax.rate_deleted', 'tax_rate', String(id), `Tax rate "${existing.name}" deleted`);
  res.json({ deleted: true });
});

/* ==================================================================== */
/* Suppliers                                                            */
/* ==================================================================== */

const SECRET_CONFIG_KEY = /(secret|password|api_key|apikey|token|private_key)/i;

function assertNoSecrets(config) {
  if (!config || typeof config !== 'object') return;
  for (const key of Object.keys(config)) {
    if (SECRET_CONFIG_KEY.test(key)) throw validationError('Invalid supplier configuration', { config: `"${key}" looks like a secret. Secrets belong in environment variables, not in the database.` });
  }
}

const supplierSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().max(60).optional().default(''),
  adapter: z.enum(['mock', 'manual', 'printful']),
  status: z.enum(['active', 'inactive', 'awaiting_config']).optional().default('awaiting_config'),
  config: z.record(z.any()).optional().default({}),
  lead_time_days: z.coerce.number().int().min(0).max(180).optional().default(3),
  ships_from: z.string().trim().max(120).optional().default(''),
  contact_email: z.string().trim().max(254).optional().default(''),
});

adminContentRouter.get('/suppliers', requirePermission('suppliers:read'), (_req, res) => {
  const items = all('SELECT * FROM suppliers ORDER BY id').map((s) => ({
    ...serializeSupplier(s),
    adapter_status: adapterStatus(s.adapter),
    product_count: get('SELECT COUNT(*) AS c FROM products WHERE supplier_id = ?', s.id).c,
    last_sync: get('SELECT * FROM inventory_sync_logs WHERE supplier_id = ? ORDER BY id DESC LIMIT 1', s.id) || null,
  }));
  res.json({ items, adapters: SUPPLIER_ADAPTERS.map((a) => ({ ...a, ...adapterStatus(a.id) })) });
});

adminContentRouter.post('/suppliers', requirePermission('suppliers:write'), (req, res) => {
  const data = parse(supplierSchema, req.body);
  assertNoSecrets(data.config);
  const now = nowIso();
  const slug = uniqueSlug('suppliers', data.slug || data.name);
  const r = run(
    'INSERT INTO suppliers (name, slug, adapter, status, config, lead_time_days, ships_from, contact_email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    data.name, slug, data.adapter, data.status, JSON.stringify(data.config), data.lead_time_days, data.ships_from, data.contact_email, now, now,
  );
  audit(req, 'supplier.created', 'supplier', String(r.lastInsertRowid), `Supplier "${data.name}" created (${data.adapter})`);
  res.status(201).json({ supplier: serializeSupplier(get('SELECT * FROM suppliers WHERE id = ?', Number(r.lastInsertRowid))) });
});

adminContentRouter.put('/suppliers/:id', requirePermission('suppliers:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM suppliers WHERE id = ?', id) : null;
  if (!existing) throw notFound('Supplier not found');
  const patch = parse(supplierSchema.partial(), req.body);
  if (patch.config) assertNoSecrets(patch.config);
  const m = { ...existing, ...patch, config: patch.config ? { ...parseJson(existing.config, {}), ...patch.config } : parseJson(existing.config, {}) };
  run('UPDATE suppliers SET name = ?, adapter = ?, status = ?, config = ?, lead_time_days = ?, ships_from = ?, contact_email = ?, updated_at = ? WHERE id = ?', m.name, m.adapter, m.status, JSON.stringify(m.config), m.lead_time_days, m.ships_from || '', m.contact_email || '', nowIso(), id);
  audit(req, 'supplier.updated', 'supplier', String(id), `Supplier "${m.name}" updated`);
  res.json({ supplier: serializeSupplier(get('SELECT * FROM suppliers WHERE id = ?', id)) });
});

adminContentRouter.delete('/suppliers/:id', requirePermission('suppliers:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM suppliers WHERE id = ?', id) : null;
  if (!existing) throw notFound('Supplier not found');
  run('DELETE FROM suppliers WHERE id = ?', id);
  audit(req, 'supplier.deleted', 'supplier', String(id), `Supplier "${existing.name}" deleted`);
  res.json({ deleted: true });
});

adminContentRouter.post('/suppliers/:id/test', requirePermission('suppliers:write'), async (req, res) => {
  const id = toInt(req.params.id);
  const supplier = id ? get('SELECT * FROM suppliers WHERE id = ?', id) : null;
  if (!supplier) throw notFound('Supplier not found');
  const { getSupplierAdapter } = await import('../services/suppliers.js');
  const adapter = getSupplierAdapter(supplier);
  try {
    const result = await adapter.testConnection();
    res.json({ ok: !!result.ok, message: result.message });
  } catch (err) {
    res.json({ ok: false, message: String(err.message || err) });
  }
});

adminContentRouter.post('/suppliers/:id/sync', requirePermission('suppliers:write'), async (req, res) => {
  const id = toInt(req.params.id);
  const supplier = id ? get('SELECT * FROM suppliers WHERE id = ?', id) : null;
  if (!supplier) throw notFound('Supplier not found');
  try {
    const result = await syncSupplierInventory(id, { actorId: req.admin.id });
    audit(req, 'supplier.inventory_synced', 'supplier', String(id), result.awaiting_config ? 'Inventory sync skipped (awaiting configuration)' : `Inventory synced: ${result.updated} products updated`);
    res.json(result);
  } catch (err) {
    audit(req, 'supplier.inventory_sync_failed', 'supplier', String(id), `Inventory sync failed: ${err.message}`);
    throw new ApiError(502, 'supplier_sync_failed', `Inventory sync failed: ${err.message}`);
  }
});

adminContentRouter.get('/suppliers/logs', requirePermission('suppliers:read'), (_req, res) => {
  const items = all('SELECT l.*, s.name AS supplier_name FROM inventory_sync_logs l LEFT JOIN suppliers s ON s.id = l.supplier_id ORDER BY l.id DESC LIMIT 100');
  res.json({ items });
});

/* ==================================================================== */
/* Staff, roles and invitations                                         */
/* ==================================================================== */

adminContentRouter.get('/staff', requirePermission('staff:read'), (_req, res) => {
  const items = all(
    `SELECT u.id, u.email, u.name, u.role, u.role_id, u.status, u.created_at, u.last_login_at, r.name AS role_name
     FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.role IN ('admin','staff') ORDER BY u.id`,
  ).map((u) => ({ ...u, display_role: u.role === 'admin' ? 'Administrator' : u.role_name || 'Staff' }));
  const invites = all('SELECT i.id, i.email, i.role_id, i.expires_at, i.accepted_at, i.created_at, r.name AS role_name, u.email AS invited_by_email FROM staff_invites i LEFT JOIN roles r ON r.id = i.role_id LEFT JOIN users u ON u.id = i.invited_by ORDER BY i.id DESC LIMIT 50');
  res.json({ items, invites, permissions: ALL_PERMISSIONS });
});

const roleSchema = z.object({
  name: z.string().trim().min(2).max(60).regex(/^[a-z0-9_]+$/, 'Use lowercase letters, numbers and underscores.'),
  description: z.string().trim().max(300).optional().default(''),
  permissions: z.array(z.string()).max(PERMISSION_KEYS.length + 1),
});

adminContentRouter.get('/roles', requirePermission('staff:read'), (_req, res) => {
  const items = all('SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS user_count FROM roles r ORDER BY r.id').map((r) => ({ ...r, permissions: parseJson(r.permissions, []), is_system: !!r.is_system }));
  res.json({ items, available_permissions: ALL_PERMISSIONS });
});

function cleanPermissions(permissions, requester) {
  const set = new Set(permissions);
  if (set.has('*')) {
    if (requester.role !== 'admin') throw validationError('Invalid permissions', { permissions: 'Only full administrators can grant wildcard access.' });
    return ['*'];
  }
  const invalid = [...set].filter((p) => !PERMISSION_KEYS.includes(p));
  if (invalid.length) throw validationError('Invalid permissions', { permissions: `Unknown permissions: ${invalid.join(', ')}` });
  // A staff member without staff:write must not grant permissions they do not hold.
  if (requester.role !== 'admin' && !requester.permissions.includes('*')) {
    const extra = [...set].filter((p) => !requester.permissions.includes(p));
    if (extra.length) throw validationError('Invalid permissions', { permissions: 'You cannot grant permissions you do not hold.' });
  }
  return [...set];
}

adminContentRouter.post('/roles', requirePermission('staff:write'), (req, res) => {
  const data = parse(roleSchema, req.body);
  if (get('SELECT id FROM roles WHERE name = ?', data.name)) throw conflict(`A role named "${data.name}" already exists.`);
  const permissions = cleanPermissions(data.permissions, req.admin);
  const r = run('INSERT INTO roles (name, description, permissions, is_system, created_at) VALUES (?, ?, ?, 0, ?)', data.name, data.description, JSON.stringify(permissions), nowIso());
  audit(req, 'role.created', 'role', String(r.lastInsertRowid), `Role "${data.name}" created`);
  res.status(201).json({ role: { ...get('SELECT * FROM roles WHERE id = ?', Number(r.lastInsertRowid)), permissions } });
});

adminContentRouter.put('/roles/:id', requirePermission('staff:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM roles WHERE id = ?', id) : null;
  if (!existing) throw notFound('Role not found');
  if (existing.is_system) throw conflict('System roles cannot be edited. Create a new role instead.');
  const data = parse(roleSchema.partial(), req.body);
  const permissions = data.permissions ? cleanPermissions(data.permissions, req.admin) : parseJson(existing.permissions, []);
  run('UPDATE roles SET description = ?, permissions = ? WHERE id = ?', data.description ?? existing.description, JSON.stringify(permissions), id);
  audit(req, 'role.updated', 'role', String(id), `Role "${existing.name}" updated`);
  res.json({ role: { ...get('SELECT * FROM roles WHERE id = ?', id), permissions } });
});

adminContentRouter.delete('/roles/:id', requirePermission('staff:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM roles WHERE id = ?', id) : null;
  if (!existing) throw notFound('Role not found');
  if (existing.is_system) throw conflict('System roles cannot be deleted.');
  const inUse = get('SELECT COUNT(*) AS c FROM users WHERE role_id = ?', id).c;
  if (inUse > 0) throw conflict('Move staff to another role before deleting this one.');
  run('DELETE FROM roles WHERE id = ?', id);
  audit(req, 'role.deleted', 'role', String(id), `Role "${existing.name}" deleted`);
  res.json({ deleted: true });
});

adminContentRouter.post('/invites', requirePermission('staff:write'), async (req, res) => {
  const data = parse(z.object({ email: z.string().trim().toLowerCase().email('Enter a valid email.').max(254), role_id: z.coerce.number().int().positive() }), req.body);
  const role = get('SELECT * FROM roles WHERE id = ?', data.role_id);
  if (!role) throw badRequest('Choose a valid role.');
  const existingUser = get('SELECT id, role FROM users WHERE email = ?', data.email);
  if (existingUser && ['admin', 'staff'].includes(existingUser.role)) throw conflict('This email already belongs to a staff member.');
  if (get("SELECT id FROM staff_invites WHERE email = ? AND accepted_at IS NULL AND expires_at > ?", data.email, nowIso())) {
    throw conflict('There is already a pending invitation for this email.');
  }
  const token = randomToken(32);
  const now = nowIso();
  const r = run('INSERT INTO staff_invites (email, role_id, token_hash, invited_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)', data.email, role.id, inviteTokenHash(token), req.admin.id, addMs(72 * 3600_000), now);
  const acceptUrl = `${config.appUrl}/admin/accept-invite?token=${token}`;
  await sendInviteEmail(data.email, acceptUrl, role.name, req.admin.name || req.admin.email);
  audit(req, 'staff.invited', 'staff_invite', String(r.lastInsertRowid), `Invited ${data.email} as ${role.name}`);
  res.status(201).json({
    invite: { id: Number(r.lastInsertRowid), email: data.email, role_name: role.name, expires_at: addMs(72 * 3600_000) },
    accept_url: acceptUrl,
    note: 'The invitation was sent by email. In console email mode the link is returned here so you can pass it on.',
  });
});

adminContentRouter.delete('/invites/:id', requirePermission('staff:write'), (req, res) => {
  const id = toInt(req.params.id);
  const invite = id ? get('SELECT * FROM staff_invites WHERE id = ?', id) : null;
  if (!invite) throw notFound('Invitation not found');
  if (invite.accepted_at) throw conflict('This invitation was already accepted. Manage the staff member instead.');
  run('DELETE FROM staff_invites WHERE id = ?', id);
  audit(req, 'staff.invite_revoked', 'staff_invite', String(id), `Revoked invitation for ${invite.email}`);
  res.json({ deleted: true });
});

adminContentRouter.put('/staff/:id', requirePermission('staff:write'), (req, res) => {
  const id = toInt(req.params.id);
  const target = id ? get("SELECT * FROM users WHERE id = ? AND role IN ('admin','staff')", id) : null;
  if (!target) throw notFound('Staff member not found');
  if (target.role === 'admin') throw conflict('Administrator accounts are managed on the server for safety.');
  if (target.id === req.admin.id) throw conflict('You cannot change your own role or status.');
  const data = parse(z.object({ role_id: z.coerce.number().int().positive().optional(), status: z.enum(['active', 'disabled']).optional() }), req.body);
  if (data.role_id) {
    const role = get('SELECT * FROM roles WHERE id = ?', data.role_id);
    if (!role) throw badRequest('Role not found.');
    if (role.name === 'owner' && req.admin.role !== 'admin') throw conflict('Only an administrator can assign the owner role.');
  }
  run('UPDATE users SET role_id = ?, status = ?, updated_at = ? WHERE id = ?', data.role_id ?? target.role_id, data.status ?? target.status, nowIso(), id);
  if (data.status === 'disabled') revokeAllSessions(id);
  audit(req, 'staff.updated', 'user', String(id), `Staff member ${target.email} updated`, { role_id: data.role_id, status: data.status });
  res.json({ staff: get('SELECT id, email, name, role, role_id, status, updated_at FROM users WHERE id = ?', id) });
});

/* ==================================================================== */
/* Expenses & profitability                                             */
/* ==================================================================== */

const expenseSchema = z.object({
  category: z.string().trim().min(2).max(60),
  vendor: z.string().trim().max(120).optional().default(''),
  description: z.string().trim().max(500).optional().default(''),
  amount_cents: z.coerce.number().int().min(1).max(1_000_000_000),
  currency: z.string().trim().toUpperCase().length(3).optional().default('USD'),
  incurred_on: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.'),
  status: z.enum(['planned', 'paid', 'void']).optional().default('paid'),
  reference: z.string().trim().max(120).optional().default(''),
});

adminContentRouter.get('/expenses', requirePermission('expenses:read'), (req, res) => {
  const page = Math.max(1, toInt(req.query.page, 1));
  const limit = Math.min(100, Math.max(1, toInt(req.query.limit, 25)));
  const where = ['1 = 1'];
  const params = [];
  if (req.query.category) {
    where.push('category = ?');
    params.push(String(req.query.category));
  }
  if (req.query.from) {
    where.push('incurred_on >= ?');
    params.push(String(req.query.from));
  }
  if (req.query.to) {
    where.push('incurred_on <= ?');
    params.push(String(req.query.to));
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const total = get(`SELECT COUNT(*) AS c FROM expenses ${whereSql}`, ...params).c;
  const items = all(`SELECT * FROM expenses ${whereSql} ORDER BY incurred_on DESC, id DESC LIMIT ? OFFSET ?`, ...params, limit, (page - 1) * limit);
  res.json({ items, total, page, limit });
});

adminContentRouter.post('/expenses', requirePermission('expenses:write'), (req, res) => {
  const data = parse(expenseSchema, req.body);
  const now = nowIso();
  const r = run(
    'INSERT INTO expenses (category, vendor, description, amount_cents, currency, incurred_on, status, reference, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    data.category, data.vendor, data.description, data.amount_cents, data.currency, data.incurred_on, data.status, data.reference, req.admin.id, now, now,
  );
  audit(req, 'expense.created', 'expense', String(r.lastInsertRowid), `Expense recorded: ${data.category} (${(data.amount_cents / 100).toFixed(2)} ${data.currency})`);
  res.status(201).json({ expense: get('SELECT * FROM expenses WHERE id = ?', Number(r.lastInsertRowid)) });
});

adminContentRouter.put('/expenses/:id', requirePermission('expenses:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM expenses WHERE id = ?', id) : null;
  if (!existing) throw notFound('Expense not found');
  const patch = parse(expenseSchema.partial(), req.body);
  const m = { ...existing, ...patch };
  run('UPDATE expenses SET category = ?, vendor = ?, description = ?, amount_cents = ?, currency = ?, incurred_on = ?, status = ?, reference = ?, updated_at = ? WHERE id = ?', m.category, m.vendor || '', m.description || '', m.amount_cents, m.currency, m.incurred_on, m.status, m.reference || '', nowIso(), id);
  audit(req, 'expense.updated', 'expense', String(id), `Expense updated: ${m.category}`);
  res.json({ expense: get('SELECT * FROM expenses WHERE id = ?', id) });
});

adminContentRouter.delete('/expenses/:id', requirePermission('expenses:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM expenses WHERE id = ?', id) : null;
  if (!existing) throw notFound('Expense not found');
  run('DELETE FROM expenses WHERE id = ?', id);
  audit(req, 'expense.deleted', 'expense', String(id), `Expense deleted: ${existing.category}`);
  res.json({ deleted: true });
});

adminContentRouter.get('/expenses/summary', requirePermission('expenses:read'), (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || '')) ? String(req.query.from) : new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || '')) ? String(req.query.to) : today;
  const byCategory = all("SELECT category, COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS total_cents FROM expenses WHERE status != 'void' AND incurred_on >= ? AND incurred_on <= ? GROUP BY category ORDER BY total_cents DESC", from, to);
  const expenseTotal = byCategory.reduce((s, r) => s + r.total_cents, 0);
  const paid = get(
    "SELECT COUNT(*) AS orders, COALESCE(SUM(total_cents), 0) AS gross, COALESCE(SUM(refunded_cents), 0) AS refunded FROM orders WHERE payment_status IN ('paid','partially_refunded','refunded') AND substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ?",
    from, to,
  );
  const cogs = get(
    "SELECT COALESCE(SUM(oi.cost_cents * oi.quantity), 0) AS c FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.payment_status IN ('paid','partially_refunded','refunded') AND substr(o.created_at, 1, 10) >= ? AND substr(o.created_at, 1, 10) <= ?",
    from, to,
  ).c;
  const netRevenue = paid.gross - paid.refunded;
  res.json({
    from,
    to,
    expenses_by_category: byCategory,
    expenses_total_cents: expenseTotal,
    profit_and_loss: {
      gross_revenue_cents: paid.gross,
      refunds_cents: paid.refunded,
      net_revenue_cents: netRevenue,
      cost_of_goods_cents: cogs,
      gross_margin_cents: netRevenue - cogs,
      operating_expenses_cents: expenseTotal,
      net_profit_cents: netRevenue - cogs - expenseTotal,
      paid_orders: paid.orders,
    },
    note: 'Figures use recorded order totals, refunds, product cost at time of sale and recorded expenses only.',
  });
});
