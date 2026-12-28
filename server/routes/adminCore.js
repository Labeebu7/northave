import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { config } from '../config.js';
import { get, all, run, tx, parseJson } from '../db.js';
import { ApiError, badRequest, notFound, conflict } from '../lib/http.js';
import { parse, uniqueSlug } from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { requirePermission } from '../lib/auth.js';
import { nowIso, randomToken, toInt } from '../lib/util.js';
import { adjustStock, logMovement } from '../services/inventory.js';
import { analyticsOverview } from '../services/analytics.js';
import { listAlerts } from '../services/reconciliation.js';
import { jobSummary } from '../services/jobs.js';

export const adminCoreRouter = express.Router();

/* ----------------------------- dashboard ----------------------------- */

adminCoreRouter.get('/dashboard', (req, res) => {
  const overview = analyticsOverview({ days: 30 });
  const alerts = listAlerts({ status: 'open', limit: 8 });
  res.json({
    admin: { name: req.admin.name, role_name: req.admin.role_name, permissions: req.admin.permissions },
    overview,
    alerts,
    jobs: jobSummary(),
  });
});

/* ----------------------------- uploads ----------------------------- */

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024, files: 1 },
});

function detectImage(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

adminCoreRouter.post('/uploads', requirePermission('products:write'), (req, res) => {
  upload.single('file')(req, res, async (err) => {
    try {
      if (err) throw badRequest(err.code === 'LIMIT_FILE_SIZE' ? 'Images must be 4 MB or smaller.' : 'Upload failed.');
      if (!req.file) throw badRequest('Choose an image file to upload.');
      const ext = detectImage(req.file.buffer);
      if (!ext) throw badRequest('Only JPEG, PNG and WebP images are accepted.');
      const filename = `${Date.now()}-${randomToken(4)}.${ext}`;
      let url;
      if (config.blobToken) {
        // Serverless hosting: images live in Vercel Blob, not on the local disk.
        const { put } = await import('@vercel/blob');
        const blob = await put(`uploads/${filename}`, req.file.buffer, {
          access: 'public',
          addRandomSuffix: false,
          contentType: req.file.mimetype || `image/${ext === 'jpg' ? 'jpeg' : ext}`,
          token: config.blobToken,
        });
        url = blob.url;
      } else {
        fs.mkdirSync(config.uploadsDir, { recursive: true });
        fs.writeFileSync(path.join(config.uploadsDir, filename), req.file.buffer);
        url = `/uploads/${filename}`;
      }
      audit(req, 'upload.created', 'file', filename, `Uploaded image (${Math.round(req.file.size / 1024)} KB)`);
      res.status(201).json({ url });
    } catch (e) {
      res.status(e.status || 500).json({ error: { code: e.code || 'upload_failed', message: e.message } });
    }
  });
});

/* ----------------------------- products ----------------------------- */

const imageUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === '' || v.startsWith('/images/') || v.startsWith('/uploads/') || /^https:\/\//.test(v), 'Use an uploaded image, a /images/ path or an https:// URL.');

const productSchema = z.object({
  name: z.string().trim().min(2, 'Name is required.').max(160),
  slug: z.string().trim().max(90).optional().default(''),
  subtitle: z.string().trim().max(160).optional().default(''),
  description: z.string().trim().max(8000).optional().default(''),
  category_id: z.coerce.number().int().positive().nullable().optional().default(null),
  supplier_id: z.coerce.number().int().positive().nullable().optional().default(null),
  supplier_sku: z.string().trim().max(80).optional().default(''),
  status: z.enum(['draft', 'active', 'archived']).optional().default('draft'),
  price_cents: z.coerce.number().int().min(0).max(100_000_000),
  compare_at_cents: z.coerce.number().int().min(0).max(100_000_000).nullable().optional().default(null),
  cost_cents: z.coerce.number().int().min(0).max(100_000_000).optional().default(0),
  sku: z.string().trim().min(2, 'SKU is required.').max(60).transform((v) => v.toUpperCase()),
  stock: z.coerce.number().int().min(0).max(1_000_000).optional().default(0),
  low_stock_threshold: z.coerce.number().int().min(0).max(100_000).nullable().optional().default(null),
  weight_grams: z.coerce.number().int().min(0).max(1_000_000).optional().default(0),
  image_url: imageUrl.optional().default(''),
  images: z.array(imageUrl).max(10).optional().default([]),
  tags: z.array(z.string().trim().min(1).max(30)).max(20).optional().default([]),
  is_featured: z.boolean().optional().default(false),
  requires_shipping: z.boolean().optional().default(true),
  is_restricted: z.boolean().optional().default(false),
  seo_title: z.string().trim().max(70).optional().default(''),
  seo_description: z.string().trim().max(160).optional().default(''),
});

function productRow(id) {
  return get(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug, s.name AS supplier_name, s.adapter AS supplier_adapter
     FROM products p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?`,
    id,
  );
}

function serializeAdminProduct(row) {
  if (!row) return null;
  return { ...row, images: parseJson(row.images, []), tags: parseJson(row.tags, []), is_featured: !!row.is_featured, requires_shipping: !!row.requires_shipping, is_restricted: !!row.is_restricted, available: Math.max(0, row.stock - row.reserved) };
}

function assertRefs(data) {
  if (data.category_id && !get('SELECT id FROM categories WHERE id = ?', data.category_id)) throw badRequest('Selected category does not exist.');
  if (data.supplier_id && !get('SELECT id FROM suppliers WHERE id = ?', data.supplier_id)) throw badRequest('Selected supplier does not exist.');
  if (data.compare_at_cents !== null && data.compare_at_cents !== undefined && data.compare_at_cents !== 0 && data.compare_at_cents < data.price_cents) {
    throw badRequest('Compare-at price must be higher than the selling price.');
  }
}

adminCoreRouter.get('/products', requirePermission('products:read'), (req, res) => {
  const q = String(req.query.q || '').trim();
  const status = String(req.query.status || '').trim();
  const categoryId = toInt(req.query.category_id);
  const supplierId = toInt(req.query.supplier_id);
  const lowStock = req.query.low_stock === '1';
  const page = Math.max(1, toInt(req.query.page, 1));
  const limit = Math.min(100, Math.max(1, toInt(req.query.limit, 20)));
  const where = ['1 = 1'];
  const params = [];
  if (q) {
    where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.slug LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (status) {
    where.push('p.status = ?');
    params.push(status);
  }
  if (categoryId) {
    where.push('p.category_id = ?');
    params.push(categoryId);
  }
  if (supplierId) {
    where.push('p.supplier_id = ?');
    params.push(supplierId);
  }
  if (lowStock) where.push('p.stock - p.reserved <= COALESCE(p.low_stock_threshold, 5)');
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const total = get(`SELECT COUNT(*) AS c FROM products p ${whereSql}`, ...params).c;
  const rows = all(
    `SELECT p.*, c.name AS category_name, s.name AS supplier_name FROM products p
     LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN suppliers s ON s.id = p.supplier_id
     ${whereSql} ORDER BY p.updated_at DESC, p.id DESC LIMIT ? OFFSET ?`,
    ...params, limit, (page - 1) * limit,
  );
  res.json({ items: rows.map(serializeAdminProduct), total, page, limit });
});

adminCoreRouter.get('/products/:id', requirePermission('products:read'), (req, res) => {
  const id = toInt(req.params.id);
  const product = id ? productRow(id) : null;
  if (!product) throw notFound('Product not found');
  const movements = all('SELECT * FROM inventory_movements WHERE product_id = ? ORDER BY id DESC LIMIT 30', id);
  res.json({ product: serializeAdminProduct(product), movements });
});

adminCoreRouter.post('/products', requirePermission('products:write'), (req, res) => {
  const data = parse(productSchema, req.body);
  assertRefs(data);
  if (get('SELECT id FROM products WHERE sku = ?', data.sku)) throw conflict(`SKU ${data.sku} is already used by another product.`);
  const slug = uniqueSlug('products', data.slug || data.name);
  const now = nowIso();
  const resInsert = run(
    `INSERT INTO products (slug, name, subtitle, description, category_id, supplier_id, supplier_sku, status, price_cents, compare_at_cents, cost_cents,
                           sku, stock, reserved, low_stock_threshold, weight_grams, image_url, images, tags, is_featured, requires_shipping, is_restricted,
                           seo_title, seo_description, created_at, updated_at, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    slug, data.name, data.subtitle, data.description, data.category_id, data.supplier_id, data.supplier_sku, data.status, data.price_cents,
    data.compare_at_cents, data.cost_cents, data.sku, data.stock, data.low_stock_threshold, data.weight_grams, data.image_url,
    JSON.stringify(data.images.length ? data.images : data.image_url ? [data.image_url] : []), JSON.stringify(data.tags),
    data.is_featured ? 1 : 0, data.requires_shipping ? 1 : 0, data.is_restricted ? 1 : 0, data.seo_title, data.seo_description, now, now,
    data.status === 'active' ? now : null,
  );
  const id = Number(resInsert.lastInsertRowid);
  if (data.stock > 0) logMovement(id, data.stock, 'initial', 'admin', String(req.admin.id), 'Opening stock', req.admin.id);
  audit(req, 'product.created', 'product', String(id), `Product "${data.name}" created (${data.status})`, { sku: data.sku, price_cents: data.price_cents });
  res.status(201).json({ product: serializeAdminProduct(productRow(id)) });
});

adminCoreRouter.put('/products/:id', requirePermission('products:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM products WHERE id = ?', id) : null;
  if (!existing) throw notFound('Product not found');
  const patch = parse(productSchema.partial(), req.body);
  const merged = { ...existing, ...patch };
  delete merged.stock; // stock changes go through inventory adjustments
  if (merged.images && !Array.isArray(merged.images)) merged.images = parseJson(merged.images, []);
  assertRefs(merged);
  if (merged.sku !== existing.sku && get('SELECT id FROM products WHERE sku = ? AND id != ?', merged.sku, id)) {
    throw conflict(`SKU ${merged.sku} is already used by another product.`);
  }
  let slug = existing.slug;
  if (patch.slug !== undefined && patch.slug !== '' && patch.slug !== existing.slug) slug = uniqueSlug('products', patch.slug, id);
  else if (patch.name && !patch.slug && existing.slug === '') slug = uniqueSlug('products', patch.name, id);
  const now = nowIso();
  const publishedAt = merged.status === 'active' ? existing.published_at || now : existing.published_at;
  run(
    `UPDATE products SET slug = ?, name = ?, subtitle = ?, description = ?, category_id = ?, supplier_id = ?, supplier_sku = ?, status = ?, price_cents = ?,
       compare_at_cents = ?, cost_cents = ?, sku = ?, low_stock_threshold = ?, weight_grams = ?, image_url = ?, images = ?, tags = ?, is_featured = ?,
       requires_shipping = ?, is_restricted = ?, seo_title = ?, seo_description = ?, published_at = ?, updated_at = ? WHERE id = ?`,
    slug, merged.name, merged.subtitle || '', merged.description || '', merged.category_id, merged.supplier_id, merged.supplier_sku || '', merged.status,
    merged.price_cents, merged.compare_at_cents ?? null, merged.cost_cents, merged.sku, merged.low_stock_threshold ?? null, merged.weight_grams || 0,
    merged.image_url || '', JSON.stringify(Array.isArray(merged.images) ? merged.images : []), JSON.stringify(Array.isArray(merged.tags) ? merged.tags : []),
    merged.is_featured ? 1 : 0, merged.requires_shipping ? 1 : 0, merged.is_restricted ? 1 : 0, merged.seo_title || '', merged.seo_description || '',
    publishedAt, now, id,
  );
  audit(req, 'product.updated', 'product', String(id), `Product "${merged.name}" updated`, { fields: Object.keys(patch) });
  res.json({ product: serializeAdminProduct(productRow(id)) });
});

