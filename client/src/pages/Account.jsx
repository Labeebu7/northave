import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { api, errorMessage } from '../lib/api.js';
import { useApi, useDocumentTitle, useStore } from '../lib/store.jsx';
import { DangerButton, Empty, ErrorNote, Field, Loader, Modal, Notice, QtyStepper, StatusBadge } from '../components/UI.jsx';
import { Icon } from '../components/Icons.jsx';
import { formatDate, formatDateTime } from '../lib/format.js';
import { OrderDetailBody } from './Orders.jsx';

/* ------------------------------ auth screens ------------------------------ */

function AuthShell({ title, subtitle, children, footer }) {
  return (
    <div className="container">
      <div className="auth-page">
        <div className="auth-card">
          <h1>{title}</h1>
          {subtitle && <p className="auth-sub">{subtitle}</p>}
          {children}
          {footer && <div className="auth-alt">{footer}</div>}
        </div>
      </div>
    </div>
  );
}

export function Login() {
  useDocumentTitle('Sign in');
  const navigate = useNavigate();
  const location = useLocation();
  const { refreshCart, toast, setAdmin } = useStore();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await api.post('/api/auth/login', form);
      if (res.admin) {
        setAdmin(res.user);
        const from = location.state?.from;
        const target = typeof from === 'string' && from.startsWith('/admin') ? from : '/admin';
        toast(`Welcome back, ${String(res.user.name || '').split(' ')[0] || 'friend'}.`, 'success');
        navigate(target, { replace: true });
        return;
      }
      await refreshCart();
      toast(`Welcome back, ${String(res.user.name || '').split(' ')[0] || 'friend'}.`, 'success');
      const from = typeof location.state?.from === 'string' ? location.state.from : '';
      navigate(from && !from.startsWith('/admin') ? from : '/', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to see your orders, wishlist and saved addresses."
      footer={
        <>
          New here? <Link to="/account/register" state={location.state}>Create an account</Link>
        </>
      }
    >
      <form onSubmit={submit} noValidate>
        {error && <ErrorNote error={error} />}
        <Field label="Email address">
          <input className="input" type="email" autoComplete="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} required />
        </Field>
        <Field label="Password">
          <input className="input" type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} required />
        </Field>
        <button type="submit" className="btn btn-block btn-lg" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <div style={{ textAlign: 'center' }}>
          <Link to="/account/forgot-password" className="text-btn">
            Forgot your password?
          </Link>
        </div>
      </form>
    </AuthShell>
  );
}

export function Register() {
  useDocumentTitle('Create an account');
  const navigate = useNavigate();
  const location = useLocation();
  const { refreshCart, toast } = useStore();
  const [form, setForm] = useState({ name: '', email: '', password: '', marketing_consent: false, accept_terms: false });
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    setBusy(true);
    try {
      await api.post('/api/auth/register', form);
      await refreshCart();
      toast('Your account is ready. Welcome.', 'success');
      const from = typeof location.state?.from === 'string' ? location.state.from : '';
      navigate(from && !from.startsWith('/admin') ? from : '/', { replace: true });
    } catch (err) {
      setError(err);
      if (err.details && typeof err.details === 'object') setFieldErrors(err.details);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle="Keep track of orders, save addresses and build a wishlist."
      footer={
        <>
          Already have an account? <Link to="/account/login" state={location.state}>Sign in</Link>
        </>
      }
    >
      <form onSubmit={submit} noValidate>
        {error && <ErrorNote error={error} />}
        <Field label="Full name" error={fieldErrors.name}>
          <input className="input" autoComplete="name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
        </Field>
        <Field label="Email address" error={fieldErrors.email}>
          <input className="input" type="email" autoComplete="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} required />
        </Field>
        <Field label="Password" hint="At least 10 characters, with a letter and a number." error={fieldErrors.password}>
          <input className="input" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} required />
        </Field>
        <label className="checkbox">
          <input type="checkbox" checked={form.accept_terms} onChange={(e) => setForm((f) => ({ ...f, accept_terms: e.target.checked }))} />
          <span>
            I agree to the{' '}
            <Link to="/pages/terms-of-service" target="_blank" style={{ textDecoration: 'underline' }}>
              terms
            </Link>{' '}
            and{' '}
            <Link to="/pages/privacy-policy" target="_blank" style={{ textDecoration: 'underline' }}>
              privacy policy
            </Link>
            .
          </span>
        </label>
        {fieldErrors.accept_terms && <p className="field-msg">{fieldErrors.accept_terms}</p>}
        <label className="checkbox">
          <input type="checkbox" checked={form.marketing_consent} onChange={(e) => setForm((f) => ({ ...f, marketing_consent: e.target.checked }))} />
          <span>Send me occasional emails about new pieces and studio stories. I can unsubscribe at any time.</span>
        </label>
        <button type="submit" className="btn btn-block btn-lg" disabled={busy}>
          {busy ? 'Creating account…' : 'Create account'}
        </button>
      </form>
    </AuthShell>
  );
}

