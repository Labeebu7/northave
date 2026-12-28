import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

const StoreContext = createContext(null);

export function StoreProvider({ children }) {
  const [settings, setSettings] = useState(null);
  const [settingsError, setSettingsError] = useState(null);
  const [cart, setCart] = useState({ item_count: 0, items: [], subtotal_cents: 0 });
  const [admin, setAdmin] = useState(null);
  const [currencyState, setCurrencyState] = useState(() => {
    try {
      return localStorage.getItem('nh_currency') || '';
    } catch {
      return '';
    }
  });
  const [toasts, setToasts] = useState([]);

  const toast = useCallback((message, tone = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((list) => [...list, { id, message, tone }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 4200);
  }, []);

  const refreshSettings = useCallback(async () => {
    try {
      const s = await api.get('/api/store');
      setSettings(s);
      setSettingsError(null);
      return s;
    } catch (e) {
      setSettingsError(e);
      return null;
    }
  }, []);

  const refreshCart = useCallback(async () => {
    try {
      const c = await api.get('/api/cart');
      setCart(c);
      return c;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    refreshSettings();
    refreshCart();
    api
      .get('/api/admin/auth/me')
      .then((r) => setAdmin(r.user))
      .catch(() => setAdmin(null));
  }, [refreshSettings, refreshCart]);

  // Apply admin-controlled appearance (accent, ink, paper, display font).
  useEffect(() => {
    if (!settings) return;
    const a = settings.appearance || {};
    const root = document.documentElement;
    if (a.accent) root.style.setProperty('--accent', a.accent);
    if (a.ink) root.style.setProperty('--ink', a.ink);
    if (a.paper) root.style.setProperty('--paper', a.paper);
    if (a.display_font === 'sans') root.style.setProperty('--font-display', 'var(--font-sans)');
    else root.style.removeProperty('--font-display');
  }, [settings]);

  const currencies = useMemo(
    () => (settings?.currencies?.length ? settings.currencies : [{ code: 'USD', symbol: '$', rate: 1, name: 'US Dollar' }]),
    [settings],
  );
  const baseCurrency = settings?.store?.base_currency || 'USD';
  const activeCurrency = currencies.find((c) => c.code === currencyState) || currencies.find((c) => c.code === baseCurrency) || currencies[0];

  const setCurrency = useCallback((code) => {
    try {
      localStorage.setItem('nh_currency', code);
    } catch {
      /* ignore */
    }
    setCurrencyState(code);
  }, []);

  const formatBase = useCallback((cents, code = baseCurrency) => {
    try {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).format((Number(cents) || 0) / 100);
    } catch {
      return `${code} ${((Number(cents) || 0) / 100).toFixed(2)}`;
    }
  }, [baseCurrency]);

  /** Format base-currency cents in the shopper's selected currency (display estimate). */
  const price = useCallback(
    (cents, { base = false } = {}) => {
      const amount = Number(cents) || 0;
      if (base || activeCurrency.code === baseCurrency) return formatBase(amount, baseCurrency);
      return formatBase(Math.round(amount * (Number(activeCurrency.rate) || 1)), activeCurrency.code);
    },
    [activeCurrency, baseCurrency, formatBase],
  );

  const value = useMemo(
    () => ({
      settings,
      settingsError,
      refreshSettings,
      cart,
      setCart,
      refreshCart,
      admin,
      setAdmin,
      currencies,
      baseCurrency,
      currency: activeCurrency.code,
      activeCurrency,
      setCurrency,
      price,
      formatBase,
      toast,
      toasts,
    }),
    [settings, settingsError, refreshSettings, cart, refreshCart, admin, currencies, baseCurrency, activeCurrency, setCurrency, price, formatBase, toast, toasts],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}

export function useApi(path, deps = []) {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) {
      setState({ loading: false, data: null, error: null });
      return undefined;
    }
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    api
      .get(path)
      .then((data) => {
        if (alive) setState({ loading: false, data, error: null });
      })
      .catch((error) => {
        if (alive) setState({ loading: false, data: null, error });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, tick, ...deps]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const setData = useCallback((updater) => {
    setState((s) => ({ ...s, data: typeof updater === 'function' ? updater(s.data) : updater }));
  }, []);
  return { ...state, reload, setData };
}

export function useDocumentTitle(title) {
  const { settings } = useStore();
  useEffect(() => {
    const store = settings?.store?.name || 'NORTHAVE';
    document.title = title ? `${title} — ${store}` : `${store} — ${settings?.store?.tagline || ''}`;
  }, [title, settings]);
}

export function Toaster() {
  const { toasts } = useStore();
  return (
    <div className="toaster" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.tone}`}>
          {t.message}
        </div>
      ))}
    </div>
  );
}
