import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, errorMessage, qs } from '../../lib/api.js';
import { useApi, useDocumentTitle, useStore } from '../../lib/store.jsx';
import { DangerButton, ErrorNote, Field, Loader, Modal, Notice, PageHead, Pagination, StatusBadge } from '../../components/UI.jsx';
import { Icon } from '../../components/Icons.jsx';
import { centsToDollars, dollarsToCents, formatDate, formatDateTime, humanize, toneForStatus } from '../../lib/format.js';

function useDebounced(value, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const CASE_TYPE_OPTIONS = [
  ['return', 'Return request'],
  ['rma', 'Return authorization (RMA)'],
  ['damaged_claim', 'Damaged product claim'],
  ['incorrect_claim', 'Incorrect product claim'],
  ['cancellation', 'Cancellation'],
  ['failed_delivery', 'Failed delivery'],
  ['order_exception', 'Order exception'],
  ['refund_request', 'Refund request'],
  ['dispute', 'Customer dispute'],
  ['chargeback', 'Chargeback'],
  ['fraud_alert', 'Fraud alert'],
  ['duplicate_order', 'Duplicate order alert'],
  ['complaint', 'Customer complaint'],
  ['escalation', 'Escalated case'],
  ['supplier_dispute', 'Supplier dispute'],
];

const CASE_STATUS_OPTIONS = [
  ['open', 'Open'],
  ['in_review', 'In review'],
  ['awaiting_customer', 'Awaiting customer'],
  ['awaiting_supplier', 'Awaiting supplier'],
  ['escalated', 'Escalated'],
  ['approved', 'Approved'],
  ['rejected', 'Rejected'],
  ['resolved', 'Resolved'],
  ['closed', 'Closed'],
];

/* ================================ orders list ================================ */

export function Orders() {
  useDocumentTitle('Orders');
  const { formatBase } = useStore();
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState(() => searchParams.get('status') || '');
  const [paymentStatus, setPaymentStatus] = useState('');
  const [risk, setRisk] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const { data, loading, error, reload } = useApi(`/api/admin/orders${qs({ status, payment_status: paymentStatus, risk_level: risk, q, page, limit: 25 })}`);

  useEffect(() => {
    setPage(1);
  }, [status, paymentStatus, risk, q]);

  const items = data?.items || [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (data?.limit || 25)));

  return (
    <>
      <PageHead
        title="Orders"
        subtitle="Every order from checkout to delivery. Open an order to confirm payment, ship it, issue refunds or add notes."
        actions={
          <Link to="/admin/cases" className="btn btn-sm btn-outline">
            <Icon name="alert" size={15} /> Operations cases
          </Link>
        }
      />
      <div className="toolbar">
        <div className="toolbar-group">
          <input className="input" type="search" placeholder="Order number, email or name" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search orders" />
          <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by order status">
            <option value="">All order statuses</option>
            {(data?.statuses || []).map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <select className="select" value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)} aria-label="Filter by payment status">
            <option value="">All payment states</option>
            {['pending', 'paid', 'failed', 'refunded', 'partially_refunded'].map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </select>
          <select className="select" value={risk} onChange={(e) => setRisk(e.target.value)} aria-label="Filter by risk level">
            <option value="">All risk levels</option>
            <option value="high">High risk</option>
            <option value="medium">Medium risk</option>
            <option value="low">Low risk</option>
          </select>
        </div>
      </div>

      {error ? (
        <ErrorNote error={error} onRetry={reload} />
      ) : (
        <>
          <div className="card table-card">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Customer</th>
                    <th>Status</th>
                    <th>Payment</th>
                    <th>Risk</th>
                    <th className="num">Total</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {loading && !data ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        Loading orders…
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        No orders match these filters.
                      </td>
                    </tr>
                  ) : (
                    items.map((o) => (
                      <tr key={o.id}>
                        <td>
                          <Link to={`/admin/orders/${o.id}`} className="cell-title mono">
                            {o.order_number}
                          </Link>
                          <span className="cell-sub">{formatDate(o.created_at, true)}</span>
                        </td>
                        <td>
                          <span style={{ fontWeight: 600 }}>{o.customer_name || o.shipping_name || '—'}</span>
                          <span className="cell-sub">{o.email}</span>
                        </td>
                        <td>
                          <StatusBadge status={o.status} label={o.status_label} />
                        </td>
                        <td>
                          <StatusBadge status={o.payment_status} />
                        </td>
                        <td>{o.risk_level ? <StatusBadge status={o.risk_level} label={`${humanize(o.risk_level)} (${o.risk_score ?? 0})`} /> : <span className="muted">—</span>}</td>
                        <td className="num">{formatBase(o.total_cents, o.currency || 'USD')}</td>
                        <td className="actions">
                          <Link to={`/admin/orders/${o.id}`} className="btn btn-sm btn-outline">
                            Open
                          </Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination page={page} pages={pages} onChange={setPage} />
        </>
      )}
    </>
  );
}

/* ================================ order detail ================================ */

export function OrderDetail() {
  const { id } = useParams();
  const { formatBase, toast } = useStore();
  const { data: detail, loading, error, reload } = useApi(`/api/admin/orders/${id}`);
  const [busy, setBusy] = useState('');
  const [nextStatus, setNextStatus] = useState('');
  const [statusNote, setStatusNote] = useState('');
  const [note, setNote] = useState('');
  const [shipOpen, setShipOpen] = useState(false);
  const [ship, setShip] = useState({ carrier: '', tracking_number: '', tracking_url: '', note: '' });
  const [refund, setRefund] = useState({ amount: '', reason: '' });
  const [caseOpen, setCaseOpen] = useState(false);
  const [caseForm, setCaseForm] = useState({ type: 'complaint', subject: '', description: '', priority: 'normal' });
  useDocumentTitle(detail ? `Order ${detail.order.order_number}` : 'Order');

  useEffect(() => {
    if (detail) {
      setNextStatus(detail.order.next_statuses?.[0] || '');
      setRefund((r) => (r.amount ? r : { ...r, amount: centsToDollars(detail.refundable_cents ?? 0) }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.order?.id]);

  if (loading && !detail) return <Loader label="Loading order…" />;
  if (error) {
    return (
      <>
        <Link to="/admin/orders" className="back-link">
          <Icon name="arrow-left" size={16} /> Orders
        </Link>
        <ErrorNote error={error} onRetry={reload} />
      </>
    );
  }
  const { order, events, payments, refunds, cases, refundable_cents, supplier } = detail;
  const fmt = (c) => formatBase(c, order.currency || 'USD');

  async function act(key, fn, successMessage) {
    setBusy(key);
    try {
      await fn();
      if (successMessage) toast(successMessage, 'success');
      reload();
      setNote('');
      setStatusNote('');
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy('');
    }
  }

  const transition = () =>
    act(
      'transition',
      async () => {
        if (!nextStatus) throw new Error('Choose a status first.');
        await api.post(`/api/admin/orders/${order.id}/transition`, { status: nextStatus, note: statusNote });
      },
      'Order status updated.',
    );

  const submitShip = async (e) => {
    e.preventDefault();
    try {
      await act('ship', () => api.post(`/api/admin/orders/${order.id}/ship`, ship), 'Order marked as shipped.');
      setShipOpen(false);
    } catch {
      /* handled in act */
    }
  };

  const submitRefund = (e) => {
    e.preventDefault();
    act('refund', () => api.post(`/api/admin/orders/${order.id}/refunds`, { amount_cents: dollarsToCents(refund.amount), reason: refund.reason.trim() }), 'Refund requested. Approve it in the refunds list.');
  };

  const submitCase = async (e) => {
    e.preventDefault();
    setBusy('case');
    try {
      const res = await api.post(`/api/admin/orders/${order.id}/cases`, caseForm);
      toast(`Case ${res.case.case_number} created.`, 'success');
      setCaseOpen(false);
      setCaseForm({ type: 'complaint', subject: '', description: '', priority: 'normal' });
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy('');
    }
  };

  const next = order.next_statuses || [];
  const addr = order.shipping_address || {};
  const bill = order.billing_address || {};

  return (
    <>
      <Link to="/admin/orders" className="back-link">
        <Icon name="arrow-left" size={16} /> Orders
      </Link>
      <PageHead
        title={`Order ${order.order_number}`}
        subtitle={`Placed ${formatDate(order.placed_at || order.created_at, true)} by ${order.email}`}
        actions={
          <>
            <StatusBadge status={order.status} label={order.status_label} />
            <StatusBadge status={order.payment_status} />
            {order.risk_level && <StatusBadge status={order.risk_level} label={`Risk: ${humanize(order.risk_level)} (${order.risk_score ?? 0})`} />}
          </>
        }
      />

      <div className="detail-grid">
        <div className="stack">
          <div className="card table-card">
            <div className="card-head">
              <h2>Items</h2>
              <span className="muted small">{(order.items || []).reduce((s, i) => s + i.quantity, 0)} unit(s)</span>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th className="num">Qty</th>
                    <th className="num">Unit price</th>
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {(order.items || []).map((it) => (
                    <tr key={it.id}>
                      <td>
                        <div className="cell-main">
                          {it.image_url && <img className="table-thumb" src={it.image_url} alt="" />}
                          <div>
                            <span className="cell-title">{it.name}</span>
                            <span className="cell-sub mono">{it.sku}</span>
                          </div>
                        </div>
                      </td>
                      <td className="num">
                        {it.quantity}
                        {it.returned_qty > 0 && <span className="cell-sub">{it.returned_qty} returned</span>}
                        {it.refunded_qty > 0 && <span className="cell-sub">{it.refunded_qty} refunded</span>}
                      </td>
                      <td className="num">{fmt(it.unit_price_cents)}</td>
                      <td className="num">{fmt(it.total_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="card-body stack-sm" style={{ gap: 8, borderTop: '1px solid var(--line)' }}>
              <div className="summary-row">
                <span>Subtotal</span>
                <span>{fmt(order.subtotal_cents)}</span>
              </div>
              {order.discount_cents > 0 && (
                <div className="summary-row discount">
                  <span>Discount{order.promo_code ? ` (${order.promo_code})` : ''}</span>
                  <span>−{fmt(order.discount_cents)}</span>
                </div>
              )}
              <div className="summary-row">
                <span>Shipping{order.shipping_method ? ` (${order.shipping_method})` : ''}</span>
                <span>{order.shipping_cents === 0 ? 'Free' : fmt(order.shipping_cents)}</span>
              </div>
              <div className="summary-row">
                <span>Tax</span>
                <span>{fmt(order.tax_cents)}</span>
              </div>
              <div className="summary-total">
                <span>Total</span>
                <span>{fmt(order.total_cents)}</span>
              </div>
              {order.refunded_cents > 0 && (
                <div className="summary-row">
                  <span>Refunded so far</span>
                  <span>−{fmt(order.refunded_cents)}</span>
                </div>
              )}
              <div className="summary-row">
                <span>Refundable now</span>
                <span>
                  <strong>{fmt(refundable_cents ?? 0)}</strong>
                </span>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h2>Activity</h2>
            </div>
            <div className="card-body stack-sm">
              {order.customer_note && (
                <Notice tone="neutral" icon="info">
                  <div>
                    <strong>Customer note:</strong> {order.customer_note}
                  </div>
                </Notice>
              )}
              <div className="timeline">
                {(events || []).map((e) => (
                  <div className="timeline-item" key={e.id}>
                    <span className="timeline-dot" />
                    <div>
                      <div className="timeline-title">
                        {e.type === 'note' ? 'Note' : humanize(e.to_status || e.type)}{' '}
                        {e.from_status && e.to_status && e.from_status !== e.to_status ? <span className="muted small">({humanize(e.from_status)} → {humanize(e.to_status)})</span> : null}
                      </div>
                      {e.message && <div className="small">{e.message}</div>}
                      <div className="timeline-meta">
                        {formatDateTime(e.created_at)} · {humanize(e.actor_type || 'system')}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="form-grid" style={{ marginTop: 8 }}>
                <Field label="Add an internal note" className="span-2">
                  <textarea className="textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Visible to staff only." />
                </Field>
              </div>
              <div>
                <button type="button" className="btn btn-sm btn-outline" disabled={!note.trim() || busy === 'note'} onClick={() => act('note', () => api.post(`/api/admin/orders/${order.id}/notes`, { note: note.trim() }), 'Note added.')}>
                  Add note
                </button>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h2>Payments</h2>
            </div>
            {(payments || []).length === 0 ? (
              <div className="table-empty">No payment records yet.</div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Provider</th>
                      <th>Reference</th>
                      <th className="num">Amount</th>
                      <th>Status</th>
                      <th>When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td>
                          {p.provider}
                          {p.test_mode ? ' (test)' : ''}
                        </td>
                        <td className="mono small">{p.provider_ref || '—'}</td>
                        <td className="num">{fmt(p.amount_cents)}</td>
                        <td>
                          <StatusBadge status={p.status} />
                        </td>
                        <td className="nowrap small muted">{formatDate(p.created_at, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-head">
              <h2>Refunds</h2>
              <Link to="/admin/refunds" className="link-arrow">
                All refunds
              </Link>
            </div>
            <div className="card-body stack">
              {(refunds || []).length === 0 ? (
                <p className="muted small">No refunds for this order.</p>
              ) : (
                <div className="stack-sm">
                  {refunds.map((r) => (
                    <div key={r.id} className="between" style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px' }}>
                      <div>
                        <div style={{ fontWeight: 600 }}>
                          <span className="mono">{r.refund_number}</span> · {fmt(r.amount_cents)}
                        </div>
                        <div className="small muted">
                          {r.reason || 'No reason recorded'} · {formatDateTime(r.created_at)}
                        </div>
                      </div>
                      <div className="row">
                        <StatusBadge status={r.status} />
                        {r.status === 'requested' && (
                          <>
                            <button type="button" className="btn btn-sm" disabled={busy === `rf-${r.id}`} onClick={() => act(`rf-${r.id}`, () => api.post(`/api/admin/refunds/${r.id}/approve`, { note: '' }), 'Refund approved and processed.')}>
                              Approve
                            </button>
                            <button type="button" className="btn btn-sm btn-outline" disabled={busy === `rf-${r.id}`} onClick={() => act(`rf-${r.id}`, () => api.post(`/api/admin/refunds/${r.id}/reject`, { note: 'Rejected by staff' }), 'Refund rejected.')}>
                              Reject
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {['paid', 'partially_refunded'].includes(order.payment_status) && (refundable_cents ?? 0) > 0 && (
                <form onSubmit={submitRefund} className="stack-sm" style={{ borderTop: '1px solid var(--line)', paddingTop: 14 }}>
                  <div className="form-grid">
                    <Field label="Refund amount (USD)" hint={`Up to ${fmt(refundable_cents)}`}>
                      <input className="input" type="number" min="0.01" step="0.01" max={centsToDollars(refundable_cents)} value={refund.amount} onChange={(e) => setRefund((r) => ({ ...r, amount: e.target.value }))} required />
                    </Field>
                    <Field label="Reason">
                      <input className="input" value={refund.reason} onChange={(e) => setRefund((r) => ({ ...r, reason: e.target.value }))} placeholder="Damaged item, customer return…" required minLength={3} />
                    </Field>
                  </div>
                  <div>
                    <button type="submit" className="btn btn-sm btn-outline" disabled={busy === 'refund'}>
                      {busy === 'refund' ? 'Requesting…' : 'Request refund'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h2>Cases</h2>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setCaseOpen(true)}>
                <Icon name="plus" size={14} /> New case
              </button>
            </div>
            <div className="card-body">
              {(cases || []).length === 0 ? (
                <p className="muted small">No cases linked to this order.</p>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Case</th>
                        <th>Type</th>
                        <th>Subject</th>
                        <th>Status</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {cases.map((c) => (
                        <tr key={c.id}>
                          <td className="mono">{c.case_number}</td>
                          <td>{humanize(c.type)}</td>
                          <td>{c.subject}</td>
                          <td>
                            <StatusBadge status={c.status} />
                          </td>
                          <td className="actions">
                            <Link to={`/admin/cases/${c.id}`} className="btn btn-sm btn-outline">
                              Open
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="card card-pad stack">
            <h2 className="card-title">Order actions</h2>
            <Field label="Next status">
              <select className="select" value={nextStatus} onChange={(e) => setNextStatus(e.target.value)}>
                {next.length === 0 && <option value="">No automatic next steps</option>}
                {next.map((s) => (
                  <option key={s} value={s}>
                    {s === 'confirmed' && order.payment_status !== 'paid' ? 'Confirmed — record offline payment' : humanize(s)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Note (optional)">
              <input className="input" value={statusNote} onChange={(e) => setStatusNote(e.target.value)} placeholder="Why is the status changing?" />
            </Field>
            <div className="row">
              <button type="button" className="btn btn-sm" disabled={!nextStatus || busy === 'transition'} onClick={transition}>
                {busy === 'transition' ? 'Updating…' : 'Update status'}
              </button>
              {next.includes('shipped') && (
                <button type="button" className="btn btn-sm btn-outline" onClick={() => setShipOpen(true)}>
                  <Icon name="truck" size={15} /> Mark shipped…
                </button>
              )}
              {next.includes('delivered') && (
                <button type="button" className="btn btn-sm btn-outline" disabled={busy === 'deliver'} onClick={() => act('deliver', () => api.post(`/api/admin/orders/${order.id}/deliver`, { note: '' }), 'Order marked as delivered.')}>
                  Mark delivered
                </button>
              )}
              {order.supplier_id && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  disabled={busy === 'resubmit'}
                  onClick={() => act('resubmit', async () => {
                    const res = await api.post(`/api/admin/orders/${order.id}/resubmit-supplier`, {});
                    if (!res.ok) throw new Error(res.error || 'Supplier submission failed.');
                  }, 'Order sent to supplier.')}
                >
                  Resubmit to supplier
                </button>
              )}
              {next.includes('on_hold') && (
                <button type="button" className="btn btn-sm btn-outline" disabled={busy === 'hold'} onClick={() => act('hold', () => api.post(`/api/admin/orders/${order.id}/hold`, { note: statusNote || 'Placed on hold by staff' }), 'Order placed on hold.')}>
                  Place on hold
                </button>
              )}
              {next.includes('cancelled') && (
                <DangerButton
                  confirmText="Cancel this order? Reserved stock is released and paid orders create a refund request."
                  disabled={busy === 'cancel'}
                  onConfirm={async () => {
                    try {
                      await act('cancel', () => api.post(`/api/admin/orders/${order.id}/cancel`, { reason: window.prompt('Reason for cancelling (optional):') || '' }), 'Order cancelled.');
                    } catch {
                      /* handled */
                    }
                  }}
                >
                  Cancel order
                </DangerButton>
              )}
            </div>
            {order.status === 'on_hold' && <p className="small muted">This order is on hold. Review the risk signals and cases, then confirm it or cancel it.</p>}
            {order.payment_status === 'pending' && next.includes('confirmed') && (
              <p className="small muted">Confirming an unpaid order records an offline (manual) payment for the full total.</p>
            )}
          </div>

          {order.carrier || order.tracking_number ? (
            <div className="card card-pad stack-sm">
              <h2 className="card-title">Tracking</h2>
              <dl className="kv">
                <dt>Carrier</dt>
                <dd>{order.carrier || '—'}</dd>
                <dt>Tracking number</dt>
                <dd>{order.tracking_number || '—'}</dd>
                <dt>Tracking link</dt>
                <dd>{order.tracking_url ? <a href={order.tracking_url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>{order.tracking_url}</a> : '—'}</dd>
              </dl>
            </div>
          ) : null}

          <div className="card card-pad stack-sm">
            <h2 className="card-title">Customer</h2>
            <dl className="kv">
              <dt>Name</dt>
              <dd>{addr.full_name || '—'}</dd>
              <dt>Email</dt>
              <dd>
                <a href={`mailto:${order.email}`} style={{ textDecoration: 'underline' }}>
                  {order.email}
                </a>
              </dd>
              <dt>Account</dt>
              <dd>{order.user_id ? <Link to={`/admin/customers/${order.user_id}`} style={{ textDecoration: 'underline' }}>View customer</Link> : 'Guest checkout'}</dd>
              <dt>IP address</dt>
              <dd className="mono small">{order.ip || '—'}</dd>
            </dl>
          </div>

          <div className="card card-pad stack-sm">
            <h2 className="card-title">Shipping address</h2>
            <p className="small" style={{ lineHeight: 1.6 }}>
              {[addr.full_name, addr.line1, addr.line2, addr.city, addr.region, addr.postal_code, addr.country].filter(Boolean).join(', ') || '—'}
              {addr.phone ? (
                <>
                  <br />
                  {addr.phone}
                </>
              ) : null}
            </p>
            <h2 className="card-title" style={{ marginTop: 8 }}>
              Billing address
            </h2>
            <p className="small" style={{ lineHeight: 1.6 }}>
              {[bill.full_name, bill.line1, bill.line2, bill.city, bill.region, bill.postal_code, bill.country].filter(Boolean).join(', ') || '—'}
            </p>
          </div>

          <div className="card card-pad stack-sm">
            <h2 className="card-title">Fulfilment</h2>
            <dl className="kv">
              <dt>Shipping method</dt>
              <dd>{order.shipping_method || '—'}</dd>
              <dt>Fulfilment status</dt>
              <dd>
                <StatusBadge status={order.fulfillment_status} />
              </dd>
              <dt>Supplier</dt>
              <dd>{supplier ? `${supplier.name} (${supplier.adapter})` : 'Manual fulfilment'}</dd>
              <dt>Supplier reference</dt>
              <dd className="mono small">{order.supplier_order_ref || '—'}</dd>
            </dl>
          </div>
        </div>
      </div>

      <Modal
        open={shipOpen}
        title="Mark as shipped"
        onClose={() => setShipOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setShipOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="ship-form" className="btn" disabled={busy === 'ship'}>
              {busy === 'ship' ? 'Saving…' : 'Mark shipped'}
            </button>
          </>
        }
      >
        <form id="ship-form" onSubmit={submitShip} className="stack-sm" noValidate>
          <div className="form-grid">
            <Field label="Carrier">
              <input className="input" value={ship.carrier} onChange={(e) => setShip((s) => ({ ...s, carrier: e.target.value }))} placeholder="DHL, Royal Mail, USPS…" />
            </Field>
            <Field label="Tracking number">
              <input className="input" value={ship.tracking_number} onChange={(e) => setShip((s) => ({ ...s, tracking_number: e.target.value }))} />
            </Field>
            <Field label="Tracking URL" hint="Must start with http:// or https://" className="span-2">
              <input className="input" value={ship.tracking_url} onChange={(e) => setShip((s) => ({ ...s, tracking_url: e.target.value }))} placeholder="https://…" />
            </Field>
            <Field label="Note (optional)" className="span-2">
              <input className="input" value={ship.note} onChange={(e) => setShip((s) => ({ ...s, note: e.target.value }))} />
            </Field>
          </div>
          <p className="small muted">The customer receives a shipment email with these details. Stock is committed when the order is fulfilled.</p>
        </form>
      </Modal>

      <Modal
        open={caseOpen}
        title="New case for this order"
        onClose={() => setCaseOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setCaseOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="order-case-form" className="btn" disabled={busy === 'case'}>
              {busy === 'case' ? 'Creating…' : 'Create case'}
            </button>
          </>
        }
      >
        <form id="order-case-form" onSubmit={submitCase} className="stack-sm" noValidate>
          <div className="form-grid">
            <Field label="Type">
              <select className="select" value={caseForm.type} onChange={(e) => setCaseForm((f) => ({ ...f, type: e.target.value }))}>
                {CASE_TYPE_OPTIONS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Priority">
              <select className="select" value={caseForm.priority} onChange={(e) => setCaseForm((f) => ({ ...f, priority: e.target.value }))}>
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </Field>
            <Field label="Subject" className="span-2">
              <input className="input" value={caseForm.subject} onChange={(e) => setCaseForm((f) => ({ ...f, subject: e.target.value }))} required minLength={3} />
            </Field>
            <Field label="Description" className="span-2">
              <textarea className="textarea" rows={4} value={caseForm.description} onChange={(e) => setCaseForm((f) => ({ ...f, description: e.target.value }))} />
            </Field>
          </div>
        </form>
      </Modal>
    </>
  );
}

/* ================================ cases list ================================ */

export function Cases() {
  useDocumentTitle('Cases');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState(() => searchParams.get('status') || 'active');
  const [group, setGroup] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ type: 'complaint', order_id: '', customer_email: '', subject: '', description: '', priority: 'normal', amount: '' });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);
  const q = useDebounced(search);
  const apiStatus = status === 'all' ? '' : status;
  const { data, loading, error, reload } = useApi(`/api/admin/cases${qs({ status: apiStatus, group, q, page, limit: 25 })}`);

  useEffect(() => {
    setPage(1);
  }, [status, group, q]);

  const items = data?.items || [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (data?.limit || 25)));

  async function create(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const res = await api.post('/api/admin/cases', {
        type: form.type,
        order_id: form.order_id ? Number(form.order_id) : null,
        customer_email: form.customer_email.trim(),
        subject: form.subject.trim(),
        description: form.description,
        priority: form.priority,
        amount_cents: dollarsToCents(form.amount || '0'),
      });
      navigate(`/admin/cases/${res.case.id}`);
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Operations cases"
        subtitle="Returns, RMAs, damaged claims, disputes, chargebacks, fraud alerts, duplicate orders and supplier issues — tracked in one queue."
        actions={
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setForm({ type: 'complaint', order_id: '', customer_email: '', subject: '', description: '', priority: 'normal', amount: '' });
              setFormError(null);
              setOpen(true);
            }}
          >
            <Icon name="plus" size={15} /> New case
          </button>
        }
      />
      <div className="toolbar">
        <div className="toolbar-group">
          <input className="input" type="search" placeholder="Case number, subject or email" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search cases" />
          <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
            <option value="active">Active (not closed)</option>
            <option value="all">All statuses</option>
            {CASE_STATUS_OPTIONS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <select className="select" value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Filter by group">
            <option value="">All groups</option>
            <option value="returns">Returns</option>
            <option value="orders">Orders</option>
            <option value="risk">Risk &amp; fraud</option>
            <option value="service">Service</option>
            <option value="suppliers">Suppliers</option>
          </select>
        </div>
      </div>
      {error ? (
        <ErrorNote error={error} onRetry={reload} />
      ) : (
        <>
          <div className="card table-card">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Case</th>
                    <th>Type</th>
                    <th>Subject</th>
                    <th>Customer</th>
                    <th>Priority</th>
                    <th>Status</th>
                    <th>Opened</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {loading && !data ? (
                    <tr>
                      <td colSpan={8} className="table-empty">
                        Loading cases…
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="table-empty">
                        No cases match these filters.
                      </td>
                    </tr>
                  ) : (
                    items.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <Link to={`/admin/cases/${c.id}`} className="cell-title mono">
                            {c.case_number}
                          </Link>
                          {c.rma_number && <span className="cell-sub mono">{c.rma_number}</span>}
                        </td>
                        <td>{c.type_label || humanize(c.type)}</td>
                        <td style={{ maxWidth: 280 }}>{c.subject}</td>
                        <td className="small">{c.customer_email || '—'}</td>
                        <td>
                          <StatusBadge status={c.priority} />
                        </td>
                        <td>
                          <StatusBadge status={c.status} label={c.status_label} />
                        </td>
                        <td className="nowrap small muted">{formatDate(c.created_at)}</td>
                        <td className="actions">
                          <Link to={`/admin/cases/${c.id}`} className="btn btn-sm btn-outline">
                            Open
                          </Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination page={page} pages={pages} onChange={setPage} />
        </>
      )}

      <Modal
        open={open}
        title="New operations case"
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="new-case-form" className="btn" disabled={busy}>
              {busy ? 'Creating…' : 'Create case'}
            </button>
          </>
        }
      >
        <form id="new-case-form" onSubmit={create} className="stack-sm" noValidate>
          {formError && <ErrorNote error={formError} />}
          <div className="form-grid">
            <Field label="Type">
              <select className="select" value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))}>
                {CASE_TYPE_OPTIONS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Priority">
              <select className="select" value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))}>
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </Field>
            <Field label="Order ID (optional)" hint="Links the case to an order.">
              <input className="input" type="number" min="1" value={form.order_id} onChange={(e) => setForm((f) => ({ ...f, order_id: e.target.value }))} placeholder="e.g. 12" />
            </Field>
            <Field label="Customer email (optional)">
              <input className="input" type="email" value={form.customer_email} onChange={(e) => setForm((f) => ({ ...f, customer_email: e.target.value }))} />
            </Field>
            <Field label="Amount (USD, optional)" hint="For claims or disputes with a value.">
              <input className="input" type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} />
            </Field>
            <Field label="Subject" className="span-2">
              <input className="input" value={form.subject} onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))} required minLength={3} />
            </Field>
            <Field label="Description" className="span-2">
              <textarea className="textarea" rows={4} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
            </Field>
          </div>
        </form>
      </Modal>
    </>
  );
}

/* ================================ case detail ================================ */

export function CaseDetail() {
  const { id } = useParams();
  const { formatBase, toast } = useStore();
  const { data: c, loading, error, reload } = useApi(`/api/admin/cases/${id}`);
  const [busy, setBusy] = useState('');
  const [update, setUpdate] = useState({ status: '', priority: '', note: '', resolution: '' });
  const [note, setNote] = useState('');
  const [refund, setRefund] = useState({ amount: '', reason: '', approve: false });
  useDocumentTitle(c ? `Case ${c.case_number}` : 'Case');

  useEffect(() => {
    if (c) setUpdate({ status: c.status, priority: c.priority || 'normal', note: '', resolution: c.resolution || '' });
    if (c && !refund.amount) setRefund((r) => ({ ...r, amount: centsToDollars(c.amount_cents || c.order?.total_cents || 0) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c?.id]);

  if (loading && !c) return <Loader label="Loading case…" />;
  if (error) {
    return (
      <>
        <Link to="/admin/cases" className="back-link">
          <Icon name="arrow-left" size={16} /> Cases
        </Link>
        <ErrorNote error={error} onRetry={reload} />
      </>
    );
  }
  const fmt = (cents) => formatBase(cents, c.order?.currency || 'USD');
  const isReturn = (c.return_items || []).length > 0;

  async function act(key, fn, msg) {
    setBusy(key);
    try {
      await fn();
      if (msg) toast(msg, 'success');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy('');
    }
  }

  const saveUpdate = (e) => {
    e.preventDefault();
    act('update', () => api.patch(`/api/admin/cases/${c.id}`, update), 'Case updated.');
  };
  const addNote = (e) => {
    e.preventDefault();
    act('note', () => api.post(`/api/admin/cases/${c.id}/events`, { note: note.trim(), type: 'note' }), 'Note added.').then(() => setNote(''));
  };
  const receive = () => act('receive', () => api.post(`/api/admin/cases/${c.id}/receive`, { restock: true, note: '' }), 'Returned items received and restocked.');
  const submitRefund = (e) => {
    e.preventDefault();
    act('refund', () => api.post(`/api/admin/cases/${c.id}/refund`, { amount_cents: dollarsToCents(refund.amount), reason: refund.reason.trim(), approve: refund.approve }), refund.approve ? 'Refund approved and processed.' : 'Refund requested.');
  };

  return (
    <>
      <Link to="/admin/cases" className="back-link">
        <Icon name="arrow-left" size={16} /> Cases
      </Link>
      <PageHead
        title={c.subject}
        subtitle={`${c.case_number} · ${c.type_label || humanize(c.type)} · opened ${formatDate(c.created_at, true)}`}
        actions={
          <>
            <StatusBadge status={c.status} label={c.status_label} />
            <StatusBadge status={c.priority} label={`${humanize(c.priority)} priority`} />
            {c.rma_number && <span className="badge badge-info mono">{c.rma_number}</span>}
          </>
        }
      />

      <div className="detail-grid">
        <div className="stack">
          <div className="card card-pad stack-sm">
            <h2 className="card-title">Details</h2>
            <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.65, fontSize: '.93rem' }}>{c.description || 'No description was added.'}</p>
            <dl className="kv" style={{ marginTop: 8 }}>
              <dt>Customer</dt>
              <dd>{c.customer_email || '—'}</dd>
              <dt>Linked order</dt>
              <dd>{c.order ? <Link to={`/admin/orders/${c.order.id}`} style={{ textDecoration: 'underline' }} className="mono">{c.order.order_number}</Link> : '—'}</dd>
              <dt>Amount</dt>
              <dd>{fmt(c.amount_cents || 0)}</dd>
              {c.resolution && (
                <>
                  <dt>Resolution</dt>
                  <dd>{c.resolution}</dd>
                </>
              )}
            </dl>
          </div>

          {isReturn && (
            <div className="card table-card">
              <div className="card-head">
                <h2>Returned items</h2>
                {c.status === 'approved' && (
                  <DangerButton className="btn btn-sm btn-outline" confirmText="Mark the returned items as received and restock them?" onConfirm={receive} disabled={busy === 'receive'}>
                    {busy === 'receive' ? 'Receiving…' : 'Receive return & restock'}
                  </DangerButton>
                )}
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>SKU</th>
                      <th className="num">Qty</th>
                      <th className="num">Unit price</th>
                      <th>Customer reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.return_items.map((ri) => (
                      <tr key={ri.id}>
                        <td>{ri.product_name}</td>
                        <td className="mono small">{ri.sku}</td>
                        <td className="num">{ri.quantity}</td>
                        <td className="num">{fmt(ri.unit_price_cents)}</td>
                        <td className="small muted">{ri.reason || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="card card-pad stack">
            <h2 className="card-title">Refunds for this case</h2>
            {(c.refunds || []).length === 0 ? (
              <p className="muted small">No refunds have been requested from this case.</p>
            ) : (
              <div className="stack-sm">
                {c.refunds.map((r) => (
                  <div key={r.id} className="between" style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px' }}>
                    <div>
                      <div style={{ fontWeight: 600 }}>
                        <span className="mono">{r.refund_number}</span> · {fmt(r.amount_cents)}
                      </div>
                      <div className="small muted">
                        {r.reason || 'No reason recorded'} · {formatDateTime(r.created_at)}
                      </div>
                    </div>
                    <StatusBadge status={r.status} />
                  </div>
                ))}
              </div>
            )}
            {c.order && ['paid', 'partially_refunded'].includes(c.order.payment_status) && (
              <form onSubmit={submitRefund} className="stack-sm" style={{ borderTop: '1px solid var(--line)', paddingTop: 14 }}>
                <div className="form-grid">
                  <Field label="Refund amount (USD)">
                    <input className="input" type="number" min="0.01" step="0.01" value={refund.amount} onChange={(e) => setRefund((r) => ({ ...r, amount: e.target.value }))} required />
                  </Field>
                  <Field label="Reason">
                    <input className="input" value={refund.reason} onChange={(e) => setRefund((r) => ({ ...r, reason: e.target.value }))} placeholder="Return received, damaged item…" required minLength={3} />
                  </Field>
                </div>
                <label className="checkbox">
                  <input type="checkbox" checked={refund.approve} onChange={(e) => setRefund((r) => ({ ...r, approve: e.target.checked }))} />
                  <span>Approve and process the refund immediately (otherwise it goes to the refunds queue for approval)</span>
                </label>
                <div>
                  <button type="submit" className="btn btn-sm btn-outline" disabled={busy === 'refund'}>
                    {busy === 'refund' ? 'Processing…' : refund.approve ? 'Refund now' : 'Request refund'}
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="card card-pad stack">
            <h2 className="card-title">History</h2>
            <div className="timeline">
              {(c.events || []).map((e) => (
                <div className="timeline-item" key={e.id}>
                  <span className="timeline-dot" />
                  <div>
                    <div className="timeline-title">{humanize(e.type)}</div>
                    {e.note && <div className="small" style={{ whiteSpace: 'pre-wrap' }}>{e.note}</div>}
                    <div className="timeline-meta">
                      {formatDateTime(e.created_at)} · {humanize(e.actor_type || 'system')}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <form onSubmit={addNote} className="stack-sm" style={{ borderTop: '1px solid var(--line)', paddingTop: 14 }}>
              <Field label="Add an internal note">
                <textarea className="textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Visible to staff only." />
              </Field>
              <div>
                <button type="submit" className="btn btn-sm btn-outline" disabled={!note.trim() || busy === 'note'}>
                  Add note
                </button>
              </div>
            </form>
          </div>
        </div>

        <div className="stack">
          <form className="card card-pad stack" onSubmit={saveUpdate}>
            <h2 className="card-title">Update case</h2>
            <Field label="Status" hint="Customers are emailed when you set awaiting customer, awaiting supplier, approved, rejected or resolved.">
              <select className="select" value={update.status} onChange={(e) => setUpdate((u) => ({ ...u, status: e.target.value }))}>
                {CASE_STATUS_OPTIONS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Priority">
              <select className="select" value={update.priority} onChange={(e) => setUpdate((u) => ({ ...u, priority: e.target.value }))}>
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </Field>
            <Field label="Message to customer (optional)" hint="Sent in the status email.">
              <textarea className="textarea" rows={3} value={update.note} onChange={(e) => setUpdate((u) => ({ ...u, note: e.target.value }))} />
            </Field>
            <Field label="Internal resolution notes (optional)">
              <textarea className="textarea" rows={2} value={update.resolution} onChange={(e) => setUpdate((u) => ({ ...u, resolution: e.target.value }))} />
            </Field>
            <div>
              <button type="submit" className="btn btn-sm" disabled={busy === 'update'}>
                {busy === 'update' ? 'Saving…' : 'Save update'}
              </button>
            </div>
            {c.type === 'fraud_alert' || c.type === 'duplicate_order' ? (
              <p className="small muted">This case was opened automatically by the fraud or duplicate-order checks. Review the linked order before you resolve it.</p>
            ) : null}
          </form>
        </div>
      </div>
    </>
  );
}

/* ================================ refunds list ================================ */

export function Refunds() {
  useDocumentTitle('Refunds');
  const { formatBase, toast } = useStore();
  const [status, setStatus] = useState('requested');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(null);
  const { data, loading, error, reload } = useApi(`/api/admin/refunds${qs({ status: status === 'all' ? '' : status, page })}`);

  useEffect(() => {
    setPage(1);
  }, [status]);

  async function decide(r, action) {
    setBusy(r.id);
    try {
      await api.post(`/api/admin/refunds/${r.id}/${action}`, { note: action === 'approve' ? 'Approved by staff' : 'Rejected by staff' });
      toast(action === 'approve' ? 'Refund approved and processed.' : 'Refund rejected.', 'success');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy(null);
    }
  }

  const items = data?.items || [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (data?.limit || 25)));

  return (
    <>
      <PageHead title="Refunds" subtitle="Refund requests wait here until a staff member approves or rejects them. Approved refunds go back to the original payment method." />
      <div className="toolbar">
        <div className="toolbar-group">
          <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter refunds by status">
            <option value="requested">Requested (needs review)</option>
            <option value="all">All refunds</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="failed">Failed</option>
          </select>
        </div>
      </div>
      {error ? (
        <ErrorNote error={error} onRetry={reload} />
      ) : (
        <>
          <div className="card table-card">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Refund</th>
                    <th>Order</th>
                    <th className="num">Amount</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th>Requested</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {loading && !data ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        Loading refunds…
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        No refunds in this view.
                      </td>
                    </tr>
                  ) : (
                    items.map((r) => (
                      <tr key={r.id}>
                        <td className="mono">{r.refund_number}</td>
                        <td>
                          <Link to={`/admin/orders/${r.order_id}`} className="cell-title">
                            {r.order_number || `Order #${r.order_id}`}
                          </Link>
                          {r.case_id && <span className="cell-sub">From a case</span>}
                        </td>
                        <td className="num">{formatBase(r.amount_cents, r.currency || 'USD')}</td>
                        <td style={{ maxWidth: 260 }} className="small">
                          {r.reason || '—'}
                        </td>
                        <td>
                          <StatusBadge status={r.status} />
                        </td>
                        <td className="nowrap small muted">{formatDate(r.created_at, true)}</td>
                        <td className="actions">
                          {r.status === 'requested' && (
                            <>
                              <button type="button" className="btn btn-sm" disabled={busy === r.id} onClick={() => decide(r, 'approve')}>
                                Approve
                              </button>{' '}
                              <button type="button" className="btn btn-sm btn-outline" disabled={busy === r.id} onClick={() => decide(r, 'reject')}>
                                Reject
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination page={page} pages={pages} onChange={setPage} />
        </>
      )}
    </>
  );
}

export { toneForStatus };
