import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { ErrorNote, Field, Loader, Notice } from '../../components/UI.jsx';

export default function AcceptInvite() {
  const navigate = useNavigate();
  const token = new URLSearchParams(window.location.search).get('token') || '';
  const [state, setState] = useState({ loading: true, invite: null, error: null });
  const [form, setForm] = useState({ name: '', password: '', confirm: '' });
  const [submitError, setSubmitError] = useState(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});

  useEffect(() => {
    document.title = 'Accept invitation — NORTHAVE';
    if (!token) {
      setState({ loading: false, invite: null, error: { message: 'This invitation link is missing its token. Ask an administrator for a new invite.' } });
      return;
    }
    api
      .get(`/api/admin/auth/invite/${encodeURIComponent(token)}`)
      .then((r) => setState({ loading: false, invite: r.invite, error: null }))
      .catch((error) => setState({ loading: false, invite: null, error }));
  }, [token]);

  async function submit(e) {
    e.preventDefault();
    setSubmitError(null);
    setFieldErrors({});
    if (form.password !== form.confirm) {
      setFieldErrors({ confirm: 'The passwords do not match.' });
      return;
    }
    setBusy(true);
    try {
      await api.post('/api/admin/auth/accept-invite', { token, name: form.name, password: form.password });
      setDone(true);
    } catch (err) {
      setSubmitError(err);
      if (err.details && typeof err.details === 'object') setFieldErrors(err.details);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-login-page" style={{ gridTemplateColumns: '1fr' }}>
      <div className="admin-login-form" style={{ minHeight: '100vh' }}>
        <div className="auth-card">
          <div className="eyebrow">Staff invitation</div>
          {state.loading ? (
            <Loader label="Checking invitation…" />
          ) : state.error ? (
            <>
              <h1>Invitation not available</h1>
              <p className="auth-sub">This link cannot be used.</p>
              <ErrorNote error={state.error} />
              <div className="auth-alt">
                <Link to="/admin/login">Go to admin sign in</Link>
              </div>
            </>
          ) : done ? (
            <>
              <h1>You are all set</h1>
              <p className="auth-sub">Your staff account is ready.</p>
              <Notice tone="success" icon="check">
                Sign in with your email and the password you just chose.
              </Notice>
              <div className="form-actions">
                <button type="button" className="btn btn-block" onClick={() => navigate('/admin/login')}>
                  Go to sign in
                </button>
              </div>
            </>
          ) : (
            <>
              <h1>Join the {state.invite.role_name || 'staff'} team</h1>
              <p className="auth-sub">
                Invitation for <strong>{state.invite.email}</strong>
                {state.invite.role_description ? ` — ${state.invite.role_description}` : ''}.
              </p>
              <form onSubmit={submit} noValidate>
                {submitError && <ErrorNote error={submitError} />}
                <Field label="Your full name" error={fieldErrors.name}>
                  <input className="input" autoComplete="name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
                </Field>
                <Field label="Choose a password" hint="At least 10 characters, with a letter and a number." error={fieldErrors.password}>
                  <input className="input" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} required />
                </Field>
                <Field label="Confirm password" error={fieldErrors.confirm}>
                  <input className="input" type="password" autoComplete="new-password" value={form.confirm} onChange={(e) => setForm((f) => ({ ...f, confirm: e.target.value }))} required />
                </Field>
                <button type="submit" className="btn btn-block btn-lg" disabled={busy}>
                  {busy ? 'Creating account…' : 'Create my staff account'}
                </button>
              </form>
              <p className="small muted" style={{ marginTop: 14 }}>
                This invitation is valid until {new Date(state.invite.expires_at).toLocaleString('en-GB')}.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
