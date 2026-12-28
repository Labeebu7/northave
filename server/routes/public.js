import express from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { get, all, run, parseJson } from '../db.js';
import { ApiError, badRequest, notFound, conflict, parsePagination, paged } from '../lib/http.js';
import { parse } from '../lib/validate.js';
import { rateLimit } from '../lib/rateLimit.js';
import { getPublicSettings, getGroup } from '../lib/settings.js';
import { audit } from '../lib/audit.js';
import { nowIso, randomToken, randomCode, hmacHex, safeEqual, escapeHtml } from '../lib/util.js';
import { cartView, getCart, addToCart, updateCartItem, removeCartItem, clearCartItems, setCartPromo } from '../services/cart.js';
import { placeOrder, checkoutResult } from '../services/checkout.js';
import { completeTestPayment, handlePaymentWebhook } from '../services/payments.js';
import { shipOrder, markDelivered, getOrderById } from '../services/orders.js';
import { sendTicketReply } from '../services/emails.js';
import { runDueJobs } from '../services/jobs.js';
import { ensureRecurringJobs } from '../services/jobHandlers.js';
import { runReconciliation } from '../services/reconciliation.js';
import { liveness } from '../services/health.js';
import { emailSchema, addressSchema } from './schemas.js';

export const publicRouter = RouterFactory();