export function ForgotPassword() {
  useDocumentTitle('Forgot password');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [sent, setSent] = useState('');
  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter your email and we will send you a link to choose a new password."
      footer={
        <>
          Remembered it? <Link to="/account/login">Back to sign in</Link>
        </>
      }
    >
      {sent ? (
        <Notice tone="success" icon="check">
          {sent}
        </Notice>
      ) : (
        <form
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const res = await api.post('/api/auth/forgot-password', { email });
              setSent(res.message || 'If an account exists for that email, a reset link has been sent.');
            } catch (err) {
              setError(err);
            } finally {
              setBusy(false);
            }
          }}
        >
          {error && <ErrorNote error={error} />}
          <Field label="Email address">
            <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <button type="submit" className="btn btn-block" disabled={busy}>
            {busy ? 'Sending…' : 'Send reset link'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPassword() {
  useDocumentTitle('Choose a new password');
  const navigate = useNavigate();
  const [params] = [new URLSearchParams(window.location.search)];
  const token = params.get('token') || '';
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  if (!token) {
    return (
      <AuthShell title="Reset link missing" subtitle="This page needs a valid reset link." footer={<Link to="/account/forgot-password">Request a new link</Link>}>
        <Notice tone="warn">Open the link from your password reset email, or request a new one.</Notice>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell title="Password updated" subtitle="You can now sign in with your new password." footer={<Link to="/account/login">Go to sign in</Link>}>
        <Notice tone="success" icon="check">
          Your password has been updated.
        </Notice>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password" subtitle="Use at least 10 characters, with a letter and a number.">
      <form
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          setFieldErrors({});
          if (form.password !== form.confirm) {
            setFieldErrors({ confirm: 'The passwords do not match.' });
            return;
          }
          setBusy(true);
          try {
            await api.post('/api/auth/reset-password', { token, password: form.password });
            setDone(true);
          } catch (err) {
            setError(err);
            if (err.details && typeof err.details === 'object') setFieldErrors(err.details);
          } finally {
            setBusy(false);
          }
        }}
      >
        {error && <ErrorNote error={error} />}
        <Field label="New password" error={fieldErrors.password}>
          <input className="input" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} required />
        </Field>
        <Field label="Confirm new password" error={fieldErrors.confirm}>
          <input className="input" type="password" autoComplete="new-password" value={form.confirm} onChange={(e) => setForm((f) => ({ ...f, confirm: e.target.value }))} required />
        </Field>
        <button type="submit" className="btn btn-block" disabled={busy}>
          {busy ? 'Updating…' : 'Update password'}
        </button>
        <div style={{ textAlign: 'center' }}>
          <button type="button" className="text-btn" onClick={() => navigate('/account/login')}>
            Back to sign in
          </button>
        </div>
      </form>
    </AuthShell>
  );
}

/* ------------------------------ account shell ------------------------------ */

