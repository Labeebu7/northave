import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useStore } from '../lib/store.jsx';
import { Icon } from './Icons.jsx';
import { Loader } from './UI.jsx';

function Brand() {
  const { settings } = useStore();
  return (
    <Link to="/" className="brand" aria-label={`${settings?.store?.name || 'NORTHAVE'} home`}>
      {settings?.store?.name || 'NORTHAVE'}
      <span className="brand-dot" aria-hidden="true" />
    </Link>
  );
}

function CurrencyPicker({ className = 'currency-select' }) {
  const { currencies, currency, setCurrency } = useStore();
  if (!currencies || currencies.length <= 1) return null;
  return (
    <select className={className} value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Display currency">
      {currencies.map((c) => (
        <option key={c.code} value={c.code}>
          {c.code}
        </option>
      ))}
    </select>
  );
}

function MaintenanceScreen({ message }) {
  const { settings } = useStore();
  return (
    <div className="center-page" style={{ minHeight: '100vh' }}>
      <div className="brand" style={{ fontSize: '1.4rem' }}>
        {settings?.store?.name || 'NORTHAVE'}
      </div>
      <p className="eyebrow" style={{ marginBottom: 0 }}>
        Back soon
      </p>
      <h1>We are making a few improvements</h1>
      <p>{message || 'The store is briefly unavailable. Please check back soon.'}</p>
      {settings?.store?.support_email && (
        <p className="small">
          Need help? Email{' '}
          <a href={`mailto:${settings.store.support_email}`} style={{ textDecoration: 'underline' }}>
            {settings.store.support_email}
          </a>
        </p>
      )}
    </div>
  );
}