function RouterFactory() {
  const router = express.Router();

  /* ----------------------------- helpers ----------------------------- */

  const PRODUCT_COLUMNS = `p.id, p.slug, p.name, p.subtitle, p.description, p.category_id, p.status, p.price_cents, p.compare_at_cents,
    p.sku, p.stock, p.reserved, p.weight_grams, p.image_url, p.images, p.tags, p.is_featured, p.requires_shipping, p.is_restricted,
    p.seo_title, p.seo_description, p.created_at, p.published_at, c.slug AS category_slug, c.name AS category_name`;

  function publicProduct(row) {
    if (!row) return null;
    const available = Math.max(0, (row.stock || 0) - (row.reserved || 0));
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      subtitle: row.subtitle,
      description: row.description,
      category: row.category_slug ? { slug: row.category_slug, name: row.category_name } : null,
      category_id: row.category_id,
      price_cents: row.price_cents,
      compare_at_cents: row.compare_at_cents,
      sku: row.sku,
      available,
      in_stock: available > 0,
      low_stock: available > 0 && available <= 5,
      weight_grams: row.weight_grams,
      image_url: row.image_url,
      images: parseJson(row.images, []),
      tags: parseJson(row.tags, []),
      is_featured: !!row.is_featured,
      requires_shipping: !!row.requires_shipping,
      seo_title: row.seo_title,
      seo_description: row.seo_description,
      published_at: row.published_at,
    };
  }

  function fillPlaceholders(text) {
    const store = getGroup('store');
    const b = getGroup('business');
    const address = [b.address_line1, b.address_line2, b.city, b.region, b.postal_code, b.country].filter(Boolean).join(', ') || 'our registered business address';
    return String(text || '')
      .replaceAll('{{store_name}}', store.name)
      .replaceAll('{{support_email}}', store.support_email)
      .replaceAll('{{legal_name}}', b.legal_name || store.name)
      .replaceAll('{{business_address}}', address);
  }

  function getPublicPage(slug, { admin = false } = {}) {
    const page = admin
      ? get('SELECT * FROM pages WHERE slug = ?', slug)
      : get("SELECT * FROM pages WHERE slug = ? AND status = 'published'", slug);
    if (!page) return null;
    return { ...page, body: fillPlaceholders(page.body) };
  }

  /* ----------------------------- store ----------------------------- */

  router.get('/health', (_req, res) => {
    res.json(liveness());
  });

  router.get('/store', (_req, res) => {
    res.json(getPublicSettings());
  });

  router.get('/navigation', (_req, res) => {
    const items = all('SELECT id, location, label, url, position FROM menu_items WHERE is_active = 1 ORDER BY position, id');
    const grouped = { header: [], footer: [], footer_legal: [] };
    for (const item of items) {
      if (!grouped[item.location]) grouped[item.location] = [];
      grouped[item.location].push(item);
    }
    res.json(grouped);
  });

  router.get('/home', (_req, res) => {
    const sections = all('SELECT * FROM homepage_sections WHERE is_active = 1 ORDER BY position, id').map((s) => ({
      ...s,
      config: parseJson(s.config, {}),
    }));
    const out = sections.map((s) => {
      if (s.type === 'featured_products') {
        const limit = Math.min(12, Math.max(1, Number(s.config.limit) || 4));
        const products = all(
          `SELECT ${PRODUCT_COLUMNS} FROM products p LEFT JOIN categories c ON c.id = p.category_id
           WHERE p.status = 'active' ORDER BY p.is_featured DESC, p.published_at DESC, p.id DESC LIMIT ?`,
          limit,
        );
        return { ...s, products: products.map(publicProduct) };
      }
      if (s.type === 'category_grid') {
        const categories = all(
          `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.status = 'active') AS product_count
           FROM categories c WHERE c.is_active = 1 ORDER BY c.position, c.id`,
        );
        return { ...s, categories };
      }
      return s;
    });
    res.json({ sections: out });
  });

  router.get('/categories', (_req, res) => {
    const rows = all(
      `SELECT c.id, c.slug, c.name, c.description, c.image_url, c.position,
              (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.status = 'active') AS product_count
       FROM categories c WHERE c.is_active = 1 ORDER BY c.position, c.id`,
    );
    res.json({ items: rows });
  });

  router.get('/collections', (_req, res) => {
    const rows = all(
      `SELECT c.id, c.slug, c.name, c.description, c.image_url, c.position,
              (SELECT COUNT(*) FROM collection_products cp JOIN products p ON p.id = cp.product_id WHERE cp.collection_id = c.id AND p.status = 'active') AS product_count
       FROM collections c WHERE c.is_active = 1 ORDER BY c.position, c.id`,
    );
    res.json({ items: rows });
  });

  router.get('/collections/:slug', (req, res) => {
    const collection = get('SELECT * FROM collections WHERE slug = ? AND is_active = 1', req.params.slug);
    if (!collection) throw notFound('Collection not found');
    const products = all(
      `SELECT ${PRODUCT_COLUMNS} FROM collection_products cp JOIN products p ON p.id = cp.product_id
       LEFT JOIN categories c ON c.id = p.category_id WHERE cp.collection_id = ? AND p.status = 'active' ORDER BY p.id DESC`,
      collection.id,
    );
    res.json({ collection, products: products.map(publicProduct) });
  });

  const productQuerySchema = z.object({
    q: z.string().trim().max(100).optional().default(''),
    category: z.string().trim().max(100).optional().default(''),
    collection: z.string().trim().max(100).optional().default(''),
    featured: z.enum(['1', '0']).optional(),
    sort: z.enum(['newest', 'price_asc', 'price_desc', 'name']).optional().default('newest'),
    min_price: z.coerce.number().int().min(0).optional(),
    max_price: z.coerce.number().int().min(0).optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(48).optional().default(12),
  });

  router.get('/products', (req, res) => {
    const q = parse(productQuerySchema, req.query);
    const where = ["p.status = 'active'"];
    const params = [];
    if (q.q) {
      where.push('(p.name LIKE ? OR p.subtitle LIKE ? OR p.description LIKE ? OR p.tags LIKE ? OR p.sku LIKE ?)');
      const like = `%${q.q}%`;
      params.push(like, like, like, like, like);
    }
    if (q.category) {
      where.push('c.slug = ?');
      params.push(q.category);
    }
    if (q.collection) {
      where.push('EXISTS (SELECT 1 FROM collection_products cp JOIN collections col ON col.id = cp.collection_id WHERE cp.product_id = p.id AND col.slug = ?)');
      params.push(q.collection);
    }
    if (q.featured === '1') where.push('p.is_featured = 1');
    if (q.min_price !== undefined) {
      where.push('p.price_cents >= ?');
      params.push(q.min_price);
    }
    if (q.max_price !== undefined) {
      where.push('p.price_cents <= ?');
      params.push(q.max_price);
    }
    const orderBy = { newest: 'p.published_at DESC, p.id DESC', price_asc: 'p.price_cents ASC, p.id DESC', price_desc: 'p.price_cents DESC, p.id DESC', name: 'p.name ASC' }[q.sort];
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const total = get(`SELECT COUNT(*) AS c FROM products p LEFT JOIN categories c ON c.id = p.category_id ${whereSql}`, ...params).c;
    const rows = all(`SELECT ${PRODUCT_COLUMNS} FROM products p LEFT JOIN categories c ON c.id = p.category_id ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`, ...params, q.limit, (q.page - 1) * q.limit);
    res.json({ ...paged(rows.map(publicProduct), total, q.page, q.limit), query: q.q, sort: q.sort });
  });

  router.get('/products/:slug', (req, res) => {
    const row = get(`SELECT ${PRODUCT_COLUMNS} FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.slug = ? AND p.status = 'active'`, req.params.slug);
    if (!row) throw notFound('Product not found');
    const related = row.category_id
      ? all(`SELECT ${PRODUCT_COLUMNS} FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.status = 'active' AND p.category_id = ? AND p.id != ? ORDER BY p.is_featured DESC, p.id DESC LIMIT 4`, row.category_id, row.id)
      : [];
    const collections = all('SELECT col.slug, col.name FROM collection_products cp JOIN collections col ON col.id = cp.collection_id WHERE cp.product_id = ? AND col.is_active = 1', row.id);
    res.json({ product: publicProduct(row), related: related.map(publicProduct), collections });
  });

  router.get('/pages', (_req, res) => {
    const rows = all("SELECT slug, title, excerpt, template FROM pages WHERE status = 'published' ORDER BY title");
    res.json({ items: rows });
  });

  router.get('/pages/:slug', (req, res) => {
    const page = getPublicPage(req.params.slug);
    if (!page) throw notFound('Page not found');
    res.json({ page });
  });

  /* ----------------------------- consent & newsletter ----------------------------- */

  router.post('/consent', rateLimit({ windowMs: 60_000, max: 30, prefix: 'consent' }), (req, res) => {
    const data = parse(z.object({ type: z.enum(['cookies', 'marketing']), granted: z.boolean(), version: z.string().max(20).optional().default('1') }), req.body);
    run('INSERT INTO consent_logs (user_id, email, type, granted, version, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', req.customer?.id || null, req.customer?.email || '', data.type, data.granted ? 1 : 0, data.version, req.ip || '', nowIso());
    res.json({ ok: true });
  });

  router.post('/newsletter', rateLimit({ windowMs: 3600_000, max: 10, prefix: 'newsletter' }), async (req, res) => {
    const data = parse(z.object({ email: emailSchema, consent: z.literal(true, { errorMap: () => ({ message: 'Please tick the consent box to subscribe.' }) }) }), req.body);
    const now = nowIso();
    const existing = get('SELECT * FROM newsletter_subscribers WHERE email = ?', data.email);
    if (existing) {
      run("UPDATE newsletter_subscribers SET status = 'subscribed', consented_at = ?, unsubscribed_at = NULL, consent_text = ? WHERE id = ?", now, 'I agree to receive marketing emails. I can unsubscribe at any time.', existing.id);
    } else {
      run('INSERT INTO newsletter_subscribers (email, status, source, consent_text, token, consented_at) VALUES (?, ?, ?, ?, ?, ?)', data.email, 'subscribed', 'footer', 'I agree to receive marketing emails. I can unsubscribe at any time.', randomToken(20), now);
    }
    run('INSERT INTO consent_logs (user_id, email, type, granted, version, ip, created_at) VALUES (?, ?, ?, 1, ?, ?, ?)', req.customer?.id || null, data.email, 'marketing', 'newsletter-v1', req.ip || '', now);
    audit(req, 'newsletter.subscribed', 'newsletter', data.email, 'Newsletter subscription');
    res.json({ ok: true, message: 'You are subscribed. Welcome to the list.' });
  });

  router.get('/newsletter/unsubscribe', (req, res) => {
    const token = String(req.query.token || '');
    const sub = token ? get('SELECT * FROM newsletter_subscribers WHERE token = ?', token) : null;
    if (sub) {
      run("UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = ? WHERE id = ?", nowIso(), sub.id);
      run('INSERT INTO consent_logs (user_id, email, type, granted, version, ip, created_at) VALUES (?, ?, ?, 0, ?, ?, ?)', null, sub.email, 'marketing', 'newsletter-unsubscribe', req.ip || '', nowIso());
    }
    res.redirect(`${config.appUrl}/newsletter/unsubscribed?status=${sub ? 'ok' : 'invalid'}`);
  });

  router.post('/newsletter/unsubscribe', rateLimit({ windowMs: 60_000, max: 20, prefix: 'unsub' }), (req, res) => {
    const data = parse(z.object({ token: z.string().trim().min(10).max(100) }), req.body);
    const sub = get('SELECT * FROM newsletter_subscribers WHERE token = ?', data.token);
    if (!sub) throw notFound('This unsubscribe link is not valid.');
    run("UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = ? WHERE id = ?", nowIso(), sub.id);
    run('INSERT INTO consent_logs (user_id, email, type, granted, version, ip, created_at) VALUES (?, ?, ?, 0, ?, ?, ?)', null, sub.email, 'marketing', 'api-unsubscribe', req.ip || '', nowIso());
    res.json({ ok: true, message: 'You have been unsubscribed.' });
  });

  /* ----------------------------- cart ----------------------------- */

  const cartEstimates = (req) => ({
    country: String(req.query.country || '').toUpperCase().slice(0, 2),
    region: String(req.query.region || '').slice(0, 100),
    email: req.customer?.email || '',
  });

  router.get('/cart', (req, res) => {
    const cart = getCart(req, res);
    res.json(cartView(cart, cartEstimates(req)));
  });

  router.post('/cart/items', (req, res) => {
    const data = parse(z.object({ product_id: z.coerce.number().int().positive(), quantity: z.coerce.number().int().min(1).max(10).optional().default(1) }), req.body);
    const cart = getCart(req, res);
    addToCart(cart, data.product_id, data.quantity);
    res.status(201).json(cartView(cart, cartEstimates(req)));
  });

  router.patch('/cart/items/:id', (req, res) => {
    const data = parse(z.object({ quantity: z.coerce.number().int().min(0).max(10) }), req.body);
    const cart = getCart(req, res);
    updateCartItem(cart, req.params.id, data.quantity);
    res.json(cartView(cart, cartEstimates(req)));
  });

  router.delete('/cart/items/:id', (req, res) => {
    const cart = getCart(req, res);
    removeCartItem(cart, req.params.id);
    res.json(cartView(cart, cartEstimates(req)));
  });

  router.post('/cart/promo', (req, res) => {
    const data = parse(z.object({ code: z.string().trim().min(1).max(40) }), req.body);
    const cart = getCart(req, res);
    setCartPromo(cart, data.code);
    res.json(cartView(cart, cartEstimates(req)));
  });

  router.delete('/cart/promo', (req, res) => {
    const cart = getCart(req, res);
    setCartPromo(cart, '');
    res.json(cartView(cart, cartEstimates(req)));
  });

  router.delete('/cart', (req, res) => {
    const cart = getCart(req, res);
    clearCartItems(cart.id);
    res.json(cartView(cart, cartEstimates(req)));
  });

  /* ----------------------------- checkout ----------------------------- */

  const checkoutSchema = z.object({
    email: emailSchema,
    shipping_address: addressSchema,
    billing_address: addressSchema.optional(),
    same_billing_address: z.boolean().optional().default(true),
    shipping_method_id: z.coerce.number().int().positive().nullable().optional().default(null),
    promo_code: z.string().trim().max(40).optional().default(''),
    customer_note: z.string().trim().max(1000).optional().default(''),
    accept_terms: z.literal(true, { errorMap: () => ({ message: 'Please accept the terms and policies to place your order.' }) }),
    idempotency_key: z.string().trim().max(100).optional().default(''),
  });

  router.post('/checkout', rateLimit({ windowMs: 10 * 60_000, max: 25, prefix: 'checkout' }), async (req, res) => {
    const data = parse(checkoutSchema, req.body);
    const key = String(req.headers['idempotency-key'] || data.idempotency_key || '').trim().slice(0, 100);
    const scope = `checkout:${req.customer?.id || 0}`;
    if (key) {
      const existing = get('SELECT * FROM idempotency_keys WHERE scope = ? AND key = ?', scope, key);
      if (existing && existing.expires_at > nowIso()) {
        return res.status(existing.response_status).json(parseJson(existing.response_body, {}));
      }
    }
    const cart = getCart(req, res);
    const billing = data.billing_address && !data.same_billing_address ? data.billing_address : data.shipping_address;
    const result = await placeOrder({
      cart,
      email: data.email,
      userId: req.customer?.id || null,
      shippingAddress: data.shipping_address,
      billingAddress: billing,
      shippingMethodId: data.shipping_method_id,
      promoCode: data.promo_code,
      customerNote: data.customer_note,
      ip: req.ip || '',
      userAgent: req.headers['user-agent'] || '',
      idempotencyKey: key,
    });
    if (key) {
      const now = nowIso();
      run(
        'INSERT OR REPLACE INTO idempotency_keys (key, scope, request_hash, response_status, response_body, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        key, scope, '', 201, JSON.stringify(result), now, new Date(Date.now() + 24 * 3600_000).toISOString(),
      );
    }
    audit(req, 'checkout.order_created', 'order', result.order.order_number, `Order created at checkout (${result.payment.provider})`);
    res.status(201).json(result);
  });

  router.post('/checkout/:orderNumber/test-pay', rateLimit({ windowMs: 10 * 60_000, max: 30, prefix: 'testpay' }), async (req, res) => {
    const data = parse(z.object({ payment_ref: z.string().trim().max(120).optional().default('') }), req.body);
    const detail = await completeTestPayment(req.params.orderNumber, data.payment_ref);
    res.json(detail);
  });

  router.get('/orders/lookup', rateLimit({ windowMs: 15 * 60_000, max: 40, prefix: 'lookup' }), (req, res) => {
    const data = parse(z.object({ order_number: z.string().trim().min(4).max(40), email: emailSchema }), req.query);
    const order = getOrderById(data.order_number);
    if (!order || String(order.email).toLowerCase() !== data.email) throw notFound('We could not find an order with that number and email.');
    const items = all('SELECT name, sku, quantity, unit_price_cents, total_cents, image_url, refunded_qty, returned_qty FROM order_items WHERE order_id = ?', order.id);
    const events = all("SELECT type, to_status, message, created_at FROM order_events WHERE order_id = ? AND type NOT LIKE 'risk.%' ORDER BY id ASC", order.id);
    const shipping = parseJson(order.shipping_address, {});
    res.json({
      order: {
        order_number: order.order_number,
        email: order.email,
        status: order.status,
        status_label: order.status_label,
        payment_status: order.payment_status,
        fulfillment_status: order.fulfillment_status,
        currency: order.currency,
        subtotal_cents: order.subtotal_cents,
        discount_cents: order.discount_cents,
        shipping_cents: order.shipping_cents,
        tax_cents: order.tax_cents,
        total_cents: order.total_cents,
        refunded_cents: order.refunded_cents,
        placed_at: order.placed_at || order.created_at,
        shipped_at: order.shipped_at,
        delivered_at: order.delivered_at,
        carrier: order.carrier,
        tracking_number: order.tracking_number,
        tracking_url: order.tracking_url,
        shipping_method: order.shipping_method,
        shipping_to: { city: shipping.city || '', country: shipping.country || '', full_name: shipping.full_name || '' },
      },
      items,
      events,
    });
  });

  /* ----------------------------- support tickets ----------------------------- */

  function newTicketNumber() {
    let n = `TK-${randomCode(6)}`;
    while (get('SELECT id FROM support_tickets WHERE ticket_number = ?', n)) n = `TK-${randomCode(6)}`;
    return n;
  }

  router.post('/support/tickets', rateLimit({ windowMs: 3600_000, max: 8, prefix: 'ticket' }), async (req, res) => {
    const data = parse(
      z.object({
        name: z.string().trim().min(2, 'Enter your name.').max(120),
        email: emailSchema,
        subject: z.string().trim().min(4, 'Enter a subject.').max(160),
        category: z.enum(['order', 'product', 'return', 'billing', 'other']).optional().default('other'),
        order_number: z.string().trim().max(40).optional().default(''),
        message: z.string().trim().min(10, 'Tell us a little more (at least 10 characters).').max(4000),
      }),
      req.body,
    );
    let orderId = null;
    if (data.order_number) {
      const order = getOrderById(data.order_number);
      if (!order || String(order.email).toLowerCase() !== data.email) {
        throw badRequest('We could not find that order number for this email address. Check the details or leave the order number empty.');
      }
      orderId = order.id;
    }
    const now = nowIso();
    const number = newTicketNumber();
    const resInsert = run(
      'INSERT INTO support_tickets (ticket_number, user_id, email, name, subject, category, order_id, message, status, priority, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      number, req.customer?.id || null, data.email, data.name, data.subject, data.category, orderId, data.message, 'open', 'normal', now, now,
    );
    const ticketId = Number(resInsert.lastInsertRowid);
    run('INSERT INTO ticket_messages (ticket_id, author_type, author_id, author_name, body, is_internal, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)', ticketId, 'customer', req.customer?.id || null, data.name, data.message, now);
    const ticket = get('SELECT * FROM support_tickets WHERE id = ?', ticketId);
    sendTicketReply(ticket, `We received your request (${number}) and will reply by email. You can add more details on the support page at any time.`, false).catch(() => {});
    audit(req, 'support.ticket_created', 'ticket', number, data.subject);
    res.status(201).json({ ticket_number: number, ticket: { ticket_number: number, subject: data.subject, status: 'open', created_at: now } });
  });

  router.get('/support/tickets/:ticketNumber', rateLimit({ windowMs: 15 * 60_000, max: 40, prefix: 'ticketview' }), (req, res) => {
    const data = parse(z.object({ email: emailSchema }), req.query);
    const ticket = get('SELECT * FROM support_tickets WHERE ticket_number = ?', req.params.ticketNumber.toUpperCase());
    if (!ticket || String(ticket.email).toLowerCase() !== data.email) throw notFound('Ticket not found. Check the ticket number and email.');
    const messages = all('SELECT id, author_type, author_name, body, created_at FROM ticket_messages WHERE ticket_id = ? AND is_internal = 0 ORDER BY id ASC', ticket.id);
    res.json({ ticket: { ticket_number: ticket.ticket_number, subject: ticket.subject, category: ticket.category, status: ticket.status, created_at: ticket.created_at, updated_at: ticket.updated_at }, messages });
  });

  router.post('/support/tickets/:ticketNumber/replies', rateLimit({ windowMs: 3600_000, max: 20, prefix: 'ticketreply' }), async (req, res) => {
    const data = parse(z.object({ email: emailSchema, body: z.string().trim().min(2).max(4000) }), req.body);
    const ticket = get('SELECT * FROM support_tickets WHERE ticket_number = ?', req.params.ticketNumber.toUpperCase());
    if (!ticket || String(ticket.email).toLowerCase() !== data.email) throw notFound('Ticket not found. Check the ticket number and email.');
    if (ticket.status === 'closed') throw conflict('This ticket is closed. Please open a new request.');
    const now = nowIso();
    run('INSERT INTO ticket_messages (ticket_id, author_type, author_id, author_name, body, is_internal, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)', ticket.id, 'customer', ticket.user_id || null, ticket.name, data.body, now);
    run("UPDATE support_tickets SET status = 'open', updated_at = ? WHERE id = ?", now, ticket.id);
    res.status(201).json({ ok: true });
  });

  /* ----------------------------- webhooks ----------------------------- */

  router.post('/webhooks/payments/:provider', rateLimit({ windowMs: 60_000, max: 300, prefix: 'pwh' }), async (req, res) => {
    const rawBody = req.rawBody !== undefined ? req.rawBody : JSON.stringify(req.body || {});
    const result = await handlePaymentWebhook(req.params.provider, rawBody, req.headers);
    res.json(result);
  });

  router.post('/webhooks/suppliers/:adapter', rateLimit({ windowMs: 60_000, max: 300, prefix: 'swh' }), async (req, res) => {
    const rawBody = req.rawBody !== undefined ? req.rawBody : JSON.stringify(req.body || {});
    const signature = req.headers['x-supplier-signature'];
    const expected = hmacHex(config.supplierWebhookSecret, rawBody);
    const now = nowIso();
    if (!signature || !safeEqual(signature, expected)) {
      throw new ApiError(400, 'invalid_signature', 'Webhook signature verification failed');
    }
    const event = JSON.parse(rawBody);
    const eventId = String(event.id || '');
    if (!eventId || !event.type) throw badRequest('Webhook event needs an id and type');
    const provider = `supplier:${req.params.adapter}`;
    const existing = get('SELECT * FROM webhook_events WHERE provider = ? AND event_id = ?', provider, eventId);
    if (existing && existing.status === 'processed') return res.json({ ok: true, duplicate: true });
    let webhookId;
    if (existing) {
      run("UPDATE webhook_events SET status = 'received', payload = ?, signature_valid = 1, error = '' WHERE id = ?", rawBody.slice(0, 20000), existing.id);
      webhookId = existing.id;
    } else {
      const r = run("INSERT INTO webhook_events (provider, event_id, type, payload, signature_valid, status, received_at) VALUES (?, ?, ?, ?, 1, 'received', ?)", provider, eventId, event.type, rawBody.slice(0, 20000), now);
      webhookId = Number(r.lastInsertRowid);
    }
    try {
      const data = event.data || {};
      const order = get('SELECT * FROM orders WHERE order_number = ?', String(data.order_number || '').toUpperCase());
      if (!order) throw new Error(`Order ${data.order_number || '(none)'} not found`);
      if (event.type === 'shipment.dispatched') {
        if (['confirmed', 'processing', 'fulfilled', 'supplier_accepted'].includes(order.status)) {
          await shipOrder(order.id, { carrier: data.carrier || '', trackingNumber: data.tracking_number || '', trackingUrl: data.tracking_url || '', actorType: 'system', note: 'Supplier reported shipment dispatch' });
        } else {
          run('UPDATE orders SET carrier = COALESCE(NULLIF(?, \'\'), carrier), tracking_number = COALESCE(NULLIF(?, \'\'), tracking_number), tracking_url = COALESCE(NULLIF(?, \'\'), tracking_url), updated_at = ? WHERE id = ?', data.carrier || '', data.tracking_number || '', data.tracking_url || '', now, order.id);
        }
      } else if (event.type === 'shipment.delivered') {
        if (['shipped', 'in_transit'].includes(order.status)) markDelivered(order.id, { actorType: 'system', note: 'Supplier reported delivery' });
      } else if (event.type === 'order.failed') {
        if (['submitted_to_supplier', 'supplier_accepted', 'processing', 'confirmed'].includes(order.status)) {
          const { transitionOrder } = await import('../services/orders.js');
          transitionOrder(order, 'failed', { actorType: 'system', note: `Supplier reported a failure: ${data.reason || 'unknown reason'}` });
        }
      }
      run("UPDATE webhook_events SET status = 'processed', processed_at = ?, error = '' WHERE id = ?", nowIso(), webhookId);
      res.json({ ok: true, processed: true });
    } catch (err) {
      run("UPDATE webhook_events SET status = 'failed', processed_at = ?, error = ? WHERE id = ?", nowIso(), String(err.message).slice(0, 500), webhookId);
      throw err;
    }
  });

  /* ----------------------------- cron ----------------------------- */

  // Called by the in-process worker (local hosting) or by Vercel Cron (GET with Authorization: Bearer CRON_SECRET).
  const cronHandler = async (req, res) => {
    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const secret = String(req.headers['x-cron-secret'] || bearer || req.query.secret || '');
    if (!secret || !safeEqual(secret, config.cronSecret)) throw new ApiError(401, 'unauthorized', 'Invalid cron secret');
    ensureRecurringJobs();
    const jobs = await runDueJobs(25);
    let reconciliation = null;
    const reconcile = (req.body && req.body.reconcile) || req.query.reconcile === '1';
    if (reconcile) reconciliation = await runReconciliation();
    res.json({ ok: true, jobs, reconciliation });
  };
  router.post('/cron/run', cronHandler);
  router.get('/cron/run', cronHandler);

  return router;
}
