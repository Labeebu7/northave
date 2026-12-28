import { config } from '../config.js';
import { get, all, run } from '../db.js';
import { badRequest, notFound, conflict } from '../lib/http.js';
import { uuid, nowIso } from '../lib/util.js';
import { calculateTotals, evaluatePromotion } from './pricing.js';
import { getGroup } from '../lib/settings.js';

const CART_COOKIE = 'nh_cart';
export const MAX_QTY_PER_LINE = 10;

/** Get the current cart from the cookie, creating one when needed. */
export function getCart(req, res, { create = true } = {}) {
  const id = req.cookies?.[CART_COOKIE];
  let cart = id ? get('SELECT * FROM carts WHERE id = ?', id) : null;
  if (cart && cart.status !== 'open') cart = null;
  if (cart && req.customer && !cart.user_id) {
    run('UPDATE carts SET user_id = ?, updated_at = ? WHERE id = ?', req.customer.id, nowIso(), cart.id);
    cart.user_id = req.customer.id;
  }
  if (!cart && create) {
    const newId = uuid();
    const now = nowIso();
    run('INSERT INTO carts (id, user_id, created_at, updated_at) VALUES (?, ?, ?, ?)', newId, req.customer?.id || null, now, now);
    res.cookie(CART_COOKIE, newId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProd,
      path: '/',
      maxAge: 30 * 24 * 3600 * 1000,
    });
    cart = get('SELECT * FROM carts WHERE id = ?', newId);
  }
  return cart;
}

export function cartItems(cartId) {
  return all(
    `SELECT ci.id AS item_id, ci.quantity, ci.created_at AS added_at, ci.unit_price_cents AS stored_price_cents,
            p.id AS product_id, p.slug, p.name, p.sku, p.image_url, p.price_cents, p.compare_at_cents,
            p.stock, p.reserved, p.status, p.category_id, p.supplier_id, p.cost_cents, p.is_restricted,
            p.weight_grams, c.name AS category_name, c.slug AS category_slug
     FROM cart_items ci
     JOIN products p ON p.id = ci.product_id
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE ci.cart_id = ? ORDER BY ci.id`,
    cartId,
  );
}

function cleanQty(quantity) {
  const qty = Math.trunc(Number(quantity));
  if (!Number.isInteger(qty)) throw badRequest('Enter a whole number quantity.');
  return qty;
}

export function addToCart(cart, productId, quantity = 1) {
  const qty = cleanQty(quantity);
  if (qty < 1 || qty > MAX_QTY_PER_LINE) throw badRequest(`Choose between 1 and ${MAX_QTY_PER_LINE} units.`);
  const product = get('SELECT * FROM products WHERE id = ?', productId);
  if (!product || product.status !== 'active') throw notFound('This product is not available.');
  if (product.is_restricted) throw conflict('This product is restricted and cannot be purchased online.', { code: 'restricted_product' });
  const existing = get('SELECT * FROM cart_items WHERE cart_id = ? AND product_id = ?', cart.id, product.id);
  const newQty = (existing?.quantity || 0) + qty;
  if (newQty > MAX_QTY_PER_LINE) throw conflict(`You can add up to ${MAX_QTY_PER_LINE} units of ${product.name} to your bag.`);
  const available = Math.max(0, product.stock - product.reserved);
  if (newQty > available) {
    throw conflict(available > 0 ? `Only ${available} of ${product.name} ${available === 1 ? 'is' : 'are'} available.` : `${product.name} is out of stock.`, {
      code: 'insufficient_stock',
      available,
    });
  }
  const now = nowIso();
  if (existing) {
    run('UPDATE cart_items SET quantity = ?, unit_price_cents = ? WHERE id = ?', newQty, product.price_cents, existing.id);
  } else {
    run('INSERT INTO cart_items (cart_id, product_id, quantity, unit_price_cents, created_at) VALUES (?, ?, ?, ?, ?)', cart.id, product.id, qty, product.price_cents, now);
  }
  run('UPDATE carts SET updated_at = ? WHERE id = ?', now, cart.id);
  return get('SELECT * FROM cart_items WHERE cart_id = ? AND product_id = ?', cart.id, product.id);
}