export function AccountLayout() {
  const { refreshCart } = useStore();
  const me = useApi('/api/auth/me');
  const location = useLocation();
  const navigate = useNavigate();

  if (me.loading) return <Loader label="Loading your account…" />;
  if (!me.data?.user) return <Navigate to="/account/login" state={{ from: location.pathname }} replace />;
  const user = me.data.user;
  const counts = me.data.counts || {};

  async function logout() {
    try {
      await api.post('/api/auth/logout');
    } catch {
      /* ignore */
    }
    await refreshCart();
    navigate('/');
  }

  return (
    <div className="container">
      <div className="account-shell">
        <aside className="account-nav">
          <div style={{ marginBottom: 14, padding: '0 12px' }}>
            <div style={{ fontWeight: 700 }}>{user.name}</div>
            <div className="small muted">{user.email}</div>
          </div>
          <div className="account-nav-title">Your account</div>
          <NavLink to="/account" end>
            <Icon name="package" size={17} /> Orders {counts.open_orders ? <span className="badge badge-accent">{counts.open_orders}</span> : null}
          </NavLink>
          <NavLink to="/account/wishlist">
            <Icon name="heart" size={17} /> Wishlist {counts.wishlist ? <span className="badge">{counts.wishlist}</span> : null}
          </NavLink>
          <NavLink to="/account/addresses">
            <Icon name="home" size={17} /> Addresses
          </NavLink>
          <NavLink to="/account/support">
            <Icon name="ticket" size={17} /> Support tickets
          </NavLink>
          <NavLink to="/account/profile">
            <Icon name="user" size={17} /> Profile &amp; privacy
          </NavLink>
          <button type="button" onClick={logout}>
            <Icon name="logout" size={17} /> Sign out
          </button>
        </aside>
        <div className="account-content">
          <Outlet context={{ user, counts, reloadUser: me.reload }} />
        </div>
      </div>
    </div>
  );
}

const ORDER_STATUS_FLOW = ['pending_payment', 'confirmed', 'processing', 'fulfilled', 'shipped', 'delivered', 'completed'];

