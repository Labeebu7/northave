import { get, all, run, parseJson } from '../db.js';
import { conflict } from '../lib/http.js';
import { getGroup } from '../lib/settings.js';
import { nowIso } from '../lib/util.js';

/** Load an active promotion by code and evaluate whether it applies to a cart. */
export function evaluatePromotion(code, items, { email = '', userId = null, subtotalCents = null } = {}) {
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized) return { valid: false, reason: 'Enter a promotion code.' };
  const promo = get('SELECT * FROM promotions WHERE UPPER(code) = ?', normalized);
  if (!promo) return { valid: false, reason: 'This code is not valid.' };
  if (promo.status !== 'active') return { valid: false, reason: 'This code is no longer active.' };
  const now = Date.now();
  if (promo.starts_at && new Date(promo.starts_at).getTime() > now) return { valid: false, reason: 'This code is not active yet.' };
  if (promo.ends_at && new Date(promo.ends_at).getTime() < now) return { valid: false, reason: 'This code has expired.' };
  if (promo.usage_limit !== null && promo.used_count >= promo.usage_limit) return { valid: false, reason: 'This code has reached its usage limit.' };

  const subtotal = subtotalCents ?? items.reduce((s, i) => s + i.unit_price_cents * i.quantity, 0);
  if (subtotal < promo.min_subtotal_cents) {
    return { valid: false, reason: `Add ${(promo.min_subtotal_cents - subtotal) / 100} more to use this code.` };
  }

  if (promo.per_customer_limit > 0) {
    const used = email
      ? get('SELECT COUNT(*) AS c FROM promotion_redemptions WHERE promotion_id = ? AND LOWER(email) = LOWER(?)', promo.id, email).c
      : 0;
    if (used >= promo.per_customer_limit) return { valid: false, reason: 'You have already used this code.' };
  }

  const applies = parseJson(promo.applies_to, {});
  const categoryIds = Array.isArray(applies.category_ids) ? applies.category_ids.map(Number) : [];
  const productIds = Array.isArray(applies.product_ids) ? applies.product_ids.map(Number) : [];
  const scoped = categoryIds.length > 0 || productIds.length > 0;
  let eligible = subtotal;
  if (scoped) {
    eligible = items
      .filter((i) => productIds.includes(Number(i.product_id)) || (i.category_id && categoryIds.includes(Number(i.category_id))))
      .reduce((s, i) => s + i.unit_price_cents * i.quantity, 0);
    if (eligible <= 0) return { valid: false, reason: 'This code does not apply to the items in your bag.' };
  }

  let discount = 0;
  let freeShipping = false;
  if (promo.type === 'percent') {
    discount = Math.round((eligible * Math.min(100, Math.max(0, promo.value))) / 100);
  } else if (promo.type === 'fixed') {
    discount = Math.min(eligible, Math.max(0, promo.value));
  } else if (promo.type === 'free_shipping') {
    freeShipping = true;
  }
  if (promo.max_discount_cents !== null && promo.max_discount_cents !== undefined && discount > promo.max_discount_cents) {
    discount = promo.max_discount_cents;
  }
  discount = Math.min(discount, subtotal);
  return {
    valid: true,
    promotion: promo,
    discount_cents: discount,
    free_shipping: freeShipping,
    eligible_subtotal_cents: eligible,
  };
}

/** Find the shipping zone for a country plus its active methods. */
export function shippingForCountry(country) {
  if (!country) return { zone: null, methods: [] };
  const zones = all('SELECT * FROM shipping_zones WHERE is_active = 1 ORDER BY position, id');
  const upper = String(country).toUpperCase();
  const zone = zones.find((z) => {
    const countries = parseJson(z.countries, []).map((c) => String(c).toUpperCase());
    return countries.includes('*') || countries.includes(upper);
  });
  if (!zone) return { zone: null, methods: [] };
  const methods = all('SELECT * FROM shipping_methods WHERE zone_id = ? AND is_active = 1 ORDER BY rate_cents, id', zone.id);
  return { zone, methods };
}

function findTaxRate(country, region) {
  const upper = String(country || '').toUpperCase();
  const rows = all('SELECT * FROM tax_rates WHERE is_active = 1 ORDER BY id');
  const exact = rows.find((r) => r.country.toUpperCase() === upper && r.region && region && r.region.toLowerCase() === String(region).toLowerCase());
  if (exact) return exact;
  const countryWide = rows.find((r) => r.country.toUpperCase() === upper && !r.region);
  if (countryWide) return countryWide;
  return rows.find((r) => r.country === '*') || null;
}

