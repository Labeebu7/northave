import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../lib/api.js';
import { useApi, useDocumentTitle, useStore } from '../lib/store.jsx';
import { ErrorNote, Field, Loader, Notice, StatusBadge } from '../components/UI.jsx';
import { Icon } from '../components/Icons.jsx';
import { formatDateTime } from '../lib/format.js';

export function SupportHome() {
  useDocumentTitle('Support');
  const { settings } = useStore();
  const [ticket, setTicket] = useState({ number: '', email: '' });
  const navigate = useNavigate();
  const email = settings?.store?.support_email || '';
  return (
    <div className="container">
      <div className="page-hero">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          <span className="sep">/</span>
          <span>Support</span>
        </nav>
        <div className="eyebrow">Customer care</div>
        <h1 className="display">How can we help?</h1>
        <p>Track a parcel, start a return, or ask us anything about an order or product. We answer most requests within one business day.</p>
      </div>

      <div className="support-grid" style={{ marginBottom: 40 }}>
        <Link to="/track" className="support-card">
          <Icon name="truck" size={26} />
          <h3>Track your order</h3>
          <p>See where your parcel is and when it should arrive.</p>
          <span className="link-arrow">
            Track an order <Icon name="arrow-right" size={15} />
          </span>
        </Link>
        <Link to="/support/new" className="support-card">
          <Icon name="ticket" size={26} />
          <h3>Open a support request</h3>
          <p>Questions about a product, a delivery or your order? Send us a message.</p>
          <span className="link-arrow">
            Start a request <Icon name="arrow-right" size={15} />
          </span>
        </Link>
        <Link to="/pages/refunds-policy" className="support-card">
          <Icon name="undo" size={26} />
          <h3>Returns and refunds</h3>
          <p>Read how to return an item and how refunds are processed.</p>
          <span className="link-arrow">
            Read the policy <Icon name="arrow-right" size={15} />
          </span>
        </Link>
      </div>

      <section className="grid-2" style={{ marginBottom: 30 }}>
        <div className="order-card">
          <h3 style={{ marginBottom: 8 }}>Already have a ticket?</h3>
          <p className="small muted" style={{ marginBottom: 14 }}>
            Enter your ticket number and email to continue the conversation.
          </p>
          <form
            className="stack-sm"
            onSubmit={(e) => {
              e.preventDefault();
              const num = ticket.number.trim().toUpperCase();
              if (!num) return;
              navigate(`/support/${encodeURIComponent(num)}${ticket.email.trim() ? `?email=${encodeURIComponent(ticket.email.trim())}` : ''}`);
            }}
          >
            <Field label="Ticket number">
              <input className="input" placeholder="TK-..." value={ticket.number} onChange={(e) => setTicket((t) => ({ ...t, number: e.target.value.toUpperCase() }))} required />
            </Field>
            <Field label="Email address">
              <input className="input" type="email" value={ticket.email} onChange={(e) => setTicket((t) => ({ ...t, email: e.target.value }))} required />
            </Field>
            <div>
              <button type="submit" className="btn btn-outline">
                View ticket
              </button>
            </div>
          </form>
        </div>
        <div className="order-card">
          <h3 style={{ marginBottom: 8 }}>Helpful pages</h3>
          <div className="stack-sm" style={{ marginTop: 10 }}>
            <Link to="/pages/shipping-policy" className="link-arrow" style={{ alignSelf: 'flex-start' }}>
              Shipping policy <Icon name="arrow-right" size={15} />
            </Link>
            <Link to="/pages/refunds-policy" className="link-arrow" style={{ alignSelf: 'flex-start' }}>
              Refunds and returns <Icon name="arrow-right" size={15} />
            </Link>
            <Link to="/pages/cookie-policy" className="link-arrow" style={{ alignSelf: 'flex-start' }}>
              Cookie policy <Icon name="arrow-right" size={15} />
            </Link>
            <Link to="/pages/privacy-policy" className="link-arrow" style={{ alignSelf: 'flex-start' }}>
              Privacy policy <Icon name="arrow-right" size={15} />
            </Link>
          </div>
          {email && (
            <p className="small muted" style={{ marginTop: 18 }}>
              Prefer email? Write to{' '}
              <a href={`mailto:${email}`} style={{ textDecoration: 'underline' }}>
                {email}
              </a>
              .
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

export function SupportNew() {
  useDocumentTitle('Open a support request');
  const navigate = useNavigate();
  const me = useApi('/api/auth/me');
  const [form, setForm] = useState({ name: '', email: '', subject: '', category: 'order', order_number: '', message: '' });
  const [prefilled, setPrefilled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});

  useEffect(() => {
    if (prefilled || !me.data) return;
    if (me.data.user) setForm((f) => ({ ...f, name: me.data.user.name || '', email: me.data.user.email || '' }));
    setPrefilled(true);
  }, [me.data, prefilled]);

  function set(key, value) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    setBusy(true);
    try {
      const res = await api.post('/api/support/tickets', form);
      try {
        sessionStorage.setItem(`nh_ticket_${res.ticket_number}`, form.email.trim());
      } catch {
        /* ignore */
      }
      navigate(`/support/${res.ticket_number}`);
    } catch (err) {
      setError(err);
      if (err.details && typeof err.details === 'object') setFieldErrors(err.details);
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
          <Link to="/support">Support</Link>
          <span className="sep">/</span>
          <span>New request</span>
        </nav>
        <h1 className="display">Open a support request</h1>
        <p>Tell us what happened and we will reply by email. You can follow the conversation here at any time.</p>
      </div>
      <form className="form-section" onSubmit={submit} noValidate>
        {error && (
          <div style={{ marginBottom: 16 }}>
            <ErrorNote error={error} />
          </div>
        )}
        <div className="form-grid">
          <Field label="Your name" error={fieldErrors.name}>
            <input className="input" autoComplete="name" value={form.name} onChange={(e) => set('name', e.target.value)} required />
          </Field>
          <Field label="Email address" error={fieldErrors.email}>
            <input className="input" type="email" autoComplete="email" value={form.email} onChange={(e) => set('email', e.target.value)} required />
          </Field>
          <Field label="Subject" error={fieldErrors.subject}>
            <input className="input" value={form.subject} onChange={(e) => set('subject', e.target.value)} required />
          </Field>
          <Field label="Topic" error={fieldErrors.category}>
            <select className="select" value={form.category} onChange={(e) => set('category', e.target.value)}>
              <option value="order">An order</option>
              <option value="product">A product question</option>
              <option value="return">A return or claim</option>
              <option value="billing">Billing or payment</option>
              <option value="other">Something else</option>
            </select>
          </Field>
          <Field label="Order number (optional)" hint="Include it if your question is about an order." error={fieldErrors.order_number} className="span-2">
            <input className="input" placeholder="NH-..." value={form.order_number} onChange={(e) => set('order_number', e.target.value.toUpperCase())} />
          </Field>
          <Field label="Message" error={fieldErrors.message} className="span-2">
            <textarea className="textarea" rows={6} value={form.message} onChange={(e) => set('message', e.target.value)} required placeholder="Tell us what happened, and include any details that help us help you." />
          </Field>
        </div>
        <div className="form-actions">
          <button type="submit" className="btn" disabled={busy}>
            {busy ? 'Sending…' : 'Send request'}
          </button>
          <Link to="/support" className="btn btn-ghost">
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}

export function SupportTicket() {
  const { ticketNumber } = useParams();
  const [searchParams] = useSearchParams();
  const me = useApi('/api/auth/me');
  const { toast } = useStore();
  const [email, setEmail] = useState(() => {
    if (searchParams.get('email')) return searchParams.get('email');
    try {
      return sessionStorage.getItem(`nh_ticket_${ticketNumber.toUpperCase()}`) || '';
    } catch {
      return '';
    }
  });
  const [emailInput, setEmailInput] = useState('');
  const [state, setState] = useState({ loading: false, data: null, error: null });
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  useDocumentTitle(`Ticket ${ticketNumber}`);

  const effectiveEmail = email || me.data?.user?.email || '';

  async function load(em) {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const res = await api.get(`/api/support/tickets/${encodeURIComponent(ticketNumber.toUpperCase())}?email=${encodeURIComponent(em)}`);
      setState({ loading: false, data: res, error: null });
    } catch (err) {
      setState({ loading: false, data: null, error: err });
    }
  }

  useEffect(() => {
    if (!effectiveEmail || effectiveEmail === emailInput) return;
    setEmail(effectiveEmail);
    load(effectiveEmail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveEmail, ticketNumber]);

  async function sendReply(e) {
    e.preventDefault();
    if (!reply.trim()) return;
    setBusy(true);
    try {
      await api.post(`/api/support/tickets/${encodeURIComponent(ticketNumber.toUpperCase())}/replies`, { email: effectiveEmail, body: reply.trim() });
      setReply('');
      toast('Reply sent.', 'success');
      await load(effectiveEmail);
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy(false);
    }
  }

  if (me.loading && !email) return <Loader />;

  if (!effectiveEmail) {
    return (
      <div className="container">
        <div className="auth-page">
          <div className="auth-card">
            <h1>Ticket {ticketNumber}</h1>
            <p className="auth-sub">Enter the email address used for this request to view it.</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (emailInput.trim()) setEmail(emailInput.trim());
              }}
            >
              <Field label="Email address">
                <input className="input" type="email" value={emailInput} onChange={(e) => setEmailInput(e.target.value)} required />
              </Field>
              <button type="submit" className="btn btn-block">
                View ticket
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container container-narrow">
      <div className="page-hero">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          <span className="sep">/</span>
          <Link to="/support">Support</Link>
          <span className="sep">/</span>
          <span>{ticketNumber.toUpperCase()}</span>
        </nav>
      </div>

      {state.loading && !state.data ? (
        <Loader label="Loading ticket…" />
      ) : state.error ? (
        <ErrorNote error={state.error} onRetry={() => load(effectiveEmail)} />
      ) : state.data ? (
        <div className="stack">
          <div className="order-card">
            <div className="order-card-head">
              <div>
                <h3>{state.data.ticket.subject}</h3>
                <div className="small muted">
                  {state.data.ticket.ticket_number} · Opened {formatDateTime(state.data.ticket.created_at)}
                </div>
              </div>
              <StatusBadge status={state.data.ticket.status} />
            </div>
            <div className="ticket-thread" style={{ marginTop: 18 }}>
              {state.data.messages.map((m) => (
                <div key={m.id} className={`ticket-message ${m.author_type === 'customer' ? 'customer' : 'staff'}`}>
                  <div className="ticket-message-meta">
                    {m.author_name || (m.author_type === 'customer' ? 'You' : 'NORTHAVE support')} · {formatDateTime(m.created_at)}
                  </div>
                  <div className="ticket-message-body">{m.body}</div>
                </div>
              ))}
            </div>
          </div>

          {state.data.ticket.status === 'closed' ? (
            <Notice tone="neutral">
              <div>
                This ticket is closed. Need more help?{' '}
                <Link to="/support/new" style={{ textDecoration: 'underline' }}>
                  Open a new request
                </Link>
                .
              </div>
            </Notice>
          ) : (
            <form className="form-section" onSubmit={sendReply}>
              <h2>Add a reply</h2>
              <p className="form-section-sub">Replying as {effectiveEmail}</p>
              <Field label="Message">
                <textarea className="textarea" rows={4} value={reply} onChange={(e) => setReply(e.target.value)} required />
              </Field>
              <div className="form-actions">
                <button type="submit" className="btn" disabled={busy || reply.trim().length < 2}>
                  {busy ? 'Sending…' : 'Send reply'}
                </button>
              </div>
            </form>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function Unsubscribed() {
  useDocumentTitle('Newsletter');
  const [searchParams] = useSearchParams();
  const ok = searchParams.get('status') === 'ok';
  return (
    <div className="container">
      <div className="center-page">
        <div className="confirm-mark" style={{ width: 64, height: 64, borderRadius: '50%', background: ok ? 'var(--success-soft)' : 'var(--warn-soft)', color: ok ? 'var(--success)' : 'var(--warn)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={ok ? 'check' : 'info'} size={28} />
        </div>
        <h1>{ok ? 'You have been unsubscribed' : 'This link is not valid'}</h1>
        <p>{ok ? 'You will no longer receive marketing emails from us. Order and support emails are not affected.' : 'The unsubscribe link is invalid or has already been used. If you still receive emails, contact our support team.'}</p>
        <Link to="/" className="btn">
          Back to the store
        </Link>
      </div>
    </div>
  );
}
