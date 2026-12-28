import { Link, useOutletContext } from 'react-router-dom';
import { useApi, useDocumentTitle, useStore } from '../../lib/store.jsx';
import { ErrorNote, Loader, PageHead, Stat, StatusBadge } from '../../components/UI.jsx';
import { Icon } from '../../components/Icons.jsx';
import { formatDate, formatDateTime } from '../../lib/format.js';

export default function Dashboard() {
  const { admin } = useOutletContext();
  const { formatBase } = useStore();
  const { data, loading, error, reload } = useApi('/api/admin/dashboard');
  useDocumentTitle('Dashboard');

  if (loading) return <Loader label="Loading your store…" />;
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  const { overview, alerts } = data;
  const m = overview.metrics;
  const fmt = (c) => formatBase(c, 'USD');
  const maxDay = Math.max(1, ...overview.revenue_by_day.map((d) => d.gross));
  const lowStockCount = overview.low_stock.length;
  const openAlerts = alerts || [];

  return (
    <>
      <PageHead
        title={`Good to see you, ${String(admin.name || admin.email).split(' ')[0]}`}
        subtitle="Here is how the store is doing over the last 30 days. Every number comes from recorded orders, payments and stock."
        actions={
          <>
            <Link to="/admin/orders" className="btn btn-sm btn-outline">
              View orders
            </Link>
            <Link to="/admin/products/new" className="btn btn-sm">
              <Icon name="plus" size={15} /> Add product
            </Link>
          </>
        }
      />

      <div className="stat-grid">
        <Stat label="Gross revenue · 30 days" value={fmt(m.gross_revenue_cents)} hint={`${m.paid_orders} paid ${m.paid_orders === 1 ? 'order' : 'orders'}`} />
        <Stat label="Net revenue" value={fmt(m.net_revenue_cents)} hint={`After ${fmt(m.refunded_cents)} in refunds`} />
        <Stat label="Average order value" value={fmt(m.average_order_value_cents)} hint={`${m.order_attempts} checkout attempts`} />
        <Stat label="Estimated gross margin" value={fmt(m.estimated_gross_margin_cents)} hint="Uses product cost at time of sale" />
      </div>

      <div className="stat-grid">
        <Stat label="New customers" value={m.new_customers} hint="Registered in the last 30 days" />
        <Stat label="Pending refunds" value={m.pending_refunds_count} hint={fmt(m.pending_refunds_cents)} tone={m.pending_refunds_count > 0 ? 'warn' : 'default'} />
        <Stat label="Abandoned carts" value={m.abandoned_carts} hint="Carts not completed" />
        <Stat label="Low stock products" value={lowStockCount} hint="At or below their threshold" tone={lowStockCount > 0 ? 'warn' : 'default'} />
      </div>

      <div className="detail-grid">
        <div className="stack">
          <div className="card">
            <div className="card-head">
              <div>
                <h2>Revenue by day</h2>
                <div className="card-sub">Paid orders, last 30 days</div>
              </div>
              <Link to="/admin/analytics" className="link-arrow">
                Full analytics <Icon name="arrow-right" size={15} />
              </Link>
            </div>
            <div className="card-body">
              {overview.revenue_by_day.length === 0 ? (
                <p className="muted small">No paid orders yet. Revenue will appear here as soon as orders are confirmed.</p>
              ) : (
                <div className="bar-list">
                  {overview.revenue_by_day.map((d) => (
                    <div className="bar-row" key={d.day}>
                      <span>{formatDate(d.day)}</span>
                      <div className="bar-track">
                        <div className="bar-fill" style={{ width: `${Math.max(3, Math.round((d.gross / maxDay) * 100))}%` }} />
                      </div>
                      <span className="nowrap">
                        {fmt(d.gross)} <span className="muted">· {d.orders}</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <h2>Recent orders</h2>
                <div className="card-sub">Latest activity across the store</div>
              </div>
              <Link to="/admin/orders" className="link-arrow">
                All orders <Icon name="arrow-right" size={15} />
              </Link>
            </div>
            {overview.recent_orders.length === 0 ? (
              <div className="table-empty">No orders yet. Share your store link to get the first one.</div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Order</th>
                      <th>Customer</th>
                      <th>Status</th>
                      <th>Payment</th>
                      <th className="num">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.recent_orders.map((o) => (
                      <tr key={o.id}>
                        <td>
                          <Link to={`/admin/orders/${o.id}`} className="cell-title mono">
                            {o.order_number}
                          </Link>
                          <span className="cell-sub">{formatDate(o.created_at)}</span>
                        </td>
                        <td>{o.email}</td>
                        <td>
                          <StatusBadge status={o.status} />
                        </td>
                        <td>
                          <StatusBadge status={o.payment_status} />
                        </td>
                        <td className="num">{formatBase(o.total_cents, o.currency || 'USD')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-head">
              <h2>Needs attention</h2>
              <Link to="/admin/system?tab=alerts" className="link-arrow">
                All alerts
              </Link>
            </div>
            <div className="card-body stack-sm">
              {openAlerts.length === 0 ? (
                <p className="muted small">No open alerts. Payments, stock and jobs look consistent.</p>
              ) : (
                openAlerts.map((a) => (
                  <div key={a.id} className={`alert-item sev-${a.severity}`}>
                    <Icon name="alert" size={18} />
                    <div>
                      <div style={{ fontWeight: 600 }}>{a.message}</div>
                      <div className="small muted">
                        {a.severity} · {formatDateTime(a.created_at)}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h2>Quick actions</h2>
            </div>
            <div className="card-body stack-sm">
              {[
                ['/admin/orders?status=on_hold', 'Review orders on hold', 'alert'],
                ['/admin/cases?status=active', 'Open operations cases', 'ticket'],
                ['/admin/refunds', 'Process refunds', 'undo'],
                ['/admin/products?low_stock=1', 'Restock low inventory', 'package'],
                ['/admin/content', 'Edit homepage & pages', 'edit'],
                ['/admin/settings', 'Store settings', 'settings'],
              ].map(([to, label, icon]) => (
                <Link key={to} to={to} className="between" style={{ padding: '9px 12px', border: '1px solid var(--line)', borderRadius: 10 }}>
                  <span className="row" style={{ gap: 10 }}>
                    <Icon name={icon} size={17} /> {label}
                  </span>
                  <Icon name="arrow-right" size={15} />
                </Link>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h2>Background jobs</h2>
              <Link to="/admin/system?tab=jobs" className="link-arrow">
                View
              </Link>
            </div>
            <div className="card-body">
              <dl className="kv">
                <dt>Queued</dt>
                <dd>{data.jobs?.queued ?? data.jobs?.pending ?? 0}</dd>
                <dt>Failed</dt>
                <dd>{data.jobs?.failed ?? 0}</dd>
                <dt>Dead</dt>
                <dd>{data.jobs?.dead ?? 0}</dd>
              </dl>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