export function updateCartItem(cart, itemId, quantity) {
  const qty = cleanQty(quantity);
  const item = get(
    `SELECT ci.*, p.name, p.price_cents, p.stock, p.reserved, p.status, p.is_restricted
     FROM cart_items ci JOIN products p ON p.id = ci.product_id WHERE ci.id = ? AND ci.cart_id = ?`,
    itemId,
    cart.id,
  );
  if (!item) throw notFound('Item not found in your bag.');
  if (qty <= 0) {
    run('DELETE FROM cart_items WHERE id = ?', item.id);
    run('UPDATE carts SET updated_at = ? WHERE id = ?', nowIso(), cart.id);
    return { removed: true };
  }
  if (qty > MAX_QTY_PER_LINE) throw badRequest(`You can order up to ${MAX_QTY_PER_LINE} units per item.`);
  if (item.status !== 'active' || item.is_restricted) throw conflict('This product is not available for purchase.');
  const available = Math.max(0, item.stock - item.reserved);
  if (qty > available) throw conflict(available > 0 ? `Only ${available} of ${item.name} available.` : `${item.name} is out of stock.`, { code: 'insufficient_stock', available });
  run('UPDATE cart_items SET quantity = ?, unit_price_cents = ? WHERE id = ?', qty, item.price_cents, item.id);
  run('UPDATE carts SET updated_at = ? WHERE id = ?', nowIso(), cart.id);
  return get('SELECT * FROM cart_items WHERE id = ?', item.id);
}

export function removeCartItem(cart, itemId) {
  const res = run('DELETE FROM cart_items WHERE id = ? AND cart_id = ?', itemId, cart.id);
  run('UPDATE carts SET updated_at = ? WHERE id = ?', nowIso(), cart.id);
  if (!res.changes) throw notFound('Item not found in your bag.');
  return { removed: true };
}

export function clearCartItems(cartId) {
  run('DELETE FROM cart_items WHERE cart_id = ?', cartId);
  run('UPDATE carts SET promo_code = ?, updated_at = ? WHERE id = ?', '', nowIso(), cartId);
}

/** Apply a promotion code to the cart after validating it against the current items. */
export function setCartPromo(cart, code) {
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized) {
    run("UPDATE carts SET promo_code = '', updated_at = ? WHERE id = ?", nowIso(), cart.id);
    cart.promo_code = '';
    return { removed: true };
  }
  const rows = cartItems(cart.id);
  if (!rows.length) throw conflict('Add an item to your bag before applying a code.');
  const ev = evaluatePromotion(
    normalized,
    rows.map((r) => ({ product_id: r.product_id, category_id: r.category_id, unit_price_cents: r.price_cents, quantity: r.quantity })),
    { email: cart.email, userId: cart.user_id },
  );
  if (!ev.valid) throw badRequest(ev.reason, { code: 'promotion_invalid' });
  run('UPDATE carts SET promo_code = ?, updated_at = ? WHERE id = ?', ev.promotion.code.toUpperCase(), nowIso(), cart.id);
  cart.promo_code = ev.promotion.code.toUpperCase();
  return { code: cart.promo_code };
}

