import { get, all } from '../db.js';
import { computeBiSummary } from './ai.js';

/** Aggregate dashboard metrics from real database records only. */
export function analyticsOverview({ days = 30 } = {}) {
  const d = Math.min(365, Math.max(1, Number(days) || 30));
  const since = new Date(Date.now() - d * 24 * 3600 * 1000).toISOString();
  const paid = "payment_status IN ('paid','partially_refunded','refunded')";

  const totals = get(`SELECT COUNT(*) AS orders, COALESCE(SUM(total_cents),0) AS gross, COALESCE(SUM(refunded_cents),0) AS refunded FROM orders WHERE ${paid} AND created_at >= ?`, since);
  const attempts = get('SELECT COUNT(*) AS c FROM orders WHERE created_at >= ?', since).c;
  const aov = totals.orders > 0 ? Math.round(totals.gross / totals.orders) : 0;
  const newCustomers = get('SELECT COUNT(*) AS c FROM users WHERE role = ? AND created_at >= ?', 'customer', since).c;
  const refundsRequested = get("SELECT COUNT(*) AS c, COALESCE(SUM(amount_cents),0) AS total FROM refunds WHERE created_at >= ? AND status IN ('requested','approved','failed')", since);

  const revenueByDay = all(
    `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS orders, COALESCE(SUM(total_cents),0) AS gross, COALESCE(SUM(refunded_cents),0) AS refunded
     FROM orders WHERE ${paid} AND created_at >= ? GROUP BY day ORDER BY day ASC`,
    since,
  );

  const ordersByStatus = all('SELECT status, COUNT(*) AS count FROM orders GROUP BY status ORDER BY count DESC');
  const topProducts = all(
    `SELECT oi.product_id, oi.name, SUM(oi.quantity) AS units, SUM(oi.total_cents) AS revenue
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.payment_status IN ('paid','partially_refunded','refunded') AND o.created_at >= ?
     GROUP BY oi.product_id, oi.name ORDER BY revenue DESC LIMIT 8`,
    since,
  );
  const lowStock = all(
    "SELECT id, name, sku, stock, reserved, low_stock_threshold FROM products WHERE status = 'active' AND (stock - reserved) <= COALESCE(low_stock_threshold, 5) ORDER BY (stock - reserved) ASC LIMIT 10",
  );
  const openCases = all("SELECT type, COUNT(*) AS count FROM cases WHERE status NOT IN ('resolved','closed','rejected') GROUP BY type ORDER BY count DESC");
  const recentOrders = all('SELECT id, order_number, email, status, payment_status, total_cents, currency, risk_level, created_at FROM orders ORDER BY id DESC LIMIT 6');
  const abandoned = get("SELECT COUNT(*) AS c FROM carts WHERE status = 'abandoned' AND updated_at >= ?", since).c;
  const bi = computeBiSummary({ days: d });

  return {
    days: d,
    since,
    metrics: {
      paid_orders: totals.orders,
      order_attempts: attempts,
      gross_revenue_cents: totals.gross,
      refunded_cents: totals.refunded,
      net_revenue_cents: totals.gross - totals.refunded,
      average_order_value_cents: aov,
      new_customers: newCustomers,
      pending_refunds_count: refundsRequested.c,
      pending_refunds_cents: refundsRequested.total,
      abandoned_carts: abandoned,
      estimated_gross_margin_cents: bi.estimated_gross_margin_cents,
    },
    revenue_by_day: revenueByDay,
    orders_by_status: ordersByStatus,
    top_products: topProducts,
    low_stock: lowStock,
    open_cases: openCases,
    recent_orders: recentOrders,
  };
}