export function shippingRateFor(method, subtotalAfterDiscount, freeShippingPromo, shippingSettings) {
  if (!method) return 0;
  if (freeShippingPromo) return 0;
  const threshold = method.free_over_cents ?? shippingSettings.free_shipping_threshold_cents;
  if (threshold !== null && threshold !== undefined && subtotalAfterDiscount >= threshold) return 0;
  return method.rate_cents;
}

/**
 * Calculate order totals from cart items.
 * items: [{ product_id, category_id, unit_price_cents, quantity }]
 */
export function calculateTotals({ items, promoCode = '', country, region = '', shippingMethodId = null, email = '', userId = null }) {
  if (!items || items.length === 0) throw conflict('Your bag is empty.');
  const subtotal = items.reduce((s, i) => s + i.unit_price_cents * i.quantity, 0);
  const shippingSettings = getGroup('shipping');
  const taxSettings = getGroup('tax');

  let promoResult = { valid: false, reason: '' };
  if (promoCode) promoResult = evaluatePromotion(promoCode, items, { email, userId, subtotalCents: subtotal });
  const discount = promoResult.valid ? promoResult.discount_cents : 0;
  const afterDiscount = Math.max(0, subtotal - discount);

  const { zone, methods } = shippingForCountry(country);
  if (!zone || methods.length === 0) {
    if (!shippingSettings.allow_unsupported_countries) {
      throw conflict('We do not ship to this destination yet.', { code: 'shipping_unavailable', country });
    }
  }
  let method = null;
  if (methods.length > 0) {
    if (shippingMethodId) {
      method = methods.find((m) => Number(m.id) === Number(shippingMethodId));
      if (!method) throw conflict('The selected shipping method is not available for this destination.', { code: 'shipping_method_unavailable' });
    } else {
      // Prefer the cheapest method that becomes free, otherwise the cheapest.
      method = methods[0];
    }
  }
  const shippingCents = method
    ? shippingRateFor(method, afterDiscount, promoResult.valid && promoResult.free_shipping, shippingSettings)
    : 0;

  const taxRow = findTaxRate(country, region);
  const ratePercent = taxRow ? Number(taxRow.rate_percent) || 0 : Number(taxSettings.default_rate_percent) || 0;
  const taxable = afterDiscount;
  let taxCents;
  if (taxSettings.prices_include_tax) {
    taxCents = Math.round(taxable - taxable / (1 + ratePercent / 100));
  } else {
    taxCents = Math.round((taxable * ratePercent) / 100);
  }
  const totalCents = afterDiscount + shippingCents + taxCents;

  return {
    subtotal_cents: subtotal,
    discount_cents: discount,
    shipping_cents: shippingCents,
    tax_cents: taxCents,
    total_cents: totalCents,
    tax_rate: ratePercent,
    currency: getGroup('store').base_currency || 'USD',
    promo: promoResult.valid
      ? { code: promoResult.promotion.code, name: promoResult.promotion.name, type: promoResult.promotion.type, discount_cents: discount, free_shipping: promoResult.free_shipping }
      : null,
    promo_error: promoCode && !promoResult.valid ? promoResult.reason : '',
    shipping: method
      ? {
          zone_id: zone?.id ?? null,
          zone_name: zone?.name ?? '',
          method_id: method.id,
          method_name: method.name,
          rate_cents: shippingCents,
          min_days: method.min_days,
          max_days: method.max_days,
        }
      : null,
    shipping_options: methods.map((m) => ({
      id: m.id,
      name: m.name,
      description: m.description,
      rate_cents: shippingRateFor(m, afterDiscount, promoResult.valid && promoResult.free_shipping, shippingSettings),
      min_days: m.min_days,
      max_days: m.max_days,
    })),
  };
}

/** Record promotion redemption after an order is confirmed. */
export function redeemPromotion(promoCode, order, items) {
  if (!promoCode) return;
  const promo = get('SELECT * FROM promotions WHERE UPPER(code) = UPPER(?)', promoCode);
  if (!promo) return;
  run('UPDATE promotions SET used_count = used_count + 1, updated_at = ? WHERE id = ?', nowIso(), promo.id);
  run(
    'INSERT INTO promotion_redemptions (promotion_id, order_id, user_id, email, discount_cents, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    promo.id,
    order.id,
    order.user_id || null,
    order.email,
    order.discount_cents,
    nowIso(),
  );
}