adminCoreRouter.delete('/products/:id', requirePermission('products:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM products WHERE id = ?', id) : null;
  if (!existing) throw notFound('Product not found');
  const referenced = get('SELECT COUNT(*) AS c FROM order_items WHERE product_id = ?', id).c;
  if (referenced > 0 || existing.reserved > 0) {
    run("UPDATE products SET status = 'archived', updated_at = ? WHERE id = ?", nowIso(), id);
    audit(req, 'product.archived', 'product', String(id), `Product "${existing.name}" archived (referenced by orders)`);
    return res.json({ archived: true, message: 'This product is referenced by orders or reservations, so it was archived instead of deleted.' });
  }
  run('DELETE FROM products WHERE id = ?', id);
  audit(req, 'product.deleted', 'product', String(id), `Product "${existing.name}" deleted`, { sku: existing.sku });
  res.json({ deleted: true });
});

adminCoreRouter.post('/products/:id/adjust-stock', requirePermission('products:write'), (req, res) => {
  const id = toInt(req.params.id);
  const data = parse(z.object({ delta: z.coerce.number().int().min(-1_000_000).max(1_000_000), note: z.string().trim().max(300).optional().default('') }), req.body);
  if (!id) throw badRequest('Invalid product id');
  if (data.delta === 0) throw badRequest('Enter a non-zero adjustment.');
  const updated = adjustStock(id, data.delta, { note: data.note, actorId: req.admin.id });
  audit(req, 'product.stock_adjusted', 'product', String(id), `Stock adjusted by ${data.delta > 0 ? '+' : ''}${data.delta}`, { note: data.note });
  res.json({ product: serializeAdminProduct(productRow(id)), stock: updated.stock, reserved: updated.reserved });
});

