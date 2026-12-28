import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage, qs } from '../lib/api.js';
import { useApi, useDocumentTitle, useStore } from '../lib/store.jsx';
import { Empty, ErrorNote, Field, Loader, Notice, StatusBadge } from '../components/UI.jsx';
import { Icon } from '../components/Icons.jsx';
import { formatDate, formatDateTime, humanize } from '../lib/format.js';

export function OrderItemsTable({ items = [], format }) {
  return (
    <div className="cart-lines" style={{ borderTop: 0 }}>
      {items.map((it) => (
        <div className="cart-line" key={it.id || `${it.sku}-${it.name}`} style={{ gridTemplateColumns: '62px 1fr auto', padding: '14px 0' }}>
          <div className="cart-line-img" style={{ width: 62, height: 70 }}>
            {it.image_url ? <img src={it.image_url} alt="" /> : null}
          </div>
          <div>
            <div className="cart-line-name" style={{ fontSize: '1.02rem' }}>
              {it.product_slug || it.slug ? <Link to={`/products/${it.product_slug || it.slug}`}>{it.name}</Link> : it.name}
            </div>
            <div className="cart-line-meta" style={{ margin: '2px 0 0' }}>
              Qty {it.quantity} · {format(it.unit_price_cents)} each
              {it.returned_qty > 0 ? ` · ${it.returned_qty} returned` : ''}
              {it.refunded_qty > 0 ? ` · ${it.refunded_qty} refunded` : ''}
            </div>
          </div>
          <div className="cart-line-total">{format(it.total_cents)}</div>
        </div>
      ))}
    </div>
  );
}

export function OrderTotalsBlock({ order, format }) {
  return (
    <div className="stack-sm" style={{ gap: 8 }}>
      <div className="summary-row">
        <span>Subtotal</span>
        <span>{format(order.subtotal_cents)}</span>
      </div>
      {order.discount_cents > 0 && (
        <div className="summary-row discount">
          <span>Discount</span>
          <span>−{format(order.discount_cents)}</span>
        </div>
      )}
      <div className="summary-row">
        <span>Shipping{order.shipping_method ? ` (${order.shipping_method})` : ''}</span>
        <span>{order.shipping_cents === 0 ? 'Free' : format(order.shipping_cents)}</span>
      </div>
      <div className="summary-row">
        <span>Tax</span>
        <span>{format(order.tax_cents)}</span>
      </div>
      <div className="summary-total">
        <span>Total</span>
        <span>{format(order.total_cents)}</span>
      </div>
      {order.refunded_cents > 0 && (
        <div className="summary-row">
          <span>Refunded</span>
          <span>−{format(order.refunded_cents)}</span>
        </div>
      )}
    </div>
  );
}

