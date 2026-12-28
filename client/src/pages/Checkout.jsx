import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errorMessage, qs } from '../lib/api.js';
import { useApi, useDocumentTitle, useStore } from '../lib/store.jsx';
import { ErrorNote, Field, Loader, Notice, Spinner } from '../components/UI.jsx';
import { Icon } from '../components/Icons.jsx';

const EMPTY_ADDRESS = { full_name: '', line1: '', line2: '', city: '', region: '', postal_code: '', country: 'US', phone: '' };

let stripeScriptPromise = null;
function loadStripeJs() {
  if (typeof window !== 'undefined' && window.Stripe) return Promise.resolve(window.Stripe);
  if (!stripeScriptPromise) {
    stripeScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-stripe-js]');
      if (existing) {
        existing.addEventListener('load', () => resolve(window.Stripe));
        existing.addEventListener('error', () => reject(new Error('Stripe.js failed to load')));
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://js.stripe.com/v3';
      script.async = true;
      script.setAttribute('data-stripe-js', 'true');
      script.onload = () => resolve(window.Stripe);
      script.onerror = () => reject(new Error('Stripe.js failed to load'));
      document.head.appendChild(script);
    });
  }
  return stripeScriptPromise;
}

function StripePayment({ orderNumber, clientSecret, publishableKey, onPaid }) {
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const mountRef = useRef(null);
  const stripeRef = useRef(null);
  const elementsRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    loadStripeJs()
      .then((Stripe) => {
        if (cancelled) return;
        const stripe = Stripe(publishableKey);
        const elements = stripe.elements({ clientSecret });
        const paymentElement = elements.create('payment');
        paymentElement.mount(mountRef.current);
        paymentElement.on('ready', () => !cancelled && setStatus('ready'));
        stripeRef.current = stripe;
        elementsRef.current = elements;
      })
      .catch(() => {
        if (!cancelled) {
          setStatus('error');
          setError('The secure card form could not be loaded. Your order is saved and will be confirmed when payment completes.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [clientSecret, publishableKey]);

  async function pay() {
    if (!stripeRef.current || !elementsRef.current) return;
    setStatus('confirming');
    setError('');
    const { error: payError } = await stripeRef.current.confirmPayment({
      elements: elementsRef.current,
      confirmParams: { return_url: `${window.location.origin}/order/${encodeURIComponent(orderNumber)}` },
      redirect: 'if_required',
    });
    if (payError) {
      setError(payError.message || 'Payment could not be completed. Please try again.');
      setStatus('ready');
    } else {
      onPaid();
    }
  }

  return (
    <div className="stack-sm">
      <div className="notice notice-neutral">
        <Icon name="lock" size={18} />
        <div>
          Order <strong>{orderNumber}</strong> is saved. Enter your card details to complete payment securely.
        </div>
      </div>
      {error && <ErrorNote error={{ message: error }} />}
      <div ref={mountRef} />
      {status === 'loading' && (
        <p className="small muted">
          <Spinner size={14} /> Loading secure payment form…
        </p>
      )}
      {(status === 'ready' || status === 'confirming') && (
        <button type="button" className="btn btn-lg btn-block" onClick={pay} disabled={status === 'confirming'}>
          {status === 'confirming' ? 'Confirming payment…' : 'Pay now'}
        </button>
      )}
      {status === 'error' && (
        <Link to={`/order/${encodeURIComponent(orderNumber)}`} className="link-arrow">
          View your order <Icon name="arrow-right" size={16} />
        </Link>
      )}
    </div>
  );
}

export default function Checkout() {
  useDocumentTitle('Checkout');
  const navigate = useNavigate();
  const { cart, setCart, refreshCart, price, formatBase, baseCurrency, currency, settings, toast } = useStore();
  const me = useApi('/api/auth/me');
  const savedAddresses = useApi(me.data?.user ? '/api/account/addresses' : null);

  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState('');
  const [shipping, setShipping] = useState({ ...EMPTY_ADDRESS });
  const [sameBilling, setSameBilling] = useState(true);
  const [billing, setBilling] = useState({ ...EMPTY_ADDRESS });
  const [methodId, setMethodId] = useState(null);
  const [promoInput, setPromoInput] = useState('');
  const [note, setNote] = useState('');
  const [accept, setAccept] = useState(false);
  const [quote, setQuote] = useState(null);
  const [quoting, setQuoting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [stripePay, setStripePay] = useState(null);
  const [prefilled, setPrefilled] = useState(false);
  const idemRef = useRef('');
  const quoteKeyRef = useRef('');

  useEffect(() => {
    refreshCart().finally(() => setReady(true));
  }, [refreshCart]);

  useEffect(() => {
    setPromoInput(cart.promo_code || '');
    // A new cart state invalidates a previous idempotency key.
    idemRef.current = '';
  }, [cart.promo_code, cart.item_count]);

  useEffect(() => {
    if (prefilled || !me.data) return;
    const user = me.data.user;
    if (user) {
      setEmail(user.email);
      setShipping((s) => ({ ...s, full_name: s.full_name || user.name, phone: s.phone || user.phone || '' }));
    }
    setPrefilled(true);
  }, [me.data, prefilled]);

  useEffect(() => {
    const list = savedAddresses.data?.items || [];
    if (!list.length || shipping.line1) return;
    const chosen = list.find((a) => a.is_default_shipping) || list[0];
    setShipping({
      full_name: chosen.full_name || '',
      line1: chosen.line1 || '',
      line2: chosen.line2 || '',
      city: chosen.city || '',
      region: chosen.region || '',
      postal_code: chosen.postal_code || '',
      country: chosen.country || 'US',
      phone: chosen.phone || '',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedAddresses.data]);

  // Get live shipping/tax quote when the destination changes.
  const country = shipping.country.trim().toUpperCase();
  const region = shipping.region.trim();
  useEffect(() => {
    if (!ready || !cart.items?.length || country.length !== 2) {
      setQuote(null);
      return undefined;
    }
    const key = `${country}|${region}|${cart.promo_code || ''}|${cart.item_count}`;
    if (key === quoteKeyRef.current) return undefined;
    let alive = true;
    const timer = setTimeout(() => {
      setQuoting(true);
      api
        .get(`/api/cart${qs({ country, region })}`)
        .then((res) => {
          if (!alive) return;
          quoteKeyRef.current = key;
          setQuote({ totals: res.totals, error: res.shipping_error || '' });
        })
        .catch((err) => {
          if (alive) setQuote({ totals: null, error: errorMessage(err) });
        })
        .finally(() => alive && setQuoting(false));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [country, region, ready, cart.items?.length, cart.promo_code, cart.item_count]);

  const options = quote?.totals?.shipping_options || [];
  useEffect(() => {
    if (!options.length) return;
    if (!options.some((o) => o.id === methodId)) setMethodId(options[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote]);

  const selectedOption = options.find((o) => o.id === methodId) || options[0] || null;
  const totals = useMemo(() => {
    const t = quote?.totals;
    if (!t) return null;
    const shippingCents = selectedOption ? selectedOption.rate_cents : t.shipping_cents;
    return { ...t, shipping_cents: shippingCents, total_cents: t.subtotal_cents - t.discount_cents + shippingCents + t.tax_cents };
  }, [quote, selectedOption]);

  function setShip(key, value) {
    quoteKeyRef.current = '';
    idemRef.current = '';
    setShipping((s) => ({ ...s, [key]: value }));
  }
  function setBill(key, value) {
    idemRef.current = '';
    setBilling((b) => ({ ...b, [key]: value }));
  }

  async function submit(e) {
    e.preventDefault();
    setSubmitError(null);
    setFieldErrors({});
    const errors = {};
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) errors.email = 'Enter a valid email address.';
    const check = (addr, prefix, label) => {
      if (!addr.full_name.trim()) errors[`${prefix}.full_name`] = `Enter the ${label} full name.`;
      if (!addr.line1.trim()) errors[`${prefix}.line1`] = `Enter the ${label} street address.`;
      if (!addr.city.trim()) errors[`${prefix}.city`] = `Enter the ${label} city.`;
      if (!addr.postal_code.trim()) errors[`${prefix}.postal_code`] = `Enter the ${label} postal code.`;
      if (!/^[A-Za-z]{2}$/.test(addr.country.trim())) errors[`${prefix}.country`] = 'Use a 2-letter country code, e.g. US or GB.';
    };
    check(shipping, 'shipping', 'shipping');
    if (!sameBilling) check(billing, 'billing', 'billing');
    if (!accept) errors.accept_terms = 'Please accept the terms and policies to place your order.';
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      setSubmitError({ message: 'Please correct the highlighted fields.' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (!idemRef.current) {
      idemRef.current = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `idem-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
    setBusy(true);
    try {
      const res = await api.post(
        '/api/checkout',
        {
          email: email.trim(),
          shipping_address: { ...shipping, country: shipping.country.trim().toUpperCase() },
          billing_address: sameBilling ? undefined : { ...billing, country: billing.country.trim().toUpperCase() },
          same_billing_address: sameBilling,
          shipping_method_id: methodId,
          promo_code: promoInput.trim(),
          customer_note: note.trim(),
          accept_terms: true,
        },
        { headers: { 'Idempotency-Key': idemRef.current } },
      );
      idemRef.current = '';
      try {
        sessionStorage.setItem('nh_last_order', JSON.stringify({ order_number: res.order.order_number, email: email.trim() }));
      } catch {
        /* ignore */
      }
      const pay = res.payment || {};
      if (pay.succeeded || pay.provider === 'mock') {
        await refreshCart();
        navigate(`/order/${encodeURIComponent(res.order.order_number)}`, { replace: true });
        return;
      }
      if (pay.provider === 'stripe' && pay.client_secret && settings?.payments?.publishable_key) {
        setStripePay({ orderNumber: res.order.order_number, clientSecret: pay.client_secret, publishableKey: settings.payments.publishable_key });
        setBusy(false);
        return;
      }
      await refreshCart();
      toast(`Order ${res.order.order_number} created. Payment is pending confirmation.`, 'info');
      navigate(`/order/${encodeURIComponent(res.order.order_number)}`, { replace: true });
    } catch (err) {
      setSubmitError(err);
      if (err.details && typeof err.details === 'object') {
        const flat = {};
        for (const [k, v] of Object.entries(err.details)) flat[k] = String(v);
        setFieldErrors(flat);
      }
      refreshCart();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  }

  if (!ready && !stripePay) return <Loader label="Preparing checkout…" />;

  if (stripePay) {
    return (
      <div className="container container-narrow">
        <div className="page-hero">
          <h1 className="display">Payment</h1>
          <p>Complete your payment to confirm order {stripePay.orderNumber}.</p>
        </div>
        <div className="form-section">
          <StripePayment
            orderNumber={stripePay.orderNumber}
            clientSecret={stripePay.clientSecret}
            publishableKey={stripePay.publishableKey}
            onPaid={async () => {
              await refreshCart();
              navigate(`/order/${encodeURIComponent(stripePay.orderNumber)}`, { replace: true });
            }}
          />
        </div>
      </div>
    );
  }

  const items = cart.items || [];
  if (items.length === 0) {
    return (
      <div className="container">
        <div className="center-page">
          <h1>Your bag is empty</h1>
          <p>Add something to your bag before checking out.</p>
          <Link to="/shop" className="btn">
            Explore the collection <Icon name="arrow-right" size={16} />
          </Link>
        </div>
      </div>
    );
  }

  const hasIssues = items.some((i) => i.issue);
  const keyFor = (prefix, key) => fieldErrors[`${prefix}.${key}`] || '';
  const testMode = !!settings?.payments?.test_mode;
  const provider = settings?.payments?.provider || 'mock';
  const converted = currency !== baseCurrency;

  const addressFields = (addr, setter, prefix, label) => (
    <div className="form-grid">
      <Field label="Full name" error={keyFor(prefix, 'full_name')}>
        <input className="input" autoComplete={`${prefix} name`} value={addr.full_name} onChange={(e) => setter('full_name', e.target.value)} />
      </Field>
      <Field label="Phone (optional)" error={keyFor(prefix, 'phone')}>
        <input className="input" autoComplete={`${prefix} tel`} value={addr.phone} onChange={(e) => setter('phone', e.target.value)} />
      </Field>
      <Field label="Street address" error={keyFor(prefix, 'line1')}>
        <input className="input" autoComplete={`${prefix} address-line1`} value={addr.line1} onChange={(e) => setter('line1', e.target.value)} />
      </Field>
      <Field label="Apartment, suite (optional)" error={keyFor(prefix, 'line2')}>
        <input className="input" autoComplete={`${prefix} address-line2`} value={addr.line2} onChange={(e) => setter('line2', e.target.value)} />
      </Field>
      <Field label="City" error={keyFor(prefix, 'city')}>
        <input className="input" autoComplete={`${prefix} address-level2`} value={addr.city} onChange={(e) => setter('city', e.target.value)} />
      </Field>
      <Field label="State / region (optional)" error={keyFor(prefix, 'region')}>
        <input className="input" autoComplete={`${prefix} address-level1`} value={addr.region} onChange={(e) => setter('region', e.target.value)} />
      </Field>
      <Field label="Postal code" error={keyFor(prefix, 'postal_code')}>
        <input className="input" autoComplete={`${prefix} postal-code`} value={addr.postal_code} onChange={(e) => setter('postal_code', e.target.value)} />
      </Field>
      <Field label="Country code" hint="Two letters, e.g. US, GB, DE" error={keyFor(prefix, 'country')}>
        <input className="input" autoComplete={`${prefix} country`} maxLength={2} value={addr.country} onChange={(e) => setter('country', e.target.value.toUpperCase())} />
      </Field>
    </div>
  );

  return (
    <div className="container">
      <div className="page-hero">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link to="/cart">Your bag</Link>
          <span className="sep">/</span>
          <span>Checkout</span>
        </nav>
        <h1 className="display">Checkout</h1>
      </div>

      {submitError && <ErrorNote error={submitError} />}

      <div className="checkout-layout" style={{ paddingBottom: 30 }}>
        <form onSubmit={submit} noValidate>
          <section className="form-section">
            <h2>Contact</h2>
            <p className="form-section-sub">We send your order confirmation and updates to this address.</p>
            <div className="form-grid">
              <Field label="Email address" error={keyFor('', 'email') || fieldErrors.email} className="span-2">
                <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
            </div>
            {!me.data?.user && (
              <p className="small muted" style={{ marginTop: 12 }}>
                Already have an account?{' '}
                <Link to="/account/login" state={{ from: '/checkout' }} style={{ textDecoration: 'underline' }}>
                  Sign in
                </Link>{' '}
                for faster checkout.
              </p>
            )}
          </section>

          <section className="form-section">
            <h2>Shipping address</h2>
            <p className="form-section-sub">Where should we send your order?</p>
            {(savedAddresses.data?.items || []).length > 0 && !shipping.line1 && (
              <div className="notice notice-neutral" style={{ marginBottom: 14 }}>
                <Icon name="info" size={18} />
                <div>Your saved default address was filled in. You can change any field.</div>
              </div>
            )}
            {addressFields(shipping, setShip, 'shipping', 'shipping')}

            <div style={{ marginTop: 18 }}>
              <h3 style={{ fontSize: '.95rem', marginBottom: 10 }}>Shipping method</h3>
              {quoting && !options.length && <p className="small muted">Checking delivery options…</p>}
              {quote?.error && <Notice tone="warn">{quote.error}</Notice>}
              {options.length > 0 && (
                <div className="stack-sm">
                  {options.map((o) => (
                    <label key={o.id} className={`pay-option ${Number(methodId) === Number(o.id) ? 'is-selected' : ''}`}>
                      <input type="radio" name="shipping_method" checked={Number(methodId) === Number(o.id)} onChange={() => setMethodId(o.id)} />
                      <div style={{ flex: 1, display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                        <div>
                          <strong>{o.name}</strong>
                          <span>
                            {o.min_days === o.max_days ? `${o.min_days} business days` : `${o.min_days}–${o.max_days} business days`}
                            {o.description ? ` · ${o.description}` : ''}
                          </span>
                        </div>
                        <strong style={{ whiteSpace: 'nowrap' }}>{o.rate_cents === 0 ? 'Free' : formatBase(o.rate_cents, baseCurrency)}</strong>
                      </div>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="form-section">
            <h2>Billing address</h2>
            <label className="checkbox" style={{ marginBottom: 14 }}>
              <input type="checkbox" checked={sameBilling} onChange={(e) => setSameBilling(e.target.checked)} />
              <span>Same as shipping address</span>
            </label>
            {!sameBilling && addressFields(billing, setBill, 'billing', 'billing')}
          </section>

          <section className="form-section">
            <h2>Payment</h2>
            <p className="form-section-sub">All transactions are secure and encrypted.</p>
            <div className="pay-option is-selected" style={{ marginBottom: 12 }}>
              <Icon name="card" size={20} />
              <div>
                <strong>{provider === 'stripe' ? 'Card payment (Stripe)' : 'Test payment (mock provider)'}</strong>
                <span>{provider === 'stripe' ? 'You will enter your card details on the next step after placing the order.' : 'No real money is charged. You can simulate payment on the order page.'}</span>
              </div>
            </div>
            {testMode && (
              <div className="test-mode-note">
                Test mode is on. {provider === 'mock' ? 'Orders are paid through the simulated payment gateway.' : 'No real charges are made while test mode is enabled.'}
              </div>
            )}
            {provider === 'mock' && !testMode && (
              <Notice tone="warn">The mock payment provider is active outside test mode. Enable Stripe before accepting real orders.</Notice>
            )}
          </section>

          <section className="form-section">
            <h2>Order notes (optional)</h2>
            <Field label="Delivery notes or gift message">
              <textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="Anything we should know about your order?" />
            </Field>
            <label className="checkbox" style={{ marginTop: 16 }}>
              <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
              <span>
                I agree to the{' '}
                <Link to="/pages/terms-of-service" target="_blank" style={{ textDecoration: 'underline' }}>
                  terms of service
                </Link>
                ,{' '}
                <Link to="/pages/privacy-policy" target="_blank" style={{ textDecoration: 'underline' }}>
                  privacy policy
                </Link>{' '}
                and{' '}
                <Link to="/pages/refunds-policy" target="_blank" style={{ textDecoration: 'underline' }}>
                  refunds policy
                </Link>
                .
              </span>
            </label>
            {fieldErrors.accept_terms && <p className="field-msg">{fieldErrors.accept_terms}</p>}
            <div className="form-actions">
              <button type="submit" className="btn btn-lg" disabled={busy || hasIssues}>
                {busy ? 'Placing order…' : `Place order · ${formatBase(totals?.total_cents ?? cart.subtotal_cents, baseCurrency)}`}
              </button>
            </div>
          </section>
        </form>

        <aside className="summary-card" aria-label="Order summary">
          <h2>Order summary</h2>
          <div className="cart-lines" style={{ borderTop: 0 }}>
            {items.map((item) => (
              <div className="cart-line" key={item.item_id} style={{ gridTemplateColumns: '62px 1fr auto', padding: '12px 0' }}>
                <div className="cart-line-img" style={{ width: 62, height: 70 }}>
                  <img src={item.image_url || '/images/hero.jpg'} alt={item.name} />
                </div>
                <div>
                  <div style={{ fontWeight: 600, fontSize: '.92rem' }}>{item.name}</div>
                  <div className="small muted">Qty {item.quantity}</div>
                  {item.issue && <div className="cart-line-issue">{item.issue}</div>}
                </div>
                <div style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{formatBase(item.line_total_cents, baseCurrency)}</div>
              </div>
            ))}
          </div>

          <div className="promo-row">
            <label className="sr-only" htmlFor="checkout-promo">
              Promotion code
            </label>
            <input id="checkout-promo" className="input" placeholder="Promotion code" value={promoInput} onChange={(e) => setPromoInput(e.target.value.toUpperCase())} />
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={!promoInput.trim()}
              onClick={async () => {
                try {
                  const res = await api.post('/api/cart/promo', { code: promoInput.trim() });
                  setCart(res);
                  toast('Promotion code applied.', 'success');
                } catch (err) {
                  toast(errorMessage(err), 'danger');
                }
              }}
            >
              Apply
            </button>
          </div>
          {cart.promo_error && <p className="cart-line-issue">{cart.promo_error}</p>}
          {totals?.promo && (
            <p className="small" style={{ color: 'var(--success)' }}>
              {totals.promo.code} — {totals.promo.name}
            </p>
          )}

          <div className="summary-row">
            <span>Subtotal</span>
            <span>{formatBase(totals?.subtotal_cents ?? cart.subtotal_cents, baseCurrency)}</span>
          </div>
          {totals && totals.discount_cents > 0 && (
            <div className="summary-row discount">
              <span>Discount</span>
              <span>−{formatBase(totals.discount_cents, baseCurrency)}</span>
            </div>
          )}
          <div className="summary-row">
            <span>Shipping</span>
            <span>{totals ? (totals.shipping_cents === 0 ? 'Free' : formatBase(totals.shipping_cents, baseCurrency)) : 'Enter address'}</span>
          </div>
          <div className="summary-row">
            <span>Tax{totals?.tax_rate ? ` (${totals.tax_rate}%)` : ''}</span>
            <span>{totals ? formatBase(totals.tax_cents, baseCurrency) : '—'}</span>
          </div>
          <div className="summary-total">
            <span>Total</span>
            <span>{formatBase(totals?.total_cents ?? cart.subtotal_cents, baseCurrency)}</span>
          </div>
          <p className="summary-note">
            Orders are charged in {baseCurrency}.
            {converted && ` Items are shown in ${baseCurrency} at checkout. Converted browsing prices in ${currency} are estimates.`}
            {' '}Import duties or taxes may apply on international deliveries.
          </p>
          <p className="summary-note">
            <Icon name="shield" size={14} style={{ display: 'inline', verticalAlign: '-2px' }} /> Secure checkout · 30-day returns
          </p>
        </aside>
      </div>
    </div>
  );
}