/* ----------------------------- categories ----------------------------- */

const categorySchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z.string().trim().max(90).optional().default(''),
  description: z.string().trim().max(2000).optional().default(''),
  image_url: imageUrl.optional().default(''),
  position: z.coerce.number().int().min(0).max(9999).optional().default(0),
  is_active: z.boolean().optional().default(true),
  seo_title: z.string().trim().max(70).optional().default(''),
  seo_description: z.string().trim().max(160).optional().default(''),
});

adminCoreRouter.get('/categories', requirePermission('products:read'), (_req, res) => {
  const items = all('SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS product_count FROM categories c ORDER BY c.position, c.id').map((c) => ({ ...c, is_active: !!c.is_active }));
  res.json({ items });
});

adminCoreRouter.post('/categories', requirePermission('products:write'), (req, res) => {
  const data = parse(categorySchema, req.body);
  const now = nowIso();
  const slug = uniqueSlug('categories', data.slug || data.name);
  const r = run('INSERT INTO categories (slug, name, description, image_url, position, is_active, seo_title, seo_description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', slug, data.name, data.description, data.image_url, data.position, data.is_active ? 1 : 0, data.seo_title, data.seo_description, now, now);
  audit(req, 'category.created', 'category', String(r.lastInsertRowid), `Category "${data.name}" created`);
  res.status(201).json({ category: get('SELECT * FROM categories WHERE id = ?', Number(r.lastInsertRowid)) });
});