export function OrderTimeline({ events = [], hideRisk = true }) {
  const list = (events || []).filter((e) => !(hideRisk && String(e.type).startsWith('risk.')));
  if (!list.length) return null;
  return (
    <div className="timeline">
      {list.map((e, i) => (
        <div className="timeline-item" key={e.id || i}>
          <span className="timeline-dot" />
          <div>
            <div className="timeline-title">{humanize(e.to_status || e.type)}</div>
            {e.message && <div className="small">{e.message}</div>}
            <div className="timeline-meta">
              {formatDateTime(e.created_at)}
              {e.actor_type ? ` · ${humanize(e.actor_type)}` : ''}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function OrderDetailBody({ detail, format, children }) {
  const { order, events } = detail;
  const addr = order.shipping_address || {};
  const shipTo =
    [addr.full_name, addr.line1, addr.line2, addr.city, addr.region, addr.postal_code, addr.country].filter(Boolean).join(', ') ||
    [order.shipping_to?.full_name, order.shipping_to?.city, order.shipping_to?.country].filter(Boolean).join(', ');
  return (
    <div className="stack">
      <div className="order-card">
        <div className="order-card-head">
          <div>
            <h3>Order {order.order_number}</h3>
            <div className="small muted">Placed {formatDate(order.placed_at || order.created_at, true)}</div>
          </div>
          <div className="row">
            <StatusBadge status={order.status} label={order.status_label} />
            <StatusBadge status={order.payment_status} />
          </div>
        </div>
        <OrderItemsTable items={order.items || []} format={format} />
      </div>

      <div className="grid-2">
        <div className="order-card">
          <h3 style={{ marginBottom: 12 }}>Summary</h3>
          <OrderTotalsBlock order={order} format={format} />
        </div>
        <div className="order-card">
          <h3 style={{ marginBottom: 12 }}>Delivery</h3>
          <dl className="kv">
            <dt>Ship to</dt>
            <dd>{shipTo || '—'}</dd>
            <dt>Method</dt>
            <dd>{order.shipping_method || '—'}</dd>
            {(order.carrier || order.tracking_number) && (
              <>
                <dt>Carrier</dt>
                <dd>{order.carrier || '—'}</dd>
                <dt>Tracking</dt>
                <dd>
                  {order.tracking_url ? (
                    <a href={order.tracking_url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>
                      {order.tracking_number || 'Track parcel'}
                    </a>
                  ) : (
                    order.tracking_number || '—'
                  )}
                </dd>
              </>
            )}
          </dl>
          {children}
        </div>
      </div>

      {events?.length > 0 && (
        <div className="order-card">
          <h3 style={{ marginBottom: 16 }}>Progress</h3>
          <OrderTimeline events={events} />
        </div>
      )}
    </div>
  );
}

function normalizeLookup(res) {
  return { order: { ...res.order, items: res.items || [] }, events: res.events || [], payments: [], refunds: [], cases: [] };
}

export function OrderConfirmation() {
  const { orderNumber } = useParams();
  const { formatBase, baseCurrency, refreshCart, settings, toast } = useStore();
  const navigate = useNavigate();
  const me = useApi('/api/auth/me');
  const [state, setState] = useState({ loading: true, detail: null, error: null });
  const [lookupEmail, setLookupEmail] = useState('');
  const [needEmail, setNeedEmail] = useState(false);
  const [payBusy, setPayBusy] = useState(false);
  useDocumentTitle(`Order ${orderNumber}`);

  const storedEmail = (() => {
    try {
      const raw = sessionStorage.getItem('nh_last_order');
      if (!raw) return '';
      const obj = JSON.parse(raw);
      return obj.order_number === orderNumber ? obj.email || '' : '';
    } catch {
      return '';
    }
  })();

  const load = useCallback(async () => {
    setState({ loading: true, detail: null, error: null });
    setNeedEmail(false);
    try {
      if (me.data?.user) {
        try {
          const detail = await api.get(`/api/account/orders/${orderNumber}`);
          setState({ loading: false, detail, error: null });
          return;
        } catch {
          /* fall through to lookup */
        }
      }
      const emailCandidates = [storedEmail, me.data?.user?.email, lookupEmail].filter(Boolean);
      for (const em of emailCandidates) {
        try {
          const res = await api.get(`/api/orders/lookup${qs({ order_number: orderNumber, email: em })}`);
          setState({ loading: false, detail: normalizeLookup(res), error: null });
          return;
        } catch (err) {
          if (em === emailCandidates[emailCandidates.length - 1]) {
            if (err.status === 404 && !lookupEmail) {
              setNeedEmail(true);
              setState({ loading: false, detail: null, error: null });
            } else {
              setState({ loading: false, detail: null, error: err });
            }
          }
        }
      }
      if (!emailCandidates.length) {
        setNeedEmail(true);
        setState({ loading: false, detail: null, error: null });
      }
    } catch (err) {
      setState({ loading: false, detail: null, error: err });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderNumber, me.data?.user?.id, lookupEmail]);

  useEffect(() => {
    if (!me.loading) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.loading, orderNumber, me.data?.user?.id]);

  async function testPay() {
    setPayBusy(true);
    try {
      const detail = await api.post(`/api/checkout/${orderNumber}/test-pay`, {});
      setState({ loading: false, detail, error: null });
      await refreshCart();
      toast('Test payment completed. Your order is confirmed.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'danger');
      load();
    } finally {
      setPayBusy(false);
    }
  }

  if (state.loading || me.loading) return <Loader label="Loading your order…" />;

  if (needEmail && !state.detail) {
    return (
      <div className="container">
        <div className="auth-page">
          <div className="auth-card">
            <h1>View order {orderNumber}</h1>
            <p className="auth-sub">Enter the email address used when you placed the order.</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setLookupEmail(lookupEmail.trim());
              }}
            >
              <Field label="Email address">
                <input className="input" type="email" autoComplete="email" value={lookupEmail} onChange={(e) => setLookupEmail(e.target.value)} required />
              </Field>
              <button type="submit" className="btn btn-block">
                View order
              </button>
            </form>
            <div className="auth-alt">
              <Link to="/track">Track any order</Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (state.error) {
    return (
      <div className="container section">
        <ErrorNote error={state.error} onRetry={load} />
        <p style={{ marginTop: 16 }}>
          <Link to="/track" className="link-arrow">
            Track another order <Icon name="arrow-right" size={16} />
          </Link>
        </p>
      </div>
    );
  }

  const { detail } = state;
  const { order } = detail;
  const format = (cents) => formatBase(cents, order.currency || baseCurrency);
  const isPending = order.status === 'pending_payment' || order.status === 'payment_review';
  const canTestPay = isPending && settings?.payments?.provider === 'mock' && settings?.payments?.test_mode;
  const confirmed = ['confirmed', 'processing', 'submitted_to_supplier', 'supplier_accepted', 'fulfilled', 'shipped', 'in_transit', 'delivered', 'completed'].includes(order.status);

  return (
    <div className="container">
      <div className="confirmation">
        <div className="confirm-mark" style={!confirmed ? { background: 'var(--warn-soft)', color: 'var(--warn)' } : undefined}>
          <Icon name={confirmed ? 'check' : 'clock'} size={30} />
        </div>
        <div className="eyebrow">{confirmed ? 'Order confirmed' : 'Order received'}</div>
        <h1 className="display-xl" style={{ fontSize: 'clamp(2rem,4vw,3rem)' }}>
          {confirmed ? 'Thank you for your order' : 'Almost there'}
        </h1>
        <p className="lead" style={{ margin: '14px auto 0' }}>
          Order <strong>{order.order_number}</strong> · A confirmation was sent to {order.email}.
        </p>
      </div>

      <div className="stack" style={{ maxWidth: 860, margin: '0 auto' }}>
        {canTestPay && (
          <div className="order-card">
            <h3 style={{ marginBottom: 8 }}>Complete your payment (test mode)</h3>
            <p className="small muted" style={{ marginBottom: 14 }}>
              This store uses the test payment provider. No real money is charged. Simulate a successful payment to confirm the order.
            </p>
            <button type="button" className="btn" onClick={testPay} disabled={payBusy}>
              {payBusy ? 'Processing payment…' : `Pay ${format(order.total_cents)} (test)`}
            </button>
          </div>
        )}
        {isPending && !canTestPay && (
          <Notice tone="warn">
            <div>
              We are waiting for payment confirmation. This page will show the update when payment completes.{' '}
              <button type="button" className="text-btn" onClick={load}>
                Refresh
              </button>
            </div>
          </Notice>
        )}
        <OrderDetailBody detail={detail} format={format} />
        <div className="row" style={{ justifyContent: 'center', marginTop: 8 }}>
          {me.data?.user && (
            <Link to={`/account/orders/${order.order_number}`} className="btn btn-outline">
              View in your account
            </Link>
          )}
          <button type="button" className="btn btn-outline" onClick={() => navigate('/shop')}>
            Continue shopping
          </button>
        </div>
      </div>
    </div>
  );
}

export function Track() {
  useDocumentTitle('Track your order');
  const { formatBase, baseCurrency } = useStore();
  const [form, setForm] = useState({ order_number: '', email: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await api.get(`/api/orders/lookup${qs({ order_number: form.order_number.trim(), email: form.email.trim() })}`);
      setResult(normalizeLookup(res));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container container-narrow">
      <div className="page-hero">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          <span className="sep">/</span>
          <span>Track your order</span>
        </nav>
        <div className="eyebrow">Order tracking</div>
        <h1 className="display">Where is my order?</h1>
        <p>Enter your order number and the email you used at checkout to see the latest status.</p>
      </div>

      <form className="form-section" onSubmit={submit}>
        <div className="form-grid">
          <Field label="Order number" hint="Looks like NH-261227-ABC123">
            <input className="input" value={form.order_number} onChange={(e) => setForm((f) => ({ ...f, order_number: e.target.value.toUpperCase() }))} placeholder="NH-..." required />
          </Field>
          <Field label="Email address">
            <input className="input" type="email" autoComplete="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} required />
          </Field>
        </div>
        <div className="form-actions">
          <button type="submit" className="btn" disabled={busy}>
            {busy ? 'Looking up…' : 'Track order'}
          </button>
        </div>
        {error && (
          <div style={{ marginTop: 16 }}>
            <ErrorNote error={error} />
          </div>
        )}
      </form>

      {result && (
        <div style={{ marginTop: 26 }}>
          <OrderDetailBody detail={result} format={(cents) => formatBase(cents, result.order.currency || baseCurrency)} />
        </div>
      )}

      {!result && !error && (
        <Empty icon="truck" title="No order loaded yet">
          You can find your order number in your confirmation email. Signed-in customers can also see all orders in{' '}
          <Link to="/account" style={{ textDecoration: 'underline' }}>
            their account
          </Link>
          .
        </Empty>
      )}
    </div>
  );
}
