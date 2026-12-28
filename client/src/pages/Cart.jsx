import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errorMessage, qs } from '../lib/api.js';
import { useDocumentTitle, useStore } from '../lib/store.jsx';
import { Empty, ErrorNote, Loader, QtyStepper } from '../components/UI.jsx';
import { Icon } from '../components/Icons.jsx';

const ESTIMATE_COUNTRIES = [
  ['US', 'United States'],
  ['CA', 'Canada'],
  ['GB', 'United Kingdom'],
  ['DE', 'Germany'],
  ['FR', 'France'],
  ['ES', 'Spain'],
  ['IT', 'Italy'],
  ['NL', 'Netherlands'],
  ['AU', 'Australia'],
  ['NZ', 'New Zealand'],
];

export default function Cart() {
  useDocumentTitle('Your bag');
  const navigate = useNavigate();
  const { cart, setCart, refreshCart, price, baseCurrency, currency, settings, toast } = useStore();
  const [ready, setReady] = useState(false);
  const [busyItem, setBusyItem] = useState(null);
  const [promoInput, setPromoInput] = useState('');
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoError, setPromoError] = useState('');
  const [country, setCountry] = useState('US');
  const [estimate, setEstimate] = useState(null);
  const [estimateError, setEstimateError] = useState('');
  const [estimating, setEstimating] = useState(false);

  useEffect(() => {
    refreshCart().finally(() => setReady(true));
  }, [refreshCart]);

  useEffect(() => {
    setPromoInput(cart.promo_code || '');
  }, [cart.promo_code]);

  const itemCount = cart.items?.length || 0;
  const itemsKey = (cart.items || []).map((i) => `${i.item_id}:${i.quantity}:${i.product_id}`).join('|');

  useEffect(() => {
    if (!ready || !itemCount) {
      setEstimate(null);
      return undefined;
    }
    let alive = true;
    setEstimating(true);
    api
      .get(`/api/cart${qs({ country })}`)
      .then((res) => {
        if (!alive) return;
        setEstimate(res.totals || null);
        setEstimateError(res.shipping_error || '');
      })
      .catch((err) => {
        if (!alive) return;
        setEstimate(null);
        setEstimateError(errorMessage(err));
      })
      .finally(() => alive && setEstimating(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [country, itemsKey, cart.promo_code, ready]);

  async function changeQty(item, quantity) {
    setBusyItem(item.item_id);
    try {
      const res = quantity <= 0 ? await api.del(`/api/cart/items/${item.item_id}`) : await api.patch(`/api/cart/items/${item.item_id}`, { quantity });
      setCart(res);
      if (quantity <= 0) toast(`${item.name} removed from your bag.`, 'info');
    } catch (err) {
      toast(errorMessage(err), 'danger');
      refreshCart();
    } finally {
      setBusyItem(null);
    }
  }

  async function removeItem(item) {
    await changeQty(item, 0);
  }

  async function applyPromo(e) {
    e.preventDefault();
    setPromoError('');
    if (!promoInput.trim()) return;
    setPromoBusy(true);
    try {
      const res = await api.post('/api/cart/promo', { code: promoInput.trim() });
      setCart(res);
      toast('Promotion code applied.', 'success');
    } catch (err) {
      setPromoError(errorMessage(err));
    } finally {
      setPromoBusy(false);
    }
  }

  async function removePromo() {
    setPromoBusy(true);
    setPromoError('');
    try {
      const res = await api.del('/api/cart/promo');
      setCart(res);
      setPromoInput('');
      toast('Promotion code removed.', 'info');
    } catch (err) {
      setPromoError(errorMessage(err));
    } finally {
      setPromoBusy(false);
    }
  }

  if (!ready) return <Loader label="Loading your bag…" />;

  const items = cart.items || [];
  const hasIssues = items.some((i) => i.issue);
  const converted = currency !== baseCurrency;

  return (
    <div className="container">
      <div className="page-hero">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          <span className="sep">/</span>
          <span>Your bag</span>
        </nav>
        <h1 className="display">Your bag</h1>
        <p>{items.length ? 'Review your pieces before checkout.' : 'Your bag is waiting for something good.'}</p>
      </div>

      {items.length === 0 ? (
        <Empty
          icon="bag"
          title="Your bag is empty"
          action={
            <Link to="/shop" className="btn">
              Explore the collection <Icon name="arrow-right" size={16} />
            </Link>
          }
        >
          Find something considered for everyday living.
        </Empty>
      ) : (
        <div className="cart-layout" style={{ paddingBottom: 30 }}>
          <div>
            <div className="cart-lines">
              {items.map((item) => (
                <div className="cart-line" key={item.item_id}>
                  <Link to={`/products/${item.slug}`} className="cart-line-img">
                    <img src={item.image_url || '/images/hero.jpg'} alt={item.name} />
                  </Link>
                  <div>
                    <Link to={`/products/${item.slug}`} className="cart-line-name">
                      {item.name}
                    </Link>
                    <div className="cart-line-meta">
                      {item.category_name ? `${item.category_name} · ` : ''}
                      {item.sku}
                    </div>
                    <div className="cart-line-controls">
                      <QtyStepper value={item.quantity} onChange={(q) => changeQty(item, q)} min={1} max={Math.max(1, Math.min(10, item.available || 1))} disabled={busyItem === item.item_id || !!item.issue} size="sm" />
                      <button type="button" className="text-btn" onClick={() => removeItem(item)} disabled={busyItem === item.item_id}>
                        Remove
                      </button>
                    </div>
                    {item.issue && <p className="cart-line-issue">{item.issue}</p>}
                  </div>
                  <div className="cart-line-total">
                    <div>{price(item.line_total_cents)}</div>
                    <div className="small muted" style={{ fontWeight: 400 }}>
                      {price(item.unit_price_cents)} each
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <div style={{ marginTop: 18 }}>
              <Link to="/shop" className="link-arrow">
                <Icon name="arrow-left" size={16} /> Continue shopping
              </Link>
            </div>
          </div>

          <aside className="summary-card" aria-label="Order summary">
            <h2>Order summary</h2>

            {cart.promo ? (
              <div className="applied-promo">
                <span>
                  {cart.promo.code} — {cart.promo.name}
                </span>
                <button type="button" className="text-btn" style={{ color: 'inherit' }} onClick={removePromo} disabled={promoBusy}>
                  Remove
                </button>
              </div>
            ) : (
              <form onSubmit={applyPromo}>
                <label className="sr-only" htmlFor="promo">
                  Promotion code
                </label>
                <div className="promo-row">
                  <input id="promo" className="input" placeholder="Promotion code" value={promoInput} onChange={(e) => setPromoInput(e.target.value.toUpperCase())} />
                  <button type="submit" className="btn btn-sm btn-outline" disabled={promoBusy || !promoInput.trim()}>
                    Apply
                  </button>
                </div>
                {promoError && <p className="cart-line-issue">{promoError}</p>}
                {cart.promo_error && !promoError && <p className="cart-line-issue">{cart.promo_error}</p>}
              </form>
            )}

            <div className="summary-row">
              <span>Subtotal</span>
              <span>{price(cart.subtotal_cents)}</span>
            </div>
            {cart.promo && cart.promo.discount_cents > 0 && (
              <div className="summary-row discount">
                <span>Discount ({cart.promo.code})</span>
                <span>−{price(cart.promo.discount_cents)}</span>
              </div>
            )}

            <div>
              <label className="field-label" htmlFor="estimate-country" style={{ display: 'block', marginBottom: 6 }}>
                Estimate shipping &amp; tax
              </label>
              <select id="estimate-country" className="select" value={country} onChange={(e) => setCountry(e.target.value)}>
                {ESTIMATE_COUNTRIES.map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            {estimateError && <p className="cart-line-issue">{estimateError}</p>}
            {estimate && (
              <>
                <div className="summary-row">
                  <span>
                    Shipping{estimate.shipping?.method_name ? ` (${estimate.shipping.method_name})` : ''}
                  </span>
                  <span>{estimate.shipping_cents === 0 ? 'Free' : price(estimate.shipping_cents)}</span>
                </div>
                <div className="summary-row">
                  <span>Tax{estimate.tax_rate ? ` (${estimate.tax_rate}%)` : ''}</span>
                  <span>{price(estimate.tax_cents)}</span>
                </div>
              </>
            )}
            {estimating && !estimate && <p className="summary-note">Estimating shipping…</p>}

            <div className="summary-total">
              <span>Estimated total</span>
              <span>{estimate ? price(estimate.total_cents) : price(cart.subtotal_cents)}</span>
            </div>
            <p className="summary-note">
              Shipping and taxes are confirmed at checkout. Orders are charged in {baseCurrency}.
              {converted && ' Converted prices are estimates based on our published exchange rates.'}
            </p>
            {hasIssues && (
              <div className="notice notice-warn">
                <Icon name="alert" size={18} />
                <div>Some items need attention before checkout. Adjust quantities or remove unavailable items.</div>
              </div>
            )}
            <button type="button" className="btn btn-lg btn-block" disabled={hasIssues} onClick={() => navigate('/checkout')}>
              Proceed to checkout <Icon name="arrow-right" size={17} />
            </button>
            <p className="summary-note" style={{ textAlign: 'center' }}>
              Secure checkout · 30-day returns
            </p>
          </aside>
        </div>
      )}
    </div>
  );
}