/** Build the full cart view, optionally with shipping/tax estimate for a destination. */
export function cartView(cart, { country = '', region = '', email = '' } = {}) {
  const rows = cartItems(cart.id);
  const store = getGroup('store');
  const items = rows.map((r) => {
    const available = Math.max(0, r.stock - r.reserved);
    let issue = null;
    if (r.status !== 'active') issue = 'This item is no longer available.';
    else if (available < r.quantity) issue = available > 0 ? `Only ${available} left in stock.` : 'Out of stock.';
    else if (r.is_restricted) issue = 'This item is restricted and cannot be purchased online.';
    return {
      item_id: r.item_id,
      product_id: r.product_id,
      slug: r.slug,
      name: r.name,
      sku: r.sku,
      image_url: r.image_url,
      category_name: r.category_name,
      category_slug: r.category_slug,
      unit_price_cents: r.price_cents,
      compare_at_cents: r.compare_at_cents,
      quantity: r.quantity,
      line_total_cents: r.price_cents * r.quantity,
      available,
      issue,
    };
  });
  const subtotalCents = items.reduce((s, i) => s + i.line_total_cents, 0);
  const itemCount = items.reduce((s, i) => s + i.quantity, 0);
  const pricingItems = rows.map((r) => ({ product_id: r.product_id, category_id: r.category_id, unit_price_cents: r.price_cents, quantity: r.quantity }));

  let promo = null;
  let promoError = '';
  if (cart.promo_code) {
    const ev = evaluatePromotion(cart.promo_code, pricingItems, { email, userId: cart.user_id, subtotalCents });
    if (ev.valid) {
      promo = { code: ev.promotion.code, name: ev.promotion.name, type: ev.promotion.type, discount_cents: ev.discount_cents, free_shipping: ev.free_shipping };
    } else {
      promoError = ev.reason;
    }
  }

  let totals = null;
  let shippingError = '';
  if (country && pricingItems.length > 0) {
    try {
      const t = calculateTotals({
        items: pricingItems,
        promoCode: promo ? cart.promo_code : '',
        country,
        region,
        email,
        userId: cart.user_id,
      });
      totals = {
        subtotal_cents: t.subtotal_cents,
        discount_cents: t.discount_cents,
        shipping_cents: t.shipping_cents,
        tax_cents: t.tax_cents,
        total_cents: t.total_cents,
        tax_rate: t.tax_rate,
        shipping_options: t.shipping_options,
        shipping: t.shipping,
        promo: t.promo,
        currency: t.currency,
      };
    } catch (err) {
      if (err?.status) shippingError = err.message;
      else throw err;
    }
  }

  return {
    id: cart.id,
    items,
    item_count: itemCount,
    subtotal_cents: subtotalCents,
    promo_code: cart.promo_code || '',
    promo,
    promo_error: promoError,
    totals,
    shipping_error: shippingError,
    currency: store.base_currency,
  };
}

/** Merge a guest cart into the signed-in user's open cart. */
export function mergeCartsOnLogin(req, res) {
  if (!req.customer || !req.cookies?.[CART_COOKIE]) return;
  const guestCart = get('SELECT * FROM carts WHERE id = ?', req.cookies[CART_COOKIE]);
  if (!guestCart || guestCart.status !== 'open') return;
  if (guestCart.user_id && guestCart.user_id !== req.customer.id) return;
  const userCart = get("SELECT * FROM carts WHERE user_id = ? AND status = 'open' AND id != ? ORDER BY updated_at DESC LIMIT 1", req.customer.id, guestCart.id);
  if (!userCart) {
    run('UPDATE carts SET user_id = ?, updated_at = ? WHERE id = ?', req.customer.id, nowIso(), guestCart.id);
    return;
  }
  for (const item of all('SELECT * FROM cart_items WHERE cart_id = ?', guestCart.id)) {
    const existing = get('SELECT * FROM cart_items WHERE cart_id = ? AND product_id = ?', userCart.id, item.product_id);
    const product = get('SELECT stock, reserved FROM products WHERE id = ?', item.product_id);
    const available = product ? Math.max(0, product.stock - product.reserved) : 0;
    const qty = Math.min(MAX_QTY_PER_LINE, available, item.quantity + (existing?.quantity || 0));
    if (qty <= 0) continue;
    if (existing) run('UPDATE cart_items SET quantity = ? WHERE id = ?', qty, existing.id);
    else run('INSERT INTO cart_items (cart_id, product_id, quantity, unit_price_cents, created_at) VALUES (?, ?, ?, ?, ?)', userCart.id, item.product_id, qty, item.unit_price_cents, nowIso());
  }
  run("UPDATE carts SET status = 'abandoned', updated_at = ? WHERE id = ?", nowIso(), guestCart.id);
  res.cookie(CART_COOKIE, userCart.id, { httpOnly: true, sameSite: 'lax', secure: config.isProd, path: '/', maxAge: 30 * 24 * 3600 * 1000 });
}
