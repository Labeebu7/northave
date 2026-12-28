import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useStore } from '../../lib/store.jsx';
import { Icon } from '../../components/Icons.jsx';
import { Loader } from '../../components/UI.jsx';

const NAV = [
  { title: 'Overview', items: [{ to: '/admin', label: 'Dashboard', icon: 'grid', end: true }] },
  {
    title: 'Store',
    items: [
      { to: '/admin/products', label: 'Products', icon: 'package', perm: 'products:read' },
      { to: '/admin/categories', label: 'Categories', icon: 'layers', perm: 'products:read' },
      { to: '/admin/collections', label: 'Collections', icon: 'heart', perm: 'products:read' },
      { to: '/admin/orders', label: 'Orders', icon: 'bag', perm: 'orders:read' },
      { to: '/admin/cases', label: 'Cases', icon: 'alert', perm: 'ops:read' },
      { to: '/admin/refunds', label: 'Refunds', icon: 'undo', perm: 'orders:read' },
      { to: '/admin/promotions', label: 'Promotions', icon: 'tag', perm: 'promotions:read' },
      { to: '/admin/suppliers', label: 'Suppliers', icon: 'truck', perm: 'suppliers:read' },
      { to: '/admin/content', label: 'Content', icon: 'edit', perm: 'content:read' },
    ],
  },
  {
    title: 'Customers',
    items: [
      { to: '/admin/customers', label: 'Customers', icon: 'users', perm: 'customers:read' },
      { to: '/admin/tickets', label: 'Support tickets', icon: 'ticket', perm: 'ops:read' },
    ],
  },
  {
    title: 'Growth',
    items: [
      { to: '/admin/analytics', label: 'Analytics', icon: 'chart', perm: 'analytics:read' },
      { to: '/admin/ai', label: 'AI studio', icon: 'sparkle', perm: 'ai:read' },
      { to: '/admin/expenses', label: 'Expenses', icon: 'card', perm: 'expenses:read' },
    ],
  },
  {
    title: 'Administration',
    items: [
      { to: '/admin/staff', label: 'Staff & roles', icon: 'users', perm: 'staff:read' },
      { to: '/admin/settings', label: 'Settings', icon: 'settings', perm: 'settings:read' },
      { to: '/admin/system', label: 'System', icon: 'activity', perm: 'system:read' },
      { to: '/admin/security', label: 'Security', icon: 'shield', perm: 'security:read' },
    ],
  },
];

export function can(admin, perm) {
  if (!perm) return true;
  const perms = admin?.permissions || [];
  return perms.includes('*') || perms.includes(perm);
}

export default function AdminLayout() {
  const { refreshCart, setAdmin } = useStore();
  const location = useLocation();
  const navigate = useNavigate();
  const [state, setState] = useState({ loading: true, user: null });
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .get('/api/admin/auth/me')
      .then((r) => alive && setState({ loading: false, user: r.user || null }))
      .catch(() => alive && setState({ loading: false, user: null }));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    setOpen(false);
    document.title = 'Control centre — NORTHAVE';
  }, [location.pathname]);

  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  if (state.loading) return <Loader label="Opening the control centre…" />;
  if (!state.user) return <Navigate to="/account/login" state={{ from: location.pathname }} replace />;
  const user = state.user;

  async function logout() {
    try {
      await api.post('/api/admin/auth/logout');
    } catch {
      /* ignore */
    }
    setAdmin(null);
    await refreshCart();
    setState({ loading: false, user: null });
    navigate('/', { replace: true });
  }

  return (
    <div className="admin-shell">
      <aside className={`admin-sidebar ${open ? 'is-open' : ''}`} aria-label="Admin navigation">
        <div className="admin-brand">
          <div>
            <span className="brand">NORTHAVE</span>
            <small>Control centre</small>
          </div>
          <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close menu" style={{ color: '#e9e6e0', display: 'none' }} id="admin-sidebar-close">
            <Icon name="close" />
          </button>
        </div>
        <nav className="admin-nav">
          {NAV.map((group) => {
            const items = group.items.filter((it) => can(user, it.perm));
            if (!items.length) return null;
            return (
              <div key={group.title}>
                <div className="admin-nav-title">{group.title}</div>
                {items.map((it) => (
                  <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => (isActive ? 'is-active' : '')}>
                    <Icon name={it.icon} size={17} />
                    {it.label}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="admin-sidebar-foot">
          <div className="admin-user">
            <strong>{user.name || user.email}</strong>
            <span>
              {user.role === 'admin' ? 'Administrator' : user.role_name || 'Staff'} · {user.email}
            </span>
          </div>
          <Link to="/">
            <Icon name="store" size={16} /> View storefront
          </Link>
          <button type="button" onClick={logout}>
            <Icon name="logout" size={16} /> Sign out
          </button>
        </div>
      </aside>
      <div className={`admin-overlay ${open ? 'is-open' : ''}`} onClick={() => setOpen(false)} />
      <div className="admin-main">
        <div className="admin-topbar">
          <button type="button" className="icon-btn" onClick={() => setOpen(true)} aria-label="Open menu" style={{ color: '#f6f3ee' }}>
            <Icon name="menu" />
          </button>
          <span className="brand">NORTHAVE</span>
          <Link to="/" aria-label="View storefront" style={{ color: '#f6f3ee' }}>
            <Icon name="store" />
          </Link>
        </div>
        <div className="admin-content">
          <Outlet context={{ admin: user, setAdmin: (u) => setState({ loading: false, user: u }) }} />
        </div>
      </div>
    </div>
  );
}
