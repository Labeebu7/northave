import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, errorMessage, qs } from '../../lib/api.js';
import { useApi, useDocumentTitle, useStore } from '../../lib/store.jsx';
import { DangerButton, ErrorNote, Field, Loader, Notice, PageHead, Pagination, StatusBadge } from '../../components/UI.jsx';
import { Icon } from '../../components/Icons.jsx';
import { formatDate, formatDateTime, humanize } from '../../lib/format.js';

function useDebounced(value, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/* ================================ customers ================================ */

export function Customers() {
  useDocumentTitle('Customers');
  const { formatBase } = useStore();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const { data, loading, error, reload } = useApi(`/api/admin/customers${qs({ q, page, limit: 25 })}`);

  useEffect(() => {
    setPage(1);
  }, [q]);

  const items = data?.items || [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (data?.limit || 25)));

  return (
    <>
      <PageHead title="Customers" subtitle="People who created an account. Open a customer to see their orders, cases, tickets and consents." />
      <div className="toolbar">
        <div className="toolbar-group">
          <input className="input" type="search" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search customers" />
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
                    <th>Customer</th>
                    <th>Status</th>
                    <th className="num">Orders</th>
                    <th className="num">Lifetime spend</th>
                    <th>Marketing</th>
                    <th>Joined</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {loading && !data ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        Loading customers…
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        {q ? 'No customers match that search.' : 'No customer accounts yet.'}
                      </td>
                    </tr>
                  ) : (
                    items.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <Link to={`/admin/customers/${c.id}`} className="cell-title">
                            {c.name}
                          </Link>
                          <span className="cell-sub">{c.email}</span>
                        </td>
                        <td>
                          <StatusBadge status={c.status} />
                        </td>
                        <td className="num">{c.order_count}</td>
                        <td className="num">{formatBase(c.spend_cents)}</td>
                        <td>{c.marketing_consent ? <span className="badge badge-success">Opted in</span> : <span className="muted small">—</span>}</td>
                        <td className="nowrap small muted">{formatDate(c.created_at)}</td>
                        <td className="actions">
                          <Link to={`/admin/customers/${c.id}`} className="btn btn-sm btn-outline">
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

export function CustomerDetail() {
  const { id } = useParams();
  const { formatBase, toast } = useStore();
  const { data, loading, error, reload } = useApi(`/api/admin/customers/${id}`);
  const [busy, setBusy] = useState(false);
  useDocumentTitle(data?.customer ? data.customer.name : 'Customer');

  if (loading && !data) return <Loader label="Loading customer…" />;
  if (error) {
    return (
      <>
        <Link to="/admin/customers" className="back-link">
          <Icon name="arrow-left" size={16} /> Customers
        </Link>
        <ErrorNote error={error} onRetry={reload} />
      </>
    );
  }
  const { customer, orders, summary, tickets, cases, consents, addresses, data_requests } = data;

  async function setStatus(status) {
    setBusy(true);
    try {
      await api.patch(`/api/admin/customers/${customer.id}`, { status });
      toast(status === 'disabled' ? 'Customer account disabled and signed out.' : 'Customer account re-enabled.', 'success');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Link to="/admin/customers" className="back-link">
        <Icon name="arrow-left" size={16} /> Customers
      </Link>
      <PageHead
        title={customer.name}
        subtitle={`${customer.email} · customer since ${formatDate(customer.created_at)}`}
        actions={
          <>
            <StatusBadge status={customer.status} />
            {customer.status === 'active' ? (
              <DangerButton confirmText="Disable this customer? They will be signed out and cannot sign in." onConfirm={() => setStatus('disabled')}>
                Disable account
              </DangerButton>
            ) : (
              <button type="button" className="btn btn-sm btn-outline" disabled={busy} onClick={() => setStatus('active')}>
                Re-enable account
              </button>
            )}
          </>
        }
      />

      <div className="stat-grid">
        <div className="stat">
          <div className="stat-label">Orders</div>
          <div className="stat-value">{summary?.orders ?? 0}</div>
          <div className="stat-hint">All time</div>
        </div>
        <div className="stat">
          <div className="stat-label">Lifetime spend</div>
          <div className="stat-value">{formatBase(summary?.spend_cents ?? 0)}</div>
          <div className="stat-hint">Paid orders, after refunds</div>
        </div>
        <div className="stat">
          <div className="stat-label">Marketing consent</div>
          <div className="stat-value" style={{ fontSize: '1.2rem' }}>
            {customer.marketing_consent ? 'Opted in' : 'Not opted in'}
          </div>
          <div className="stat-hint">Consent records below</div>
        </div>
        <div className="stat">
          <div className="stat-label">Last sign-in</div>
          <div className="stat-value" style={{ fontSize: '1.2rem' }}>
            {customer.last_login_at ? formatDate(customer.last_login_at) : 'Never'}
          </div>
          <div className="stat-hint">Phone: {customer.phone || '—'}</div>
        </div>
      </div>

      <div className="stack">
        <div className="card table-card">
          <div className="card-head">
            <h2>Orders</h2>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Status</th>
                  <th>Payment</th>
                  <th className="num">Total</th>
                  <th>Date</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {orders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="table-empty">
                      No orders yet.
                    </td>
                  </tr>
                ) : (
                  orders.map((o) => (
                    <tr key={o.id}>
                      <td>
                        <Link to={`/admin/orders/${o.id}`} className="cell-title mono">
                          {o.order_number}
                        </Link>
                      </td>
                      <td>
                        <StatusBadge status={o.status} label={o.status_label} />
                      </td>
                      <td>
                        <StatusBadge status={o.payment_status} />
                      </td>
                      <td className="num">{formatBase(o.total_cents, o.currency || 'USD')}</td>
                      <td className="nowrap small muted">{formatDate(o.created_at)}</td>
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

        <div className="grid-2">
          <div className="card">
            <div className="card-head">
              <h2>Support tickets</h2>
            </div>
            <div className="card-body stack-sm">
              {tickets.length === 0 ? (
                <p className="muted small">No support tickets.</p>
              ) : (
                tickets.map((t) => (
                  <Link key={t.id} to={`/admin/tickets/${t.id}`} className="between" style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '9px 12px' }}>
                    <span>
                      <span className="mono small">{t.ticket_number}</span> · {t.subject}
                    </span>
                    <StatusBadge status={t.status} />
                  </Link>
                ))
              )}
            </div>
          </div>
          <div className="card">
            <div className="card-head">
              <h2>Cases</h2>
            </div>
            <div className="card-body stack-sm">
              {cases.length === 0 ? (
                <p className="muted small">No cases.</p>
              ) : (
                cases.map((c) => (
                  <Link key={c.id} to={`/admin/cases/${c.id}`} className="between" style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '9px 12px' }}>
                    <span>
                      <span className="mono small">{c.case_number}</span> · {c.subject}
                    </span>
                    <StatusBadge status={c.status} />
                  </Link>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="grid-2">
          <div className="card">
            <div className="card-head">
              <h2>Saved addresses</h2>
            </div>
            <div className="card-body stack-sm">
              {addresses.length === 0 ? (
                <p className="muted small">No saved addresses.</p>
              ) : (
                addresses.map((a) => (
                  <div key={a.id} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px' }} className="small">
                    <strong>{a.label || a.full_name}</strong> — {[a.line1, a.line2, a.city, a.region, a.postal_code, a.country].filter(Boolean).join(', ')}
                  </div>
                ))
              )}
            </div>
          </div>
          <div className="card">
            <div className="card-head">
              <h2>Consent &amp; data requests</h2>
            </div>
            <div className="card-body stack-sm">
              {consents.length === 0 && data_requests.length === 0 && <p className="muted small">No consent or privacy request records.</p>}
              {data_requests.map((d) => (
                <div key={`dr-${d.id}`} className="small">
                  <span className="badge badge-info">Data {d.type}</span> {d.status} · {formatDate(d.created_at, true)}
                </div>
              ))}
              {consents.map((c, i) => (
                <div key={i} className="small">
                  <span className={`badge ${c.granted ? 'badge-success' : 'badge-neutral'}`}>{c.granted ? 'Granted' : 'Withdrawn'}</span> {humanize(c.type)} ({c.version}) · {formatDate(c.created_at, true)}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/* ================================ tickets ================================ */

export function Tickets() {
  useDocumentTitle('Support tickets');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const { data, loading, error, reload } = useApi(`/api/admin/tickets${qs({ q, status, page, limit: 25 })}`);

  useEffect(() => {
    setPage(1);
  }, [q, status]);

  const items = data?.items || [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (data?.limit || 25)));

  return (
    <>
      <PageHead title="Support tickets" subtitle="Requests from customers. Reply by email from the ticket page, or add an internal note for the team." />
      <div className="toolbar">
        <div className="toolbar-group">
          <input className="input" type="search" placeholder="Ticket, subject or email" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search tickets" />
          <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
            <option value="">All statuses</option>
            <option value="open">Open</option>
            <option value="pending">Pending</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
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
                    <th>Ticket</th>
                    <th>Subject</th>
                    <th>Customer</th>
                    <th>Order</th>
                    <th>Status</th>
                    <th>Updated</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {loading && !data ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        Loading tickets…
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        No tickets match these filters.
                      </td>
                    </tr>
                  ) : (
                    items.map((t) => (
                      <tr key={t.id}>
                        <td>
                          <Link to={`/admin/tickets/${t.id}`} className="cell-title mono">
                            {t.ticket_number}
                          </Link>
                          <span className="cell-sub">{t.message_count} message(s)</span>
                        </td>
                        <td style={{ maxWidth: 280 }}>
                          {t.subject}
                          <span className="cell-sub">{humanize(t.category)}</span>
                        </td>
                        <td className="small">
                          {t.name}
                          <span className="cell-sub">{t.email}</span>
                        </td>
                        <td className="mono small">{t.order_number || '—'}</td>
                        <td>
                          <StatusBadge status={t.status} />
                        </td>
                        <td className="nowrap small muted">{formatDate(t.updated_at || t.created_at)}</td>
                        <td className="actions">
                          <Link to={`/admin/tickets/${t.id}`} className="btn btn-sm btn-outline">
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

export function TicketDetail() {
  const { id } = useParams();
  const { toast } = useStore();
  const { data, loading, error, reload } = useApi(`/api/admin/tickets/${id}`);
  const [reply, setReply] = useState({ body: '', is_internal: false, status: '' });
  const [busy, setBusy] = useState(false);
  useDocumentTitle(data?.ticket ? `Ticket ${data.ticket.ticket_number}` : 'Ticket');

  if (loading && !data) return <Loader label="Loading ticket…" />;
  if (error) {
    return (
      <>
        <Link to="/admin/tickets" className="back-link">
          <Icon name="arrow-left" size={16} /> Support tickets
        </Link>
        <ErrorNote error={error} onRetry={reload} />
      </>
    );
  }
  const { ticket, messages, order, customer } = data;

  async function send(e) {
    e.preventDefault();
    if (!reply.body.trim()) return;
    setBusy(true);
    try {
      await api.post(`/api/admin/tickets/${ticket.id}/replies`, { body: reply.body.trim(), is_internal: reply.is_internal, status: reply.status || undefined });
      toast(reply.is_internal ? 'Internal note added.' : 'Reply sent to the customer.', 'success');
      setReply({ body: '', is_internal: false, status: '' });
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Link to="/admin/tickets" className="back-link">
        <Icon name="arrow-left" size={16} /> Support tickets
      </Link>
      <PageHead
        title={ticket.subject}
        subtitle={`${ticket.ticket_number} · ${ticket.name} <${ticket.email}> · opened ${formatDate(ticket.created_at, true)}`}
        actions={
          <>
            <StatusBadge status={ticket.status} />
            <StatusBadge status={ticket.priority} label={`${humanize(ticket.priority)} priority`} />
          </>
        }
      />

      <div className="detail-grid">
        <div className="stack">
          <div className="card card-pad stack">
            <div className="ticket-thread">
              {messages.map((m) => (
                <div key={m.id} className={`ticket-message ${m.is_internal ? 'internal' : m.author_type === 'customer' ? 'customer' : 'staff'}`} style={{ maxWidth: m.is_internal ? '100%' : undefined }}>
                  <div className="ticket-message-meta">
                    {m.is_internal ? 'Internal note' : m.author_type === 'customer' ? m.author_name || 'Customer' : m.author_name || 'Staff'} · {formatDateTime(m.created_at)}
                  </div>
                  <div className="ticket-message-body">{m.body}</div>
                </div>
              ))}
            </div>
          </div>

          <form className="card card-pad stack" onSubmit={send}>
            <h2 className="card-title">Reply</h2>
            <Field label="Message">
              <textarea className="textarea" rows={5} value={reply.body} onChange={(e) => setReply((r) => ({ ...r, body: e.target.value }))} placeholder="Write your reply to the customer…" />
            </Field>
            <div className="form-grid">
              <Field label="Set status after sending">
                <select className="select" value={reply.status} onChange={(e) => setReply((r) => ({ ...r, status: e.target.value }))}>
                  <option value="">Automatic ({reply.is_internal ? 'unchanged' : ticket.status === 'open' ? 'pending' : ticket.status})</option>
                  <option value="open">Open</option>
                  <option value="pending">Pending (waiting on customer)</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
              </Field>
              <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 10 }}>
                <label className="checkbox">
                  <input type="checkbox" checked={reply.is_internal} onChange={(e) => setReply((r) => ({ ...r, is_internal: e.target.checked }))} />
                  <span>Internal note (not emailed to the customer)</span>
                </label>
              </div>
            </div>
            <div className="row">
              <button type="submit" className="btn" disabled={busy || !reply.body.trim()}>
                {busy ? 'Sending…' : reply.is_internal ? 'Add internal note' : 'Send reply'}
              </button>
              <Link to={`/admin/ai?ticket=${ticket.id}`} className="btn btn-ghost btn-sm">
                <Icon name="sparkle" size={15} /> Draft with AI
              </Link>
            </div>
            {ticket.status === 'closed' && <p className="small muted">This ticket is closed. Replying reopens it if you choose an open status.</p>}
          </form>
        </div>

        <div className="stack">
          <div className="card card-pad stack-sm">
            <h2 className="card-title">Customer</h2>
            <dl className="kv">
              <dt>Name</dt>
              <dd>{ticket.name}</dd>
              <dt>Email</dt>
              <dd>
                <a href={`mailto:${ticket.email}`} style={{ textDecoration: 'underline' }}>
                  {ticket.email}
                </a>
              </dd>
              <dt>Account</dt>
              <dd>{customer ? <Link to={`/admin/customers/${customer.id}`} style={{ textDecoration: 'underline' }}>View customer</Link> : 'Guest'}</dd>
              <dt>Category</dt>
              <dd>{humanize(ticket.category)}</dd>
            </dl>
          </div>
          {order && (
            <div className="card card-pad stack-sm">
              <h2 className="card-title">Linked order</h2>
              <Link to={`/admin/orders/${order.id}`} className="link-arrow" style={{ alignSelf: 'flex-start' }}>
                {order.order_number} <Icon name="arrow-right" size={15} />
              </Link>
              <div className="row" style={{ marginTop: 6 }}>
                <StatusBadge status={order.status} />
                <StatusBadge status={order.payment_status} />
              </div>
            </div>
          )}
          {!customer && !order && (
            <Notice tone="neutral" icon="info">
              This request came from a guest. Verify the email address before sharing order details.
            </Notice>
          )}
        </div>
      </div>
    </>
  );
}
