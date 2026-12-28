import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useDocumentTitle, useStore } from '../../lib/store.jsx';
import { ErrorNote, Loader, Notice, PageHead, Stat, StatusBadge } from '../../components/UI.jsx';
import { formatDate, formatDateTime, humanize } from '../../lib/format.js';

const PERIODS = [
  [7, 'Last 7 days'],
  [30, 'Last 30 days'],
  [90, 'Last 90 days'],
  [365, 'Last 12 months'],
];

export default function Analytics() {
  useDocumentTitle('Analytics');
  const { formatBase } = useStore();
  const [days, setDays] = useState(30);
  const { data, loading, error, reload } = useApi(`/api/admin/analytics/overview?days=${days}`);
  const bi = useApi(`/api/admin/analytics/bi?days=${days}`);

  if (loading && !data) return <Loader label="Calculating metrics…" />;
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  const m = data.metrics;
  const fmt = (c) => formatBase(c, 'USD');
  const maxDay = Math.max(1, ...data.revenue_by_day.map((d) => d.gross));
  const totalStatus = Math.max(1, ...data.orders_by_status.map((s) => s.count));
  const b = bi.data;

  return (
    <>
      <PageHead
        title="Analytics"
        subtitle="Every figure comes from recorded orders, payments, refunds, product costs and stock. Nothing is estimated or invented."
        actions={
          <select className="select" style={{ width: 'auto', borderRadius: 999 }} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
            {PERIODS.map(([d, l]) => (
              <option key={d} value={d}>
                {l}
              </option>
            ))}
          </select>
        }
      />

      <div className="stat-grid">
        <Stat label="Gross revenue" value={fmt(m.gross_revenue_cents)} hint={`${m.paid_orders} paid order(s) of ${m.order_attempts} attempts`} />
        <Stat label="Net revenue" value={fmt(m.net_revenue_cents)} hint={`After ${fmt(m.refunded_cents)} refunds`} />
        <Stat label="Average order value" value={fmt(m.average_order_value_cents)} hint="Gross revenue ÷ paid orders" />
        <Stat label="Estimated gross margin" value={fmt(m.estimated_gross_margin_cents)} hint="Net revenue − cost of goods sold" />
      </div>
      <div className="stat-grid">
        <Stat label="New customers" value={m.new_customers} hint="Accounts created in the period" />
        <Stat label="Pending refunds" value={m.pending_refunds_count} hint={fmt(m.pending_refunds_cents)} tone={m.pending_refunds_count > 0 ? 'warn' : 'default'} />
        <Stat label="Abandoned carts" value={m.abandoned_carts} hint="Carts not turned into orders" />
        <Stat label="Conversion rate" value={`${b?.conversion_rate_percent ?? 0}%`} hint="Converted carts ÷ all carts" />
      </div>

      <div className="detail-grid">
        <div className="stack">
          <div className="card">
            <div className="card-head">
              <div>
                <h2>Revenue by day</h2>
                <div className="card-sub">Paid orders in the selected period</div>
              </div>
            </div>
            <div className="card-body">
              {data.revenue_by_day.length === 0 ? (
                <p className="muted small">No paid orders in this period yet.</p>
              ) : (
                <div className="bar-list">
                  {data.revenue_by_day.map((d) => (
                    <div className="bar-row" key={d.day}>
                      <span>{formatDate(d.day)}</span>
                      <div className="bar-track">
                        <div className="bar-fill" style={{ width: `${Math.max(3, Math.round((d.gross / maxDay) * 100))}%` }} />
                      </div>
                      <span className="nowrap">
                        {fmt(d.gross)} <span className="muted">· {d.orders} order(s)</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="card table-card">
            <div className="card-head">
              <div>
                <h2>Top products</h2>
                <div className="card-sub">By revenue from paid orders in the period</div>
              </div>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th className="num">Units sold</th>
                    <th className="num">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {data.top_products.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="table-empty">
                        No product sales in this period yet.
                      </td>
                    </tr>
                  ) : (
                    data.top_products.map((p) => (
                      <tr key={`${p.product_id}-${p.name}`}>
                        <td>{p.name}</td>
                        <td className="num">{p.units}</td>
                        <td className="num">{fmt(p.revenue)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card table-card">
            <div className="card-head">
              <h2>Recent orders</h2>
              <Link to="/admin/orders" className="link-arrow">
                All orders
              </Link>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Customer</th>
                    <th>Status</th>
                    <th className="num">Total</th>
                    <th>Placed</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent_orders.map((o) => (
                    <tr key={o.id}>
                      <td>
                        <Link to={`/admin/orders/${o.id}`} className="cell-title mono">
                          {o.order_number}
                        </Link>
                      </td>
                      <td className="small">{o.email}</td>
                      <td>
                        <StatusBadge status={o.status} />
                      </td>
                      <td className="num">{formatBase(o.total_cents, o.currency || 'USD')}</td>
                      <td className="nowrap small muted">{formatDateTime(o.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="card card-pad stack-sm">
            <h2 className="card-title">Orders by status</h2>
            {data.orders_by_status.length === 0 ? (
              <p className="muted small">No orders yet.</p>
            ) : (
              <div className="bar-list">
                {data.orders_by_status.map((s) => (
                  <div className="bar-row" key={s.status}>
                    <span>{humanize(s.status)}</span>
                    <div className="bar-track">
                      <div className="bar-fill" style={{ width: `${Math.max(3, Math.round((s.count / totalStatus) * 100))}%` }} />
                    </div>
                    <span>{s.count}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card card-pad stack-sm">
            <h2 className="card-title">Open cases by type</h2>
            {data.open_cases.length === 0 ? (
              <p className="muted small">No open cases. Good news.</p>
            ) : (
              data.open_cases.map((c) => (
                <div key={c.type} className="between">
                  <span className="small">{humanize(c.type)}</span>
                  <span className="badge badge-warn">{c.count}</span>
                </div>
              ))
            )}
            <Link to="/admin/cases" className="link-arrow" style={{ alignSelf: 'flex-start', marginTop: 6 }}>
              Open cases <span aria-hidden="true">→</span>
            </Link>
          </div>

          <div className="card card-pad stack-sm">
            <h2 className="card-title">Low stock</h2>
            {data.low_stock.length === 0 ? (
              <p className="muted small">All active products are above their low stock threshold.</p>
            ) : (
              data.low_stock.map((p) => (
                <div key={p.id} className="between">
                  <Link to={`/admin/products/${p.id}`} className="small" style={{ textDecoration: 'underline' }}>
                    {p.name}
                  </Link>
                  <span className={`badge ${p.stock - p.reserved <= 0 ? 'badge-danger' : 'badge-warn'}`}>
                    {Math.max(0, p.stock - p.reserved)} left
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="card card-pad stack-sm">
            <h2 className="card-title">Business summary</h2>
            {b ? (
              <dl className="kv">
                <dt>Period</dt>
                <dd>{b.period_days} days</dd>
                <dt>Paid orders</dt>
                <dd>{b.orders}</dd>
                <dt>High-risk orders</dt>
                <dd>{b.high_risk_orders}</dd>
                <dt>Open cases</dt>
                <dd>{b.open_cases}</dd>
                <dt>Estimated COGS</dt>
                <dd>{fmt(b.estimated_cogs_cents)}</dd>
              </dl>
            ) : (
              <p className="muted small">Loading summary…</p>
            )}
            <p className="small muted">{b?.source || 'Database records only.'}</p>
            <Link to="/admin/ai" className="link-arrow" style={{ alignSelf: 'flex-start' }}>
              AI business brief <span aria-hidden="true">→</span>
            </Link>
          </div>

          <Notice tone="neutral" icon="info">
            Metrics count orders by the date they were created. Refund totals include approved, requested and failed refunds in the period.
          </Notice>
        </div>
      </div>
    </>
  );
}