adminCoreRouter.put('/categories/:id', requirePermission('products:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM categories WHERE id = ?', id) : null;
  if (!existing) throw notFound('Category not found');
  const patch = parse(categorySchema.partial(), req.body);
  const merged = { ...existing, ...patch };
  const slug = patch.slug ? uniqueSlug('categories', patch.slug, id) : existing.slug;
  run('UPDATE categories SET slug = ?, name = ?, description = ?, image_url = ?, position = ?, is_active = ?, seo_title = ?, seo_description = ?, updated_at = ? WHERE id = ?', slug, merged.name, merged.description || '', merged.image_url || '', merged.position, merged.is_active ? 1 : 0, merged.seo_title || '', merged.seo_description || '', nowIso(), id);
  audit(req, 'category.updated', 'category', String(id), `Category "${merged.name}" updated`);
  res.json({ category: get('SELECT * FROM categories WHERE id = ?', id) });
});

adminCoreRouter.delete('/categories/:id', requirePermission('products:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM categories WHERE id = ?', id) : null;
  if (!existing) throw notFound('Category not found');
  run('DELETE FROM categories WHERE id = ?', id);
  audit(req, 'category.deleted', 'category', String(id), `Category "${existing.name}" deleted`);
  res.json({ deleted: true });
});

/* ----------------------------- collections ----------------------------- */

const collectionSchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z.string().trim().max(90).optional().default(''),
  description: z.string().trim().max(2000).optional().default(''),
  image_url: imageUrl.optional().default(''),
  position: z.coerce.number().int().min(0).max(9999).optional().default(0),
  is_active: z.boolean().optional().default(true),
});

adminCoreRouter.get('/collections', requirePermission('products:read'), (_req, res) => {
  const items = all(
    `SELECT c.*, (SELECT COUNT(*) FROM collection_products cp WHERE cp.collection_id = c.id) AS product_count
     FROM collections c ORDER BY c.position, c.id`,
  ).map((c) => ({ ...c, is_active: !!c.is_active }));
  res.json({ items });
});

adminCoreRouter.get('/collections/:id', requirePermission('products:read'), (req, res) => {
  const id = toInt(req.params.id);
  const collection = id ? get('SELECT * FROM collections WHERE id = ?', id) : null;
  if (!collection) throw notFound('Collection not found');
  const products = all('SELECT p.id, p.name, p.sku, p.price_cents, p.status, p.image_url FROM collection_products cp JOIN products p ON p.id = cp.product_id WHERE cp.collection_id = ? ORDER BY p.name', id);
  res.json({ collection, products });
});

adminCoreRouter.post('/collections', requirePermission('products:write'), (req, res) => {
  const data = parse(collectionSchema, req.body);
  const now = nowIso();
  const slug = uniqueSlug('collections', data.slug || data.name);
  const r = run('INSERT INTO collections (slug, name, description, image_url, position, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', slug, data.name, data.description, data.image_url, data.position, data.is_active ? 1 : 0, now, now);
  audit(req, 'collection.created', 'collection', String(r.lastInsertRowid), `Collection "${data.name}" created`);
  res.status(201).json({ collection: get('SELECT * FROM collections WHERE id = ?', Number(r.lastInsertRowid)) });
});

adminCoreRouter.put('/collections/:id', requirePermission('products:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM collections WHERE id = ?', id) : null;
  if (!existing) throw notFound('Collection not found');
  const patch = parse(collectionSchema.partial(), req.body);
  const merged = { ...existing, ...patch };
  const slug = patch.slug ? uniqueSlug('collections', patch.slug, id) : existing.slug;
  run('UPDATE collections SET slug = ?, name = ?, description = ?, image_url = ?, position = ?, is_active = ?, updated_at = ? WHERE id = ?', slug, merged.name, merged.description || '', merged.image_url || '', merged.position, merged.is_active ? 1 : 0, nowIso(), id);
  audit(req, 'collection.updated', 'collection', String(id), `Collection "${merged.name}" updated`);
  res.json({ collection: get('SELECT * FROM collections WHERE id = ?', id) });
});

adminCoreRouter.put('/collections/:id/products', requirePermission('products:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM collections WHERE id = ?', id) : null;
  if (!existing) throw notFound('Collection not found');
  const data = parse(z.object({ product_ids: z.array(z.coerce.number().int().positive()).max(200) }), req.body);
  tx(() => {
    run('DELETE FROM collection_products WHERE collection_id = ?', id);
    for (const pid of new Set(data.product_ids)) {
      if (get('SELECT id FROM products WHERE id = ?', pid)) run('INSERT OR IGNORE INTO collection_products (collection_id, product_id) VALUES (?, ?)', id, pid);
    }
  });
  audit(req, 'collection.products_updated', 'collection', String(id), `Collection "${existing.name}" products updated (${data.product_ids.length})`);
  res.json({ ok: true });
});

adminCoreRouter.delete('/collections/:id', requirePermission('products:write'), (req, res) => {
  const id = toInt(req.params.id);
  const existing = id ? get('SELECT * FROM collections WHERE id = ?', id) : null;
  if (!existing) throw notFound('Collection not found');
  run('DELETE FROM collections WHERE id = ?', id);
  audit(req, 'collection.deleted', 'collection', String(id), `Collection "${existing.name}" deleted`);
  res.json({ deleted: true });
});
