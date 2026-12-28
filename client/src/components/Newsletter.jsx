import { useState } from 'react';
import { api, errorMessage } from '../lib/api.js';
import { useStore } from '../lib/store.jsx';

export function NewsletterBand({ title, subtitle, buttonLabel = 'Subscribe' }) {
  const { toast, settings } = useStore();
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (!consent) {
      setError('Please tick the consent box to subscribe.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.post('/api/newsletter', { email, consent: true });
      toast(res.message || 'You are subscribed.', 'success');
      setEmail('');
      setConsent(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="newsletter-band">
      <div>
        <div className="eyebrow" style={{ color: 'rgba(246,243,238,.65)' }}>
          Newsletter
        </div>
        <h2>{title || 'Notes from the studio'}</h2>
        <p>{subtitle || 'Occasional emails about new pieces, restocks and studio stories. No noise.'}</p>
      </div>
      <form onSubmit={submit} noValidate>
        <div className="newsletter-form">
          <label className="sr-only" htmlFor="newsletter-email">
            Email address
          </label>
          <input id="newsletter-email" type="email" name="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <button type="submit" className="btn" disabled={busy}>
            {busy ? 'Subscribing…' : buttonLabel}
          </button>
        </div>
        <label className="newsletter-consent">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>
            I agree to receive marketing emails from {settings?.store?.name || 'NORTHAVE'}. I can unsubscribe at any time. See our{' '}
            <a href="/pages/privacy-policy" style={{ textDecoration: 'underline' }}>
              privacy policy
            </a>
            .
          </span>
        </label>
        {error && (
          <p role="alert" style={{ color: '#ffb4a8', fontSize: '.84rem', marginTop: 8 }}>
            {error}
          </p>
        )}
      </form>
    </div>
  );
}
