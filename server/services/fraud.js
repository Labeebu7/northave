import { get, all, run, parseJson } from '../db.js';
import { getGroup } from '../lib/settings.js';
import { createCase } from './cases.js';
import { logOrderEvent } from './orders.js';

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'tempmail.com',
  'temp-mail.org',
  'guerrillamail.com',
  '10minutemail.com',
  'yopmail.com',
  'sharklasers.com',
  'throwawaymail.com',
  'trashmail.com',
  'getnada.com',
  'dispostable.com',
  'maildrop.cc',
]);

/**
 * Deterministic, explainable risk scoring. No external service required.
 * Returns { score, level, signals[] }. Signals are shown to staff in the fraud case.
 */
export function assessOrderRisk(order, items, { ip = '' } = {}) {
  const signals = [];
  let score = 0;
  const automation = getGroup('automation');
  const email = String(order.email || '').toLowerCase();
  const domain = email.split('@')[1] || '';

  if (order.total_cents >= 150000) {
    score += 25;
    signals.push({ code: 'high_value_1500', weight: 25, detail: 'Order total is $1,500 or more' });
  } else if (order.total_cents >= 50000) {
    score += 15;
    signals.push({ code: 'high_value_500', weight: 15, detail: 'Order total is $500 or more' });
  }
  if (DISPOSABLE_DOMAINS.has(domain)) {
    score += 25;
    signals.push({ code: 'disposable_email', weight: 25, detail: 'Customer uses a disposable email domain' });
  }
  const shipCountry = String(order.shipping_address?.country || '').toUpperCase();
  const billCountry = String(order.billing_address?.country || '').toUpperCase();
  if (shipCountry && billCountry && shipCountry !== billCountry) {
    score += 15;
    signals.push({ code: 'country_mismatch', weight: 15, detail: `Billing (${billCountry}) and shipping (${shipCountry}) countries differ` });
  }
  const addrText = `${order.shipping_address?.line1 || ''} ${order.shipping_address?.line2 || ''}`.toLowerCase();
  if (/(po box|p\.o\. box|freight forwarder|parcel locker drop)/.test(addrText)) {
    score += 15;
    signals.push({ code: 'risky_address_type', weight: 15, detail: 'Shipping address looks like a PO box or forwarding address' });
  }
  if (items.some((i) => i.is_restricted)) {
    score += 10;
    signals.push({ code: 'restricted_product', weight: 10, detail: 'Order contains a restricted product' });
  }
  // Velocity: recent orders from the same email or IP.
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const sameEmail = get("SELECT COUNT(*) AS c FROM orders WHERE LOWER(email) = ? AND id != ? AND created_at >= ? AND status != 'cancelled'", email, order.id, since).c;
  if (sameEmail >= 3) {
    score += 20;
    signals.push({ code: 'email_velocity', weight: 20, detail: `${sameEmail} other orders from this email in 24 hours` });
  }
  if (ip) {
    const sameIp = get("SELECT COUNT(*) AS c FROM orders WHERE ip = ? AND id != ? AND created_at >= ? AND status != 'cancelled'", ip, order.id, since).c;
    if (sameIp >= 5) {
      score += 20;
      signals.push({ code: 'ip_velocity', weight: 20, detail: `${sameIp} other orders from this network in 24 hours` });
    }
  }
  if (order.user_id) {
    const user = get('SELECT created_at FROM users WHERE id = ?', order.user_id);
    if (user && Date.now() - new Date(user.created_at).getTime() < 60 * 60 * 1000 && order.total_cents >= 30000) {
      score += 10;
      signals.push({ code: 'new_account_high_value', weight: 10, detail: 'Account is under one hour old with an order over $300' });
    }
  }
  score = Math.min(100, score);
  const threshold = Number(automation.fraud_review_threshold) || 60;
  const level = score >= threshold ? 'high' : score >= threshold / 2 ? 'medium' : 'low';
  return { score, level, signals, threshold };
}

/** Run fraud + duplicate checks after an order is confirmed. Idempotent per order/type. */
export function runPostConfirmationChecks(orderId) {
  const order = get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) return null;
  const items = all(
    `SELECT oi.*, p.is_restricted, p.category_id FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?`,
    order.id,
  );
  const risk = assessOrderRisk(
    { ...order, shipping_address: parseJson(order.shipping_address, {}), billing_address: parseJson(order.billing_address, {}) },
    items,
    { ip: order.ip },
  );
  run('UPDATE orders SET risk_score = ?, risk_level = ?, updated_at = ? WHERE id = ?', risk.score, risk.level, new Date().toISOString(), order.id);
  const created = [];

  if (risk.level === 'high') {
    const existing = get("SELECT id FROM cases WHERE order_id = ? AND type = 'fraud_alert'", order.id);
    if (!existing) {
      const c = createCase({
        type: 'fraud_alert',
        orderId: order.id,
        customerEmail: order.email,
        userId: order.user_id,
        subject: `High fraud risk (${risk.score}/100) on order ${order.order_number}`,
        description: risk.signals.map((s) => `• ${s.detail} (+${s.weight})`).join('\n'),
        priority: 'high',
        amountCents: order.total_cents,
        metadata: { risk_score: risk.score, signals: risk.signals },
      });
      created.push(c);
    }
    logOrderEvent(order.id, {
      type: 'risk.flagged',
      message: `Risk score ${risk.score}/100 — manual review recommended`,
      actorType: 'system',
      data: { score: risk.score, signals: risk.signals },
    });
  }

  // Duplicate detection: same email, same items, inside the configured window.
  const automation = getGroup('automation');
  const windowStart = new Date(Date.now() - (Number(automation.duplicate_window_hours) || 24) * 3600 * 1000).toISOString();
  const mine = items.map((i) => `${i.product_id}:${i.quantity}`).sort().join(',');
  const recent = all(
    "SELECT id, order_number, created_at FROM orders WHERE LOWER(email) = LOWER(?) AND id != ? AND created_at >= ? AND status NOT IN ('cancelled','failed','refunded') ORDER BY id DESC LIMIT 10",
    order.email,
    order.id,
    windowStart,
  );
  for (const other of recent) {
    const otherItems = all('SELECT product_id, quantity FROM order_items WHERE order_id = ?', other.id);
    const theirs = otherItems.map((i) => `${i.product_id}:${i.quantity}`).sort().join(',');
    if (theirs === mine && mine.length > 0) {
      const existing = get("SELECT id FROM cases WHERE order_id = ? AND type = 'duplicate_order'", order.id);
      if (existing) break;
      const c = createCase({
        type: 'duplicate_order',
        orderId: order.id,
        customerEmail: order.email,
        userId: order.user_id,
        subject: `Possible duplicate of order ${other.order_number}`,
        description: `This order has the same items and customer as ${other.order_number}, placed within the duplicate detection window. Review before fulfilment and refund one order if it is a duplicate.`,
        priority: 'normal',
        amountCents: order.total_cents,
        metadata: { duplicate_of: other.order_number, duplicate_of_id: other.id },
      });
      created.push(c);
      break;
    }
  }
  return { risk, cases: created };
}
