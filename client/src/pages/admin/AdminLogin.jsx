import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useStore } from '../../lib/store.jsx';
import { ErrorNote, Field } from '../../components/UI.jsx';

export default function AdminLogin() {
  const navigate = useNavigate();
  const location = useLocation();
  const { setAdmin, toast } = useStore();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    document.title = 'Admin sign in — NORTHAVE';
    api
      .get('/api/admin/auth/me')
      .then((r) => {
        if (r.user) navigate(location.state?.from || '/admin', { replace: true });
        else setChecking(false);
      })
      .catch(() => setChecking(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await api.post('/api/admin/auth/login', form);
      setAdmin(res.user);
      toast(`Welcome back, ${String(res.user.name || res.user.email).split(' ')[0]}.`, 'success');
      navigate(location.state?.from || '/admin', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-login-page">
      <div className="admin-login-art">
        <img src="/images/editorial.jpg" alt="" />
        <div>
          <span className="brand" style={{ color: '#f6f3ee', display: 'inline-block', marginBottom: 26 }}>
            NORTHAVE
          </span>
          <h2>One calm place to run the whole store.</h2>
          <p>Orders, stock, customers, content and settings — with the numbers that come straight from your records.</p>
        </div>
      </div>
      <div className="admin-login-form">
        <div className="auth-card">
          <div className="eyebrow">Control centre</div>
          <h1>Admin sign in</h1>
          <p className="auth-sub">For store owners and staff with an invitation.</p>
          {checking ? (
            <p className="small muted">Checking your session…</p>
          ) : (
            <form onSubmit={submit} noValidate>
              {error && <ErrorNote error={error} />}
              <Field label="Work email">
                <input className="input" type="email" autoComplete="username" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} required autoFocus />
              </Field>
              <Field label="Password">
                <input className="input" type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} required />
              </Field>
              <button type="submit" className="btn btn-block btn-lg" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
          )}
          <div className="auth-alt">
            <Link to="/">← Back to the store</Link>
          </div>
          <p className="small muted" style={{ marginTop: 14, textAlign: 'center' }}>
            Staff accounts are invite-only. Ask a store administrator to send you an invitation.
          </p>
        </div>
      </div>
    </div>
  );
}
