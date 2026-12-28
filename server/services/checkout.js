import { get, run, tx } from '../db.js';
import { ApiError, conflict } from '../lib/http.js';
import { nowIso } from '../lib/util.js';
import { calculateTotals } from './pricing.js';
import { insertOrder, serializeOrder, transitionOrder, getOrderDetail, confirmOrder, logOrderEvent } from './orders.js';
import { createPaymentForOrder } from './payments.js';
import { cartItems } from './cart.js';
import { assessOrderRisk, runPostConfirmationChecks } from './fraud.js';
import { logError } from '../lib/logger.js';

/**
 * Validate the cart, compute totals, create the order and start the payment.
 * Returns { order, payment }.
 */
export async function placeOrder({
  cart,
  email,
  userId = null,
  shippingAddress,
  billingAddress = null,
  shippingMethodId = null,
  promoCode = '',
  customerNote = '',
  ip = '',
  userAgent = '',
  idempotencyKey = '',
}) {
  const rows = cartItems(cart.id);
  if (rows.length === 0) throw conflict('Your bag is empty.', { code: 'cart_empty' });

  const products = [];
  const items = [];
  for (const row of rows) {
    const product = get('SELECT * FROM products WHERE id = ?', row.product_id);
    if (!product || product.status !== 'active') throw conflict(`${row.name} is no longer available. Remove it from your bag to continue.`, { code: 'product_unavailable' });
    if (product.is_restricted) throw conflict(`${row.name} is restricted and cannot be purchased online.`, { code: 'restricted_product' });
    const available = Math.max(0, product.stock - product.reserved);
    if (available < row.quantity) {
      throw conflict(available > 0 ? `Only ${available} of ${product.name} left in stock.` : `${product.name} is out of stock.`, {
        code: 'insufficient_stock',
        product_id: product.id,
        available,
      });
    }
    products.push(product);
    items.push({ product, quantity: row.quantity, unitPriceCents: product.price_cents });
  }

  const pricingItems = rows.map((r) => ({ product_id: r.product_id, category_id: r.category_id, unit_price_cents: r.price_cents, quantity: r.quantity }));
  const effectivePromo = String(promoCode || cart.promo_code || '').trim().toUpperCase();
  const totals = calculateTotals({
    items: pricingItems,
    promoCode: effectivePromo,
    country: shippingAddress.country,
    region: shippingAddress.region || '',
    shippingMethodId,
    email,
    userId,
  });
  if (effectivePromo && !totals.promo) {
    throw conflict(totals.promo_error || 'This promotion code is not valid.', { code: 'promotion_invalid' });
  }

  const now = nowIso();
  const order = tx(() => {
    const created = insertOrder({
      cartId: cart.id,
      userId,
      email,
      shippingAddress,
      billingAddress: billingAddress || shippingAddress,
      totals,
      items,
      customerNote,
      ip,
      userAgent,
    });
    if (cart.promo_code !== effectivePromo) run('UPDATE carts SET promo_code = ? WHERE id = ?', effectivePromo, cart.id);
    return created;
  });

  // Risk assessment (deterministic, explainable). High risk opens a case after confirmation.
  let risk;
  try {
    risk = assessOrderRisk(
      { ...order, shipping_address: shippingAddress, billing_address: billingAddress || shippingAddress },
      products.map((p) => ({ is_restricted: p.is_restricted })),
      { ip },
    );
    run('UPDATE orders SET risk_score = ?, risk_level = ?, updated_at = ? WHERE id = ?', risk.score, risk.level, nowIso(), order.id);
  } catch (err) {
    logError('warn', 'risk_assessment_failed', err, { order: order.order_number });
  }

  let payment;
  try {
    payment = await createPaymentForOrder(get('SELECT * FROM orders WHERE id = ?', order.id), { idempotencyKey });
  } catch (err) {
    const fresh = get('SELECT * FROM orders WHERE id = ?', order.id);
    run("UPDATE orders SET payment_status = 'failed', updated_at = ? WHERE id = ?", nowIso(), fresh.id);
    try {
      transitionOrder(fresh, 'failed', { actorType: 'system', note: `Payment could not be started: ${err.message}` });
    } catch {
      logOrderEvent(fresh.id, { type: 'payment.init_failed', message: String(err.message).slice(0, 300) });
    }
    throw err instanceof ApiError ? err : new ApiError(502, 'payment_failed', 'The payment could not be started.');
  }

  if (payment.succeeded) {
    await confirmOrder(order.id, { actorType: 'webhook', note: 'Payment succeeded immediately' });
    runPostConfirmationChecks(order.id);
  }

  const fresh = get('SELECT * FROM orders WHERE id = ?', order.id);
  return {
    order: serializeOrder(fresh),
    payment: {
      provider: payment.provider,
      test_mode: payment.testMode,
      payment_ref: payment.providerRef,
      client_secret: payment.clientSecret,
      requires_action: payment.requiresAction,
      succeeded: payment.succeeded,
    },
  };
}

/** Helper for routes: full order detail visible to the purchaser right after checkout. */
export function checkoutResult(orderNumber) {
  return getOrderDetail(orderNumber);
}