export function AccountOrders() {
  useDocumentTitle('Your orders');
  const { data, loading, error, reload } = useApi('/api/account/orders');
  const { formatBase, baseCurrency } = useStore();
  if (loading) return <Loader label="Loading your orders…" />;
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  const items = data?.items || [];
  return (
    <>
      <h1>Your orders</h1>
      {items.length === 0 ? (
        <Empty
          icon="package"
          title="No orders yet"
          action={
            <Link to="/shop" className="btn">
              Explore the collection
            </Link>
          }
        >
          When you place an order it will appear here, with tracking and returns.
        </Empty>
      ) : (
        <div className="stack">
          {items.map((o) => (
            <div className="order-card" key={o.id}>
              <div className="order-card-head" style={{ marginBottom: 10 }}>
                <div>
                  <h3>
                    <Link to={`/account/orders/${o.order_number}`}>{o.order_number}</Link>
                  </h3>
                  <div className="small muted">
                    Placed {formatDate(o.placed_at || o.created_at)} · {(o.items || []).reduce((s, i) => s + i.quantity, 0)} item(s)
                  </div>
                </div>
                <div className="row">
                  <StatusBadge status={o.status} label={o.status_label} />
                  <strong>{formatBase(o.total_cents, o.currency || baseCurrency)}</strong>
                </div>
              </div>
              <div className="small muted" style={{ marginBottom: 14 }}>
                {(o.items || []).map((i) => `${i.name} ×${i.quantity}`).join(', ')}
              </div>
              <Link to={`/account/orders/${o.order_number}`} className="link-arrow">
                View order <Icon name="arrow-right" size={15} />
              </Link>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function AccountOrderDetail() {
  const { orderNumber } = useParams();
  const { data, loading, error, reload } = useApi(`/api/account/orders/${orderNumber}`);
  const { formatBase, baseCurrency, toast } = useStore();
  const [cancelBusy, setCancelBusy] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnType, setReturnType] = useState('return');
  const [returnDesc, setReturnDesc] = useState('');
  const [returnQty, setReturnQty] = useState({});
  const [returnBusy, setReturnBusy] = useState(false);
  const [returnError, setReturnError] = useState(null);
  useDocumentTitle(`Order ${orderNumber}`);

  if (loading) return <Loader label="Loading order…" />;
  if (error) {
    return (
      <>
        <Link to="/account" className="back-link">
          <Icon name="arrow-left" size={16} /> All orders
        </Link>
        <ErrorNote error={error} onRetry={reload} />
      </>
    );
  }
  const detail = data;
  const order = detail.order;
  const format = (cents) => formatBase(cents, order.currency || baseCurrency);
  const canCancel = ['pending_payment', 'payment_review'].includes(order.status);
  const canReturn = ['delivered', 'completed', 'returned'].includes(order.status);
  const canClaim = ['shipped', 'in_transit', 'delivered', 'completed', 'returned'].includes(order.status);
  const claimedByItem = {};
  for (const c of detail.cases || []) {
    if (c.status !== 'rejected') {
      // case list in detail is summary only; quantities checked on server
    }
  }

  async function cancelOrder() {
    setCancelBusy(true);
    try {
      await api.post(`/api/account/orders/${order.order_number}/cancel`, { reason: 'Cancelled by customer from account' });
      toast('Order cancelled.', 'success');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setCancelBusy(false);
    }
  }

  async function submitReturn(e) {
    e.preventDefault();
    setReturnError(null);
    const items = Object.entries(returnQty)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => ({ order_item_id: Number(id), quantity: qty, reason: '' }));
    if (!items.length) {
      setReturnError({ message: 'Choose at least one item and quantity.' });
      return;
    }
    setReturnBusy(true);
    try {
      const res = await api.post(`/api/account/orders/${order.order_number}/returns`, { type: returnType, description: returnDesc.trim(), items });
      toast(`Request received. Reference: ${res.case.case_number}. We will reply by email.`, 'success');
      setReturnOpen(false);
      setReturnQty({});
      setReturnDesc('');
      reload();
    } catch (err) {
      setReturnError(err);
    } finally {
      setReturnBusy(false);
    }
  }

  return (
    <>
      <Link to="/account" className="back-link">
        <Icon name="arrow-left" size={16} /> All orders
      </Link>
      <h1>Order {order.order_number}</h1>
      <OrderDetailBody detail={detail} format={format}>
        <div className="row" style={{ marginTop: 16 }}>
          {canCancel && (
            <DangerButton className="btn btn-sm btn-outline-danger" confirmText="Cancel this order?" onConfirm={cancelOrder} disabled={cancelBusy}>
              {cancelBusy ? 'Cancelling…' : 'Cancel order'}
            </DangerButton>
          )}
          {(canReturn || canClaim) && (
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => {
                setReturnType(canReturn ? 'return' : 'damaged_claim');
                setReturnError(null);
                setReturnOpen(true);
              }}
            >
              Return or claim
            </button>
          )}
        </div>
      </OrderDetailBody>

      {(detail.cases || []).length > 0 && (
        <div className="order-card">
          <h3 style={{ marginBottom: 12 }}>Returns &amp; claims</h3>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Opened</th>
                </tr>
              </thead>
              <tbody>
                {detail.cases.map((c) => (
                  <tr key={c.id}>
                    <td className="mono">{c.case_number}</td>
                    <td>{c.type.replace(/_/g, ' ')}</td>
                    <td>
                      <StatusBadge status={c.status} />
                    </td>
                    <td>{formatDate(c.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={returnOpen}
        title="Return or claim"
        onClose={() => setReturnOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setReturnOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="return-form" className="btn" disabled={returnBusy}>
              {returnBusy ? 'Sending…' : 'Submit request'}
            </button>
          </>
        }
      >
        <form id="return-form" onSubmit={submitReturn} className="stack-sm" noValidate>
          {returnError && <ErrorNote error={returnError} />}
          <Field label="What is this about?">
            <select className="select" value={returnType} onChange={(e) => setReturnType(e.target.value)}>
              <option value="return">I want to return an item</option>
              <option value="damaged_claim">An item arrived damaged</option>
              <option value="incorrect_claim">I received the wrong item</option>
            </select>
          </Field>
          <div>
            <div className="field-label" style={{ marginBottom: 8 }}>
              Choose items
            </div>
            <div className="stack-sm">
              {(order.items || []).map((it) => {
                const max = Math.max(0, it.quantity - (it.returned_qty || 0) - (it.refunded_qty || 0));
                return (
                  <div key={it.id} className="between" style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '10px 12px' }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '.9rem' }}>{it.name}</div>
                      <div className="small muted">{max > 0 ? `${max} available to request` : 'Already covered by another request'}</div>
                    </div>
                    <QtyStepper size="sm" min={0} max={max} value={returnQty[it.id] || 0} disabled={max === 0} onChange={(q) => setReturnQty((r) => ({ ...r, [it.id]: q }))} />
                  </div>
                );
              })}
            </div>
          </div>
          <Field label="Tell us what happened">
            <textarea className="textarea" value={returnDesc} onChange={(e) => setReturnDesc(e.target.value)} required minLength={5} placeholder="Describe the issue or the reason for the return." />
          </Field>
        </form>
      </Modal>
    </>
  );
}

export function AccountWishlist() {
  useDocumentTitle('Wishlist');
  const { data, loading, error, reload } = useApi('/api/account/wishlist');
  const { price, setCart, toast } = useStore();
  if (loading) return <Loader label="Loading wishlist…" />;
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  const items = data?.items || [];

  async function add(productId) {
    try {
      const res = await api.post('/api/cart/items', { product_id: productId, quantity: 1 });
      setCart(res);
      toast('Added to your bag.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }
  async function remove(productId) {
    try {
      await api.del(`/api/account/wishlist/${productId}`);
      toast('Removed from your wishlist.', 'info');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }

  return (
    <>
      <h1>Wishlist</h1>
      {items.length === 0 ? (
        <Empty
          icon="heart"
          title="Nothing saved yet"
          action={
            <Link to="/shop" className="btn">
              Browse the collection
            </Link>
          }
        >
          Tap the heart on a product page to save it here for later.
        </Empty>
      ) : (
        <div className="product-grid product-grid-3">
          {items.map((p) => (
            <article className="product-card" key={p.product_id}>
              <div className="product-media">
                <img src={p.image_url || '/images/hero.jpg'} alt={p.name} />
                <Link to={`/products/${p.slug}`} className="card-link" aria-label={p.name} />
              </div>
              <div className="product-info">
                <div>
                  <h3 className="product-name">
                    <Link to={`/products/${p.slug}`}>{p.name}</Link>
                  </h3>
                  {p.subtitle && <p className="product-sub">{p.subtitle}</p>}
                </div>
                <div className="product-price">{price(p.price_cents)}</div>
              </div>
              <div className="row">
                <button type="button" className="btn btn-sm" disabled={!p.in_stock} onClick={() => add(p.product_id)}>
                  {p.in_stock ? 'Add to bag' : 'Sold out'}
                </button>
                <button type="button" className="text-btn" onClick={() => remove(p.product_id)}>
                  Remove
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}

const EMPTY_ADDRESS = { label: '', full_name: '', line1: '', line2: '', city: '', region: '', postal_code: '', country: '', phone: '', is_default_shipping: false, is_default_billing: false };

export function AccountAddresses() {
  useDocumentTitle('Addresses');
  const { data, loading, error, reload } = useApi('/api/account/addresses');
  const { toast } = useStore();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_ADDRESS);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

  function openNew() {
    setEditing(null);
    setForm({ ...EMPTY_ADDRESS });
    setFormError(null);
    setOpen(true);
  }
  function openEdit(a) {
    setEditing(a);
    setForm({ ...EMPTY_ADDRESS, ...a, label: a.label || '', is_default_shipping: !!a.is_default_shipping, is_default_billing: !!a.is_default_billing });
    setFormError(null);
    setOpen(true);
  }
  async function save(e) {
    e.preventDefault();
    setFormError(null);
    setBusy(true);
    try {
      const payload = { ...form, country: form.country.trim().toUpperCase() };
      if (editing) await api.put(`/api/account/addresses/${editing.id}`, payload);
      else await api.post('/api/account/addresses', payload);
      toast(editing ? 'Address updated.' : 'Address saved.', 'success');
      setOpen(false);
      reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }
  async function remove(id) {
    try {
      await api.del(`/api/account/addresses/${id}`);
      toast('Address removed.', 'info');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }

  if (loading) return <Loader label="Loading addresses…" />;
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  const items = data?.items || [];

  return (
    <>
      <div className="between">
        <h1>Saved addresses</h1>
        <button type="button" className="btn btn-sm" onClick={openNew}>
          <Icon name="plus" size={15} /> Add address
        </button>
      </div>
      {items.length === 0 ? (
        <Empty icon="home" title="No saved addresses" action={<button type="button" className="btn" onClick={openNew}>Add your first address</button>}>
          Save an address to fill in checkout faster.
        </Empty>
      ) : (
        <div className="grid-2">
          {items.map((a) => (
            <div className="order-card" key={a.id}>
              <div className="between" style={{ marginBottom: 8 }}>
                <strong>{a.label || a.full_name}</strong>
                <div className="row">
                  {!!a.is_default_shipping && <span className="badge badge-info">Default shipping</span>}
                  {!!a.is_default_billing && <span className="badge">Default billing</span>}
                </div>
              </div>
              <p className="small" style={{ color: 'var(--ink-soft)', lineHeight: 1.6 }}>
                {a.full_name}
                <br />
                {a.line1}
                {a.line2 ? (
                  <>
                    <br />
                    {a.line2}
                  </>
                ) : null}
                <br />
                {[a.city, a.region, a.postal_code].filter(Boolean).join(', ')}
                <br />
                {a.country}
                {a.phone ? (
                  <>
                    <br />
                    {a.phone}
                  </>
                ) : null}
              </p>
              <div className="row" style={{ marginTop: 14 }}>
                <button type="button" className="btn btn-sm btn-outline" onClick={() => openEdit(a)}>
                  Edit
                </button>
                <DangerButton confirmText="Remove this address?" onConfirm={() => remove(a.id)}>
                  Remove
                </DangerButton>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={open}
        title={editing ? 'Edit address' : 'Add address'}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="address-form" className="btn" disabled={busy}>
              {busy ? 'Saving…' : 'Save address'}
            </button>
          </>
        }
      >
        <form id="address-form" onSubmit={save} noValidate className="stack-sm">
          {formError && <ErrorNote error={formError} />}
          <div className="form-grid">
            <Field label="Label (optional)" hint="e.g. Home, Work">
              <input className="input" value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} />
            </Field>
            <Field label="Full name">
              <input className="input" value={form.full_name} onChange={(e) => setForm((f) => ({ ...f, full_name: e.target.value }))} required />
            </Field>
            <Field label="Street address" className="span-2">
              <input className="input" value={form.line1} onChange={(e) => setForm((f) => ({ ...f, line1: e.target.value }))} required />
            </Field>
            <Field label="Apartment, suite (optional)" className="span-2">
              <input className="input" value={form.line2} onChange={(e) => setForm((f) => ({ ...f, line2: e.target.value }))} />
            </Field>
            <Field label="City">
              <input className="input" value={form.city} onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))} required />
            </Field>
            <Field label="State / region">
              <input className="input" value={form.region} onChange={(e) => setForm((f) => ({ ...f, region: e.target.value }))} />
            </Field>
            <Field label="Postal code">
              <input className="input" value={form.postal_code} onChange={(e) => setForm((f) => ({ ...f, postal_code: e.target.value }))} required />
            </Field>
            <Field label="Country code" hint="Two letters, e.g. US, GB">
              <input className="input" maxLength={2} value={form.country} onChange={(e) => setForm((f) => ({ ...f, country: e.target.value.toUpperCase() }))} required />
            </Field>
            <Field label="Phone (optional)" className="span-2">
              <input className="input" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
            </Field>
          </div>
          <label className="checkbox">
            <input type="checkbox" checked={form.is_default_shipping} onChange={(e) => setForm((f) => ({ ...f, is_default_shipping: e.target.checked }))} />
            <span>Use as my default shipping address</span>
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={form.is_default_billing} onChange={(e) => setForm((f) => ({ ...f, is_default_billing: e.target.checked }))} />
            <span>Use as my default billing address</span>
          </label>
        </form>
      </Modal>
    </>
  );
}

export function AccountProfile() {
  useDocumentTitle('Profile & privacy');
  const { user, reloadUser } = useOutletContext();
  const { refreshCart, toast } = useStore();
  const navigate = useNavigate();
  const [profile, setProfile] = useState({ name: user.name || '', phone: user.phone || '', marketing_consent: !!user.marketing_consent });
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState(null);
  const [pw, setPw] = useState({ current_password: '', new_password: '', confirm: '' });
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState(null);
  const [del, setDel] = useState({ password: '', confirm: '' });
  const [delBusy, setDelBusy] = useState(false);
  const [delError, setDelError] = useState(null);

  useEffect(() => {
    setProfile({ name: user.name || '', phone: user.phone || '', marketing_consent: !!user.marketing_consent });
  }, [user]);

  async function saveProfile(e) {
    e.preventDefault();
    setProfileError(null);
    setProfileBusy(true);
    try {
      await api.patch('/api/account/profile', profile);
      toast('Profile updated.', 'success');
      reloadUser();
    } catch (err) {
      setProfileError(err);
    } finally {
      setProfileBusy(false);
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    setPwError(null);
    if (pw.new_password !== pw.confirm) {
      setPwError({ message: 'The new passwords do not match.' });
      return;
    }
    setPwBusy(true);
    try {
      await api.post('/api/account/password', { current_password: pw.current_password, new_password: pw.new_password });
      toast('Password updated.', 'success');
      setPw({ current_password: '', new_password: '', confirm: '' });
    } catch (err) {
      setPwError(err);
    } finally {
      setPwBusy(false);
    }
  }

  async function exportData() {
    try {
      const data = await api.post('/api/account/data-export', {});
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `northave-data-export-${user.id}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast('Your data export has been downloaded.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }

  async function deleteAccount(e) {
    e.preventDefault();
    setDelError(null);
    setDelBusy(true);
    try {
      await api.post('/api/account/delete', del);
      await refreshCart();
      toast('Your account has been deleted.', 'info');
      navigate('/');
    } catch (err) {
      setDelError(err);
      setDelBusy(false);
    }
  }

  return (
    <>
      <h1>Profile &amp; privacy</h1>

      <section className="form-section">
        <h2>Your details</h2>
        <p className="form-section-sub">Signed in as {user.email}</p>
        <form onSubmit={saveProfile} noValidate>
          {profileError && <ErrorNote error={profileError} />}
          <div className="form-grid">
            <Field label="Full name">
              <input className="input" autoComplete="name" value={profile.name} onChange={(e) => setProfile((p) => ({ ...p, name: e.target.value }))} />
            </Field>
            <Field label="Phone (optional)">
              <input className="input" autoComplete="tel" value={profile.phone} onChange={(e) => setProfile((p) => ({ ...p, phone: e.target.value }))} />
            </Field>
          </div>
          <label className="checkbox" style={{ marginTop: 14 }}>
            <input type="checkbox" checked={profile.marketing_consent} onChange={(e) => setProfile((p) => ({ ...p, marketing_consent: e.target.checked }))} />
            <span>Send me occasional marketing emails about new pieces and studio stories.</span>
          </label>
          <div className="form-actions">
            <button type="submit" className="btn" disabled={profileBusy}>
              {profileBusy ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </form>
      </section>

      <section className="form-section">
        <h2>Change password</h2>
        <p className="form-section-sub">Use at least 10 characters, with a letter and a number.</p>
        <form onSubmit={changePassword} noValidate>
          {pwError && <ErrorNote error={pwError} />}
          <div className="form-grid">
            <Field label="Current password" className="span-2">
              <input className="input" type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw((p) => ({ ...p, current_password: e.target.value }))} required />
            </Field>
            <Field label="New password">
              <input className="input" type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw((p) => ({ ...p, new_password: e.target.value }))} required />
            </Field>
            <Field label="Confirm new password">
              <input className="input" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw((p) => ({ ...p, confirm: e.target.value }))} required />
            </Field>
          </div>
          <div className="form-actions">
            <button type="submit" className="btn" disabled={pwBusy}>
              {pwBusy ? 'Updating…' : 'Update password'}
            </button>
          </div>
        </form>
      </section>

      <section className="form-section">
        <h2>Your data</h2>
        <p className="form-section-sub">You are in control of the personal data we hold about you.</p>
        <div className="row">
          <button type="button" className="btn btn-outline" onClick={exportData}>
            <Icon name="download" size={16} /> Download my data (JSON)
          </button>
          <Link to="/support/new" className="btn btn-ghost">
            Ask a privacy question
          </Link>
        </div>
        <p className="small muted" style={{ marginTop: 12 }}>
          The export includes your account details, addresses, orders, wishlist, support tickets and consent records.
        </p>
      </section>

      <section className="form-section" style={{ borderColor: 'rgba(178,58,47,.35)' }}>
        <h2>Delete my account</h2>
        <p className="form-section-sub">
          This anonymises your account and personal details. Order records are kept without personal details where the law requires it. This cannot be undone.
        </p>
        <form onSubmit={deleteAccount} noValidate className="stack-sm">
          {delError && <ErrorNote error={delError} />}
          <div className="form-grid">
            <Field label="Your password">
              <input className="input" type="password" autoComplete="current-password" value={del.password} onChange={(e) => setDel((d) => ({ ...d, password: e.target.value }))} required />
            </Field>
            <Field label="Type DELETE to confirm">
              <input className="input" value={del.confirm} onChange={(e) => setDel((d) => ({ ...d, confirm: e.target.value }))} placeholder="DELETE" required />
            </Field>
          </div>
          <div>
            <button type="submit" className="btn btn-danger" disabled={delBusy || del.confirm !== 'DELETE' || !del.password}>
              {delBusy ? 'Deleting…' : 'Delete my account'}
            </button>
          </div>
        </form>
      </section>
    </>
  );
}

export function AccountTickets() {
  useDocumentTitle('Support tickets');
  const { data, loading, error, reload } = useApi('/api/account/tickets');
  if (loading) return <Loader label="Loading tickets…" />;
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  const items = data?.items || [];
  return (
    <>
      <div className="between">
        <h1>Support tickets</h1>
        <Link to="/support/new" className="btn btn-sm">
          <Icon name="plus" size={15} /> New request
        </Link>
      </div>
      {items.length === 0 ? (
        <Empty icon="ticket" title="No support tickets" action={<Link to="/support/new" className="btn">Open a request</Link>}>
          When you contact support, your conversations appear here.
        </Empty>
      ) : (
        <div className="card table-card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Subject</th>
                  <th>Status</th>
                  <th>Last update</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((t) => (
                  <tr key={t.ticket_number}>
                    <td className="mono">{t.ticket_number}</td>
                    <td>{t.subject}</td>
                    <td>
                      <StatusBadge status={t.status} />
                    </td>
                    <td>{formatDate(t.updated_at || t.created_at, true)}</td>
                    <td className="actions">
                      <Link to={`/support/${t.ticket_number}`} className="btn btn-sm btn-outline">
                        View
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