export default function StoreLayout() {
  const { settings, settingsError, refreshSettings, cart, admin, refreshCart, toast, currency } = useStore();
  const location = useLocation();
  const navigate = useNavigate();
  const [nav, setNav] = useState({ header: [], footer: [], footer_legal: [] });
  const [menuOpen, setMenuOpen] = useState(false);
  const [consent, setConsent] = useState(() => {
    try {
      return localStorage.getItem('nh_cookie_consent') || '';
    } catch {
      return '';
    }
  });
  const [consentBusy, setConsentBusy] = useState(false);

  useEffect(() => {
    api
      .get('/api/navigation')
      .then((n) => setNav({ header: n.header || [], footer: n.footer || [], footer_legal: n.footer_legal || [] }))
      .catch(() => {});
  }, [settings?.store?.name]);

  useEffect(() => {
    setMenuOpen(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);

  useEffect(() => {
    document.body.style.overflow = menuOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [menuOpen]);

  useEffect(() => {
    if (consent) localStorage.setItem('nh_cookie_consent', consent);
  }, [consent]);

  useEffect(() => {
    if (!location.pathname.startsWith('/admin')) refreshCart();
  }, [location.pathname, refreshCart]);

  async function recordConsent(granted) {
    setConsentBusy(true);
    try {
      await api.post('/api/consent', { type: 'cookies', granted });
    } catch {
      /* consent is still remembered locally */
    }
    setConsent(granted ? 'accepted' : 'rejected');
    setConsentBusy(false);
    toast(granted ? 'Optional cookies accepted.' : 'Only essential cookies will be used.', 'info');
  }

  if (!settings && !settingsError) {
    return (
      <div className="center-page" style={{ minHeight: '100vh' }}>
        <Loader label="Opening the store…" />
      </div>
    );
  }
  if (settingsError && !settings) {
    return (
      <div className="center-page" style={{ minHeight: '100vh' }}>
        <h1>The store is taking a moment</h1>
        <p>{settingsError.message}</p>
        <button type="button" className="btn" onClick={refreshSettings}>
          Try again
        </button>
      </div>
    );
  }
  if (settings.maintenance?.enabled && !admin) {
    return <MaintenanceScreen message={settings.maintenance.message} />;
  }

  const store = settings.store;
  const headerLinks = nav.header.length ? nav.header : [{ id: 'h1', label: 'Shop all', url: '/shop' }];
  const legalLinks = [{ id: 'sup', label: 'Support', url: '/support' }, { id: 'trk', label: 'Track your order', url: '/track' }, ...nav.footer_legal];
  const seen = new Set();
  const uniqueLegal = legalLinks.filter((l) => (seen.has(l.url) ? false : (seen.add(l.url), true)));
  const year = new Date().getFullYear();

  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      {settings.maintenance?.enabled && admin && (
        <div className="announce" style={{ background: '#96621b' }}>
          Maintenance mode is on — only signed-in staff can see the storefront.{' '}
          <Link to="/admin/settings" style={{ textDecoration: 'underline' }}>
            Manage
          </Link>
        </div>
      )}
      {store.announcement && !settings.maintenance?.enabled && <div className="announce">{store.announcement}</div>}
      <header className="site-header">
        <div className="container site-header-inner">
          <Brand />
          <nav className="nav" aria-label="Main navigation">
            {headerLinks.map((l) => (
              <NavLink key={l.id || l.url} to={l.url} className={({ isActive }) => (isActive ? 'active' : '')} end={l.url === '/'}>
                {l.label}
              </NavLink>
            ))}
          </nav>
          <div className="header-actions">
            <CurrencyPicker />
            <Link to="/shop" className="icon-btn" aria-label="Search products">
              <Icon name="search" />
            </Link>
            <Link to={admin ? '/admin' : '/account'} className="icon-btn account-link" aria-label={admin ? 'Admin control centre' : 'Your account'}>
              <Icon name="user" />
            </Link>
            <Link to="/account/wishlist" className="icon-btn wishlist-link" aria-label="Wishlist">
              <Icon name="heart" />
            </Link>
            <Link to="/cart" className="icon-btn cart-link" aria-label={`Shopping bag, ${cart.item_count || 0} items`}>
              <Icon name="bag" />
              {cart.item_count > 0 && <span className="cart-count">{cart.item_count}</span>}
            </Link>
            <button type="button" className="icon-btn mobile-menu-btn" aria-label="Open menu" onClick={() => setMenuOpen(true)}>
              <Icon name="menu" />
            </button>
          </div>
        </div>
      </header>

      {menuOpen && (
        <div className="mobile-drawer" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="mobile-drawer-head">
            <Brand />
            <button type="button" className="icon-btn" aria-label="Close menu" onClick={() => setMenuOpen(false)}>
              <Icon name="close" />
            </button>
          </div>
          {headerLinks.map((l) => (
            <Link key={l.id || l.url} to={l.url} className="drawer-link" onClick={() => setMenuOpen(false)}>
              {l.label}
              <Icon name="arrow-right" size={18} />
            </Link>
          ))}
          <div className="drawer-foot">
            <Link to={admin ? '/admin' : '/account'} onClick={() => setMenuOpen(false)}>
              {admin ? 'Admin control centre' : 'Your account'}
            </Link>
            <Link to="/account/wishlist" onClick={() => setMenuOpen(false)}>
              Wishlist
            </Link>
            <Link to="/track" onClick={() => setMenuOpen(false)}>
              Track your order
            </Link>
            <Link to="/support" onClick={() => setMenuOpen(false)}>
              Support
            </Link>
            <CurrencyPicker className="select" />
          </div>
        </div>
      )}

      <main id="main">
        <Outlet />
      </main>

      <footer className="site-footer">
        <div className="container">
          <div className="footer-grid">
            <div className="footer-brand">
              <Brand />
              <p>{store.tagline}</p>
            </div>
            <div className="footer-col">
              <h4>Explore</h4>
              {(nav.footer.length ? nav.footer : [{ id: 'f1', label: 'Shop all', url: '/shop' }, { id: 'f2', label: 'Collections', url: '/collections' }]).map((l) => (
                <Link key={l.id || l.url} to={l.url}>
                  {l.label}
                </Link>
              ))}
            </div>
            <div className="footer-col">
              <h4>Help</h4>
              {uniqueLegal.slice(0, 4).map((l) => (
                <Link key={l.id || l.url} to={l.url}>
                  {l.label}
                </Link>
              ))}
            </div>
            <div className="footer-col">
              <h4>Legal</h4>
              {uniqueLegal.slice(4).map((l) => (
                <Link key={l.id || l.url} to={l.url}>
                  {l.label}
                </Link>
              ))}
              <Link to="/pages/contact">Contact</Link>
            </div>
          </div>
          <div className="footer-bottom">
            <span>
              © {year} {settings.business?.legal_name || store.name}. All rights reserved.
            </span>
            <div className="footer-legal">
              <span>Prices shown in {currency}. Orders are charged in {store.base_currency}.</span>
            </div>
          </div>
        </div>
      </footer>

      {consent === '' && !settings.maintenance?.enabled && (
        <div className="cookie-bar" role="dialog" aria-label="Cookie preferences">
          <p>
            We use strictly necessary cookies for your bag and sign-in. With your permission we may also use optional cookies to understand how the store is used. Read our{' '}
            <Link to="/pages/cookie-policy">cookie policy</Link>.
          </p>
          <div className="cookie-actions">
            <button type="button" className="btn btn-sm btn-outline" disabled={consentBusy} onClick={() => recordConsent(false)}>
              Reject optional
            </button>
            <button type="button" className="btn btn-sm" disabled={consentBusy} onClick={() => recordConsent(true)}>
              Accept all
            </button>
          </div>
        </div>
      )}
    </>
  );
}
