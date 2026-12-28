import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../lib/api.js';
import { useApi, useDocumentTitle, useStore } from '../../lib/store.jsx';
import { DangerButton, ErrorNote, Field, Loader, Modal, Notice, PageHead, StatusBadge, Tabs } from '../../components/UI.jsx';
import { Icon } from '../../components/Icons.jsx';
import { centsToDollars, dollarsToCents } from '../../lib/format.js';

const GROUPS = [
  ['store', 'Store'],
  ['appearance', 'Appearance'],
  ['business', 'Business details'],
  ['maintenance', 'Maintenance'],
  ['seo', 'SEO'],
  ['payments', 'Payments'],
  ['email', 'Email'],
  ['ai', 'AI'],
  ['automation', 'Automation'],
  ['tax', 'Tax rules'],
  ['shipping', 'Shipping rules'],
  ['security', 'Security'],
];

const FIELD_META = {
  'store.name': { label: 'Store name' },
  'store.tagline': { label: 'Tagline', hint: 'Shown in the footer and browser title.' },
  'store.announcement': { label: 'Announcement bar', type: 'textarea', rows: 2, hint: 'Shown at the top of every storefront page. Leave empty to hide it.' },
  'store.support_email': { label: 'Support email', hint: 'Shown on policy pages and the support centre.' },
  'store.support_phone': { label: 'Support phone (optional)' },
  'store.base_currency': { label: 'Base currency', hint: '3-letter code. Orders are stored and charged in this currency.' },
  'business.legal_name': { label: 'Legal business name', hint: 'Used in policy pages and the footer copyright line.' },
  'business.registration_number': { label: 'Company registration number' },
  'business.vat_number': { label: 'VAT / tax number' },
  'business.address_line1': { label: 'Address line 1' },
  'business.address_line2': { label: 'Address line 2' },
  'business.city': { label: 'City' },
  'business.region': { label: 'State / region' },
  'business.postal_code': { label: 'Postal code' },
  'business.country': { label: 'Country' },
  'business.email': { label: 'Business email' },
  'business.phone': { label: 'Business phone' },
  'appearance.accent': { label: 'Accent colour', type: 'color', hint: 'Buttons, highlights and links. Hex like #c0563b.' },
  'appearance.ink': { label: 'Ink colour', type: 'color', hint: 'Main text and dark surfaces.' },
  'appearance.paper': { label: 'Paper colour', type: 'color', hint: 'Page background.' },
  'appearance.display_font': { label: 'Heading style', type: 'select', options: [['serif', 'Editorial serif'], ['sans', 'Clean sans-serif']] },
  'appearance.radius': { label: 'Corner style', type: 'select', options: [['soft', 'Soft'], ['sharp', 'Sharp']] },
  'maintenance.enabled': { label: 'Maintenance mode', hint: 'When on, visitors see the maintenance message. Signed-in staff can still preview the storefront.' },
  'maintenance.message': { label: 'Maintenance message', type: 'textarea', rows: 3 },
  'seo.title_template': { label: 'Page title template', hint: 'Use {title} and {store}. Example: {title} — {store}' },
  'seo.meta_description': { label: 'Default meta description', type: 'textarea', rows: 3, hint: 'Up to about 160 characters works best in search results.' },
  'seo.index_enabled': { label: 'Allow search engines to index the store', hint: 'When off, robots.txt blocks crawling and pages send noindex.' },
  'seo.google_verification': { label: 'Google site verification code (optional)' },
  'seo.og_image': { label: 'Social share image', hint: 'Path like /images/hero.jpg or an https:// URL.' },
  'payments.provider': { label: 'Payment provider', type: 'select', options: [['mock', 'Mock — test payments only'], ['stripe', 'Stripe']] },
  'payments.test_mode': { label: 'Test mode', hint: 'Test mode makes no real charges. Turn off only with a live Stripe key.' },
  'payments.stripe_publishable_key': { label: 'Stripe publishable key', hint: 'Starts with pk_. The secret key and webhook secret go in server environment variables.' },
  'payments.enabled_methods': { label: 'Enabled payment methods', type: 'list', hint: 'Comma separated. Example: card' },
  'email.provider': { label: 'Email provider', type: 'select', options: [['console', 'Console — logs only, no real emails'], ['resend', 'Resend']] },
  'email.from_name': { label: 'From name' },
  'email.from_email': { label: 'From email', hint: 'Must be an address on a domain you have verified with your email provider.' },
  'ai.provider': { label: 'AI provider', type: 'select', options: [['none', 'None'], ['openai', 'OpenAI'], ['openai_compatible', 'OpenAI-compatible'], ['openrouter', 'OpenRouter'], ['anthropic_compatible', 'Anthropic-compatible']] },
  'ai.enabled': { label: 'Enable AI assistants', hint: 'Requires AI_API_KEY in the server environment variables.' },
  'ai.model': { label: 'Model name', hint: 'For example gpt-4o-mini or your provider’s model ID.' },
  'ai.temperature': { label: 'Creativity (0–2)', hint: 'Lower is more predictable. 0.4 is a good default.' },
  'ai.features': { label: 'AI features (JSON)', type: 'json', hint: 'Example: {"content": true, "seo": true, "support": true, "bi": true}' },
  'automation.low_stock_threshold': { label: 'Default low stock threshold (units)', hint: 'Products without their own threshold use this value.' },
  'automation.fraud_review_threshold': { label: 'Fraud review threshold (score)', hint: 'Orders at or above this score are flagged high risk. Default 60.' },
  'automation.auto_submit_suppliers': { label: 'Automatically submit paid orders to suppliers' },
  'automation.duplicate_window_hours': { label: 'Duplicate order window (hours)' },
  'automation.abandoned_cart_hours': { label: 'Abandoned cart after (hours)' },
  'automation.job_retention_days': { label: 'Keep finished jobs (days)' },
  'automation.auto_backup_hours': { label: 'Automatic backup every (hours)' },
  'tax.prices_include_tax': { label: 'Product prices include tax' },
  'tax.default_rate_percent': { label: 'Default tax rate (%)', hint: 'Used for countries without a specific rate.' },
  'shipping.free_shipping_threshold_cents': { label: 'Free shipping threshold (cents)', hint: '15000 = $150.00. Used by methods with a free-over rule.' },
  'shipping.allow_unsupported_countries': { label: 'Allow checkout to countries without a shipping zone', hint: 'Off is safer: customers see a clear “we do not ship there yet” message.' },
  'security.admin_session_hours': { label: 'Admin session length (hours)' },
  'security.customer_session_days': { label: 'Customer session length (days)' },
  'security.max_login_attempts': { label: 'Maximum login attempts' },
  'security.login_lockout_minutes': { label: 'Lockout after too many attempts (minutes)' },
};

function toFormValue(value) {
  if (Array.isArray(value)) return value.join(', ');
  if (value && typeof value === 'object') return JSON.stringify(value);
  return value;
}

function GroupForm({ group, values, meta, onSaved }) {
  const { toast, refreshSettings } = useStore();
  const [form, setForm] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    const next = {};
    for (const [k, v] of Object.entries(values || {})) next[k] = toFormValue(v);
    setForm(next);
    setError(null);
  }, [values]);

  const entries = Object.entries(values || {});
  if (!entries.length) return null;

  function buildPayload() {
    const payload = {};
    for (const [k, original] of entries) {
      const raw = form[k];
      if (typeof original === 'boolean') payload[k] = !!raw;
      else if (typeof original === 'number') {
        const n = Number(raw);
        if (!Number.isFinite(n)) throw new Error(`“${FIELD_META[`${group}.${k}`]?.label || k}” must be a number.`);
        payload[k] = n;
      } else if (Array.isArray(original)) {
        payload[k] = String(raw || '')
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean);
      } else if (original && typeof original === 'object') {
        try {
          const parsed = raw && String(raw).trim() ? JSON.parse(raw) : {};
          if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
          payload[k] = parsed;
        } catch {
          throw new Error(`“${FIELD_META[`${group}.${k}`]?.label || k}” must be valid JSON.`);
        }
      } else payload[k] = String(raw ?? '');
    }
    return payload;
  }

  async function save(e) {
    e.preventDefault();
    setError(null);
    let payload;
    try {
      payload = buildPayload();
    } catch (err) {
      setError({ message: err.message });
      return;
    }
    setBusy(true);
    try {
      const res = await api.put(`/api/admin/settings/${group}`, { values: payload });
      toast('Settings saved.', 'success');
      onSaved(res.values);
      if (group === 'appearance' || group === 'store') refreshSettings();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const prov = meta?.providers || {};

  return (
    <form className="card card-pad stack" onSubmit={save} noValidate style={{ maxWidth: 920 }}>
      {error && <ErrorNote error={error} />}

      {group === 'payments' && (
        <Notice tone={prov.payments?.stripe_key_present ? 'success' : 'neutral'} icon="info">
          <div>
            Environment status: Stripe secret key {prov.payments?.stripe_key_present ? 'present' : 'missing (STRIPE_SECRET_KEY)'} · Stripe webhook secret{' '}
            {prov.payments?.stripe_webhook_present ? 'present' : 'missing (STRIPE_WEBHOOK_SECRET)'} · publishable key {prov.payments?.publishable_key_present ? 'present' : 'missing'}. Secrets are only set in server environment variables, never here.
          </div>
        </Notice>
      )}
      {group === 'email' && (
        <Notice tone={prov.email?.resend_key_present ? 'success' : 'neutral'} icon="info">
          <div>
            Resend API key: {prov.email?.resend_key_present ? 'present' : 'missing (RESEND_API_KEY)'}. In console mode emails are written to the email log only — customers do not receive them.
          </div>
        </Notice>
      )}
      {group === 'ai' && (
        <Notice tone={prov.ai?.api_key_present ? 'success' : 'warn'} icon="info">
          <div>
            AI_API_KEY: {prov.ai?.api_key_present ? 'present' : 'missing'} · Provider available: {prov.ai?.available ? 'yes' : 'no'}
            {prov.ai?.missing?.length ? ` · Missing: ${prov.ai.missing.join(', ')}` : ''}. AI stays off until both the key is present and “Enable AI assistants” is on.
          </div>
        </Notice>
      )}
      {group === 'maintenance' && form.enabled === true && (
        <Notice tone="warn" icon="alert">
          <div>Maintenance mode is ON. New visitors see only the maintenance message. Turn it off here when you are ready to reopen.</div>
        </Notice>
      )}

      <div className="form-grid">
        {entries.map(([k, original]) => {
          const key = `${group}.${k}`;
          const m = FIELD_META[key] || {};
          const label = m.label || k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
          const id = `setting-${group}-${k}`;
          const value = form[k];
          const set = (v) => setForm((f) => ({ ...f, [k]: v }));

          if (typeof original === 'boolean') {
            return (
              <label className="checkbox span-2" key={k} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '11px 14px' }}>
                <input id={id} type="checkbox" checked={!!value} onChange={(e) => set(e.target.checked)} />
                <span>
                  <strong>{label}</strong>
                  {m.hint && <span className="small muted" style={{ display: 'block' }}>{m.hint}</span>}
                </span>
              </label>
            );
          }
          if (m.type === 'color') {
            return (
              <Field key={k} label={label} hint={m.hint} htmlFor={id}>
                <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                  <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(value || '') ? value : '#000000'} onChange={(e) => set(e.target.value)} style={{ width: 46, height: 42, border: '1px solid var(--line)', borderRadius: 9, padding: 3, background: 'var(--card)' }} aria-label={`${label} picker`} />
                  <input id={id} className="input mono" value={value || ''} onChange={(e) => set(e.target.value)} />
                </div>
              </Field>
            );
          }
          if (m.type === 'select') {
            return (
              <Field key={k} label={label} hint={m.hint} htmlFor={id}>
                <select id={id} className="select" value={value ?? ''} onChange={(e) => set(e.target.value)}>
                  {m.options.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </Field>
            );
          }
          if (m.type === 'textarea' || m.type === 'json' || (typeof original === 'string' && /description|message/.test(k))) {
            return (
              <Field key={k} label={label} hint={m.hint} htmlFor={id} className={m.type === 'json' || /message|description/.test(k) ? 'span-2' : ''}>
                <textarea id={id} className={`textarea ${m.type === 'json' ? 'mono' : ''}`} rows={m.rows || (m.type === 'json' ? 4 : 3)} value={value ?? ''} onChange={(e) => set(e.target.value)} />
              </Field>
            );
          }
          return (
            <Field key={k} label={label} hint={m.hint} htmlFor={id}>
              <input id={id} className="input" type={typeof original === 'number' ? 'number' : 'text'} step={typeof original === 'number' ? 'any' : undefined} value={value ?? ''} onChange={(e) => set(e.target.value)} />
            </Field>
          );
        })}
      </div>

      <div className="form-actions">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Saving…' : 'Save settings'}
        </button>
      </div>
    </form>
  );
}

/* ----------------------------- currencies ----------------------------- */

const EMPTY_CURRENCY = { code: '', name: '', symbol: '', rate: '1', is_active: true, position: '0' };

function CurrenciesPanel({ currencies, baseCurrency, onChanged }) {
  const { toast } = useStore();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_CURRENCY);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

  function openNew() {
    setEditing(null);
    setForm(EMPTY_CURRENCY);
    setFormError(null);
    setOpen(true);
  }
  function openEdit(c) {
    setEditing(c);
    setForm({ code: c.code, name: c.name, symbol: c.symbol, rate: String(c.rate), is_active: !!c.is_active, position: String(c.position) });
    setFormError(null);
    setOpen(true);
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const payload = { code: form.code.toUpperCase(), name: form.name, symbol: form.symbol, rate: Number(form.rate), is_active: form.is_active, position: Number(form.position) || 0 };
      if (editing) await api.put(`/api/admin/currencies/${editing.code}`, payload);
      else await api.post('/api/admin/currencies', payload);
      toast('Currency saved.', 'success');
      setOpen(false);
      onChanged();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }
  async function remove(c) {
    try {
      await api.del(`/api/admin/currencies/${c.code}`);
      toast('Currency deleted.', 'info');
      onChanged();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }
  const items = currencies.data?.items || [];

  return (
    <>
      <Notice tone="neutral" icon="info">
        <div>Display currencies let shoppers switch the price display on the storefront. Rates are set by you (1 base unit = rate × currency). Orders are always stored and charged in {baseCurrency}. Update rates when exchange rates move.</div>
      </Notice>
      <div className="toolbar" style={{ marginTop: 14 }}>
        <span className="small muted">{items.length} currency(ies)</span>
        <button type="button" className="btn btn-sm" onClick={openNew}>
          <Icon name="plus" size={15} /> Add currency
        </button>
      </div>
      <div className="card table-card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Symbol</th>
                <th className="num">Rate (per 1 {baseCurrency})</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.code}>
                  <td className="mono" style={{ fontWeight: 700 }}>
                    {c.code} {c.code === baseCurrency && <span className="badge badge-accent">Base</span>}
                  </td>
                  <td>{c.name}</td>
                  <td>{c.symbol}</td>
                  <td className="num">{c.rate}</td>
                  <td>
                    <StatusBadge status={c.is_active ? 'active' : 'inactive'} />
                  </td>
                  <td className="actions">
                    <button type="button" className="btn btn-sm btn-outline" onClick={() => openEdit(c)}>
                      Edit
                    </button>{' '}
                    {c.code !== baseCurrency && (
                      <DangerButton confirmText={`Delete currency ${c.code}?`} onConfirm={() => remove(c)}>
                        Delete
                      </DangerButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <Modal
        open={open}
        title={editing ? `Edit ${editing.code}` : 'Add currency'}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="currency-form" className="btn" disabled={busy}>
              {busy ? 'Saving…' : 'Save currency'}
            </button>
          </>
        }
      >
        <form id="currency-form" onSubmit={save} className="stack-sm" noValidate>
          {formError && <ErrorNote error={formError} />}
          <div className="form-grid">
            <Field label="Code (3 letters)">
              <input className="input mono" maxLength={3} value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} disabled={!!editing} required />
            </Field>
            <Field label="Name">
              <input className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
            </Field>
            <Field label="Symbol">
              <input className="input" maxLength={6} value={form.symbol} onChange={(e) => setForm((f) => ({ ...f, symbol: e.target.value }))} required />
            </Field>
            <Field label={`Rate (1 ${baseCurrency} = ?)`}>
              <input className="input" type="number" step="0.0001" min="0.0001" value={form.rate} onChange={(e) => setForm((f) => ({ ...f, rate: e.target.value }))} required />
            </Field>
            <Field label="Position">
              <input className="input" type="number" min="0" value={form.position} onChange={(e) => setForm((f) => ({ ...f, position: e.target.value }))} />
            </Field>
            <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 10 }}>
              <label className="checkbox">
                <input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} />
                <span>Active (shown in the currency picker)</span>
              </label>
            </div>
          </div>
        </form>
      </Modal>
    </>
  );
}

/* ----------------------------- shipping zones ----------------------------- */

const EMPTY_ZONE = { name: '', countries: '', is_active: true, position: '0' };
const EMPTY_METHOD = { zone_id: '', name: '', code: '', description: '', rate: '', free_over: '', min_days: '2', max_days: '5', is_active: true };

function ZonesPanel({ zones, onChanged }) {
  const { formatBase, toast } = useStore();
  const items = zones.data?.items || [];
  const [zoneOpen, setZoneOpen] = useState(false);
  const [editingZone, setEditingZone] = useState(null);
  const [zoneForm, setZoneForm] = useState(EMPTY_ZONE);
  const [methodOpen, setMethodOpen] = useState(false);
  const [editingMethod, setEditingMethod] = useState(null);
  const [methodForm, setMethodForm] = useState(EMPTY_METHOD);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

  function openZone(z) {
    setEditingZone(z || null);
    setZoneForm(z ? { name: z.name, countries: (z.countries || []).join(', '), is_active: !!z.is_active, position: String(z.position ?? 0) } : EMPTY_ZONE);
    setFormError(null);
    setZoneOpen(true);
  }
  function openMethod(zoneId, m) {
    setEditingMethod(m || null);
    setMethodForm(
      m
        ? { zone_id: String(m.zone_id), name: m.name, code: m.code, description: m.description || '', rate: centsToDollars(m.rate_cents), free_over: m.free_over_cents ? centsToDollars(m.free_over_cents) : '', min_days: String(m.min_days), max_days: String(m.max_days), is_active: !!m.is_active }
        : { ...EMPTY_METHOD, zone_id: String(zoneId) },
    );
    setFormError(null);
    setMethodOpen(true);
  }
  async function saveZone(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const countries = zoneForm.countries
        .split(/[,\s]+/)
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);
      const payload = { name: zoneForm.name.trim(), countries, is_active: zoneForm.is_active, position: Number(zoneForm.position) || 0 };
      if (editingZone) await api.put(`/api/admin/shipping/zones/${editingZone.id}`, payload);
      else await api.post('/api/admin/shipping/zones', payload);
      toast('Shipping zone saved.', 'success');
      setZoneOpen(false);
      onChanged();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }
  async function removeZone(z) {
    try {
      await api.del(`/api/admin/shipping/zones/${z.id}`);
      toast('Zone and its methods deleted.', 'info');
      onChanged();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }
  async function saveMethod(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const payload = {
        zone_id: Number(methodForm.zone_id),
        name: methodForm.name.trim(),
        code: methodForm.code.trim(),
        description: methodForm.description.trim(),
        rate_cents: dollarsToCents(methodForm.rate),
        free_over_cents: methodForm.free_over === '' ? null : dollarsToCents(methodForm.free_over),
        min_days: Number(methodForm.min_days || 0),
        max_days: Number(methodForm.max_days || 0),
        is_active: methodForm.is_active,
      };
      if (editingMethod) await api.put(`/api/admin/shipping/methods/${editingMethod.id}`, payload);
      else await api.post('/api/admin/shipping/methods', payload);
      toast('Shipping method saved.', 'success');
      setMethodOpen(false);
      onChanged();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }
  async function removeMethod(m) {
    try {
      await api.del(`/api/admin/shipping/methods/${m.id}`);
      toast('Shipping method deleted.', 'info');
      onChanged();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }

  return (
    <>
      <Notice tone="neutral" icon="info">
        <div>Zones match the customer’s shipping country. Use 2-letter ISO codes (US, GB, DE, FR…) or * for “rest of the world”. If no active zone matches, checkout shows “we do not ship to this destination yet”.</div>
      </Notice>
      <div className="toolbar" style={{ marginTop: 14 }}>
        <span className="small muted">{items.length} zone(s)</span>
        <button type="button" className="btn btn-sm" onClick={() => openZone(null)}>
          <Icon name="plus" size={15} /> Add zone
        </button>
      </div>
      {zones.error ? (
        <ErrorNote error={zones.error} onRetry={zones.reload} />
      ) : zones.loading && !zones.data ? (
        <Loader />
      ) : (
        <div className="stack">
          {items.map((z) => (
            <div className="card" key={z.id}>
              <div className="card-head">
                <div>
                  <div className="row">
                    <h2>{z.name}</h2>
                    <StatusBadge status={z.is_active ? 'active' : 'inactive'} />
                    <span className="badge badge-neutral">Position {z.position}</span>
                  </div>
                  <div className="card-sub">Countries: {(z.countries || []).join(', ')}</div>
                </div>
                <div className="row">
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => openMethod(z.id, null)}>
                    <Icon name="plus" size={14} /> Add method
                  </button>
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => openZone(z)}>
                    Edit zone
                  </button>
                  <DangerButton confirmText={`Delete zone "${z.name}" and its shipping methods?`} onConfirm={() => removeZone(z)}>
                    Delete
                  </DangerButton>
                </div>
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Method</th>
                      <th>Code</th>
                      <th className="num">Rate</th>
                      <th className="num">Free over</th>
                      <th>Delivery estimate</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {(z.methods || []).length === 0 ? (
                      <tr>
                        <td colSpan={7} className="table-empty">
                          No shipping methods in this zone yet. Customers in these countries cannot check out until you add one.
                        </td>
                      </tr>
                    ) : (
                      z.methods.map((m) => (
                        <tr key={m.id}>
                          <td>
                            <span className="cell-title">{m.name}</span>
                            <span className="cell-sub">{m.description || ''}</span>
                          </td>
                          <td className="mono small">{m.code}</td>
                          <td className="num">{m.rate_cents === 0 ? 'Free' : formatBase(m.rate_cents)}</td>
                          <td className="num">{m.free_over_cents ? formatBase(m.free_over_cents) : '—'}</td>
                          <td>
                            {m.min_days === m.max_days ? `${m.min_days} days` : `${m.min_days}–${m.max_days} days`}
                          </td>
                          <td>
                            <StatusBadge status={m.is_active ? 'active' : 'inactive'} />
                          </td>
                          <td className="actions">
                            <button type="button" className="btn btn-sm btn-outline" onClick={() => openMethod(z.id, m)}>
                              Edit
                            </button>{' '}
                            <DangerButton confirmText={`Delete shipping method "${m.name}"?`} onConfirm={() => removeMethod(m)}>
                              Delete
                            </DangerButton>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={zoneOpen}
        title={editingZone ? 'Edit shipping zone' : 'Add shipping zone'}
        onClose={() => setZoneOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setZoneOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="zone-form" className="btn" disabled={busy}>
              {busy ? 'Saving…' : 'Save zone'}
            </button>
          </>
        }
      >
        <form id="zone-form" onSubmit={saveZone} className="stack-sm" noValidate>
          {formError && <ErrorNote error={formError} />}
          <Field label="Zone name">
            <input className="input" value={zoneForm.name} onChange={(e) => setZoneForm((f) => ({ ...f, name: e.target.value }))} placeholder="European Union" required />
          </Field>
          <Field label="Countries" hint="Comma or space separated 2-letter codes, e.g. DE, FR, ES. Use * for rest of the world.">
            <input className="input" value={zoneForm.countries} onChange={(e) => setZoneForm((f) => ({ ...f, countries: e.target.value }))} placeholder="DE, FR, ES, IT" required />
          </Field>
          <div className="form-grid">
            <Field label="Position">
              <input className="input" type="number" min="0" value={zoneForm.position} onChange={(e) => setZoneForm((f) => ({ ...f, position: e.target.value }))} />
            </Field>
            <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 10 }}>
              <label className="checkbox">
                <input type="checkbox" checked={zoneForm.is_active} onChange={(e) => setZoneForm((f) => ({ ...f, is_active: e.target.checked }))} />
                <span>Active</span>
              </label>
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        open={methodOpen}
        title={editingMethod ? 'Edit shipping method' : 'Add shipping method'}
        onClose={() => setMethodOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setMethodOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="method-form" className="btn" disabled={busy}>
              {busy ? 'Saving…' : 'Save method'}
            </button>
          </>
        }
      >
        <form id="method-form" onSubmit={saveMethod} className="stack-sm" noValidate>
          {formError && <ErrorNote error={formError} />}
          <div className="form-grid">
            <Field label="Zone">
              <select className="select" value={methodForm.zone_id} onChange={(e) => setMethodForm((f) => ({ ...f, zone_id: e.target.value }))}>
                {items.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Method name">
              <input className="input" value={methodForm.name} onChange={(e) => setMethodForm((f) => ({ ...f, name: e.target.value }))} placeholder="Standard tracked" required />
            </Field>
            <Field label="Code" hint="Lowercase letters, numbers, dashes.">
              <input className="input mono" value={methodForm.code} onChange={(e) => setMethodForm((f) => ({ ...f, code: e.target.value }))} placeholder="standard" required />
            </Field>
            <Field label="Description">
              <input className="input" value={methodForm.description} onChange={(e) => setMethodForm((f) => ({ ...f, description: e.target.value }))} />
            </Field>
            <Field label="Rate (USD)">
              <input className="input" type="number" min="0" step="0.01" value={methodForm.rate} onChange={(e) => setMethodForm((f) => ({ ...f, rate: e.target.value }))} required />
            </Field>
            <Field label="Free over (USD)" hint="Optional. Leave empty for no free-over rule.">
              <input className="input" type="number" min="0" step="0.01" value={methodForm.free_over} onChange={(e) => setMethodForm((f) => ({ ...f, free_over: e.target.value }))} />
            </Field>
            <Field label="Min days">
              <input className="input" type="number" min="0" value={methodForm.min_days} onChange={(e) => setMethodForm((f) => ({ ...f, min_days: e.target.value }))} />
            </Field>
            <Field label="Max days">
              <input className="input" type="number" min="0" value={methodForm.max_days} onChange={(e) => setMethodForm((f) => ({ ...f, max_days: e.target.value }))} />
            </Field>
            <label className="checkbox span-2">
              <input type="checkbox" checked={methodForm.is_active} onChange={(e) => setMethodForm((f) => ({ ...f, is_active: e.target.checked }))} />
              <span>Active (offered at checkout)</span>
            </label>
          </div>
        </form>
      </Modal>
    </>
  );
}

/* ----------------------------- tax rates ----------------------------- */

const EMPTY_TAX = { name: '', country: '', region: '', rate_percent: '', is_active: true };

function TaxRatesPanel({ tax, onChanged }) {
  const { toast } = useStore();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_TAX);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

  function openNew() {
    setEditing(null);
    setForm(EMPTY_TAX);
    setFormError(null);
    setOpen(true);
  }
  function openEdit(t) {
    setEditing(t);
    setForm({ name: t.name || '', country: t.country || '', region: t.region || '', rate_percent: String(t.rate_percent ?? ''), is_active: !!t.is_active });
    setFormError(null);
    setOpen(true);
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const payload = { name: form.name.trim(), country: form.country.trim().toUpperCase(), region: form.region.trim(), rate_percent: Number(form.rate_percent), is_active: form.is_active };
      if (editing) await api.put(`/api/admin/tax/rates/${editing.id}`, payload);
      else await api.post('/api/admin/tax/rates', payload);
      toast('Tax rate saved.', 'success');
      setOpen(false);
      onChanged();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }
  async function remove(t) {
    try {
      await api.del(`/api/admin/tax/rates/${t.id}`);
      toast('Tax rate deleted.', 'info');
      onChanged();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }
  const items = tax.data?.items || [];

  return (
    <>
      <Notice tone="neutral" icon="info">
        <div>Tax is calculated on the discounted subtotal (plus shipping when your rules require it in future). A country + region rule wins over a country-only rule; * is the fallback. Rates are percentages, for example 20 for 20% VAT.</div>
      </Notice>
      <div className="toolbar" style={{ marginTop: 14 }}>
        <span className="small muted">{items.length} rate(s)</span>
        <button type="button" className="btn btn-sm" onClick={openNew}>
          <Icon name="plus" size={15} /> Add tax rate
        </button>
      </div>
      {tax.error ? (
        <ErrorNote error={tax.error} onRetry={tax.reload} />
      ) : tax.loading && !tax.data ? (
        <Loader />
      ) : (
        <div className="card table-card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Country</th>
                  <th>Region</th>
                  <th className="num">Rate</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="table-empty">
                      No tax rates configured. The default rate in Tax rules applies.
                    </td>
                  </tr>
                ) : (
                  items.map((t) => (
                    <tr key={t.id}>
                      <td>{t.name}</td>
                      <td className="mono">{t.country}</td>
                      <td>{t.region || '—'}</td>
                      <td className="num">{t.rate_percent}%</td>
                      <td>
                        <StatusBadge status={t.is_active ? 'active' : 'inactive'} />
                      </td>
                      <td className="actions">
                        <button type="button" className="btn btn-sm btn-outline" onClick={() => openEdit(t)}>
                          Edit
                        </button>{' '}
                        <DangerButton confirmText={`Delete tax rate "${t.name}"?`} onConfirm={() => remove(t)}>
                          Delete
                        </DangerButton>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={open}
        title={editing ? 'Edit tax rate' : 'Add tax rate'}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="tax-form" className="btn" disabled={busy}>
              {busy ? 'Saving…' : 'Save tax rate'}
            </button>
          </>
        }
      >
        <form id="tax-form" onSubmit={save} className="stack-sm" noValidate>
          {formError && <ErrorNote error={formError} />}
          <div className="form-grid">
            <Field label="Name">
              <input className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="UK VAT" required />
            </Field>
            <Field label="Country" hint="2-letter code or * for all other countries.">
              <input className="input mono" maxLength={2} value={form.country} onChange={(e) => setForm((f) => ({ ...f, country: e.target.value.toUpperCase() }))} placeholder="GB" required />
            </Field>
            <Field label="Region (optional)" hint="State or region code, e.g. CA for California.">
              <input className="input" value={form.region} onChange={(e) => setForm((f) => ({ ...f, region: e.target.value }))} />
            </Field>
            <Field label="Rate (%)">
              <input className="input" type="number" min="0" max="100" step="0.01" value={form.rate_percent} onChange={(e) => setForm((f) => ({ ...f, rate_percent: e.target.value }))} required />
            </Field>
            <label className="checkbox span-2">
              <input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} />
              <span>Active</span>
            </label>
          </div>
        </form>
      </Modal>
    </>
  );
}

/* ----------------------------- settings page ----------------------------- */

export default function Settings() {
  useDocumentTitle('Settings');
  const settings = useApi('/api/admin/settings');
  const currencies = useApi('/api/admin/currencies');
  const zones = useApi('/api/admin/shipping/zones');
  const tax = useApi('/api/admin/tax/rates');
  const [tab, setTab] = useState('store');

  if (settings.loading && !settings.data) return <Loader label="Loading settings…" />;
  if (settings.error) return <ErrorNote error={settings.error} onRetry={settings.reload} />;
  const groups = settings.data.groups || {};
  const meta = settings.data.meta || {};
  const baseCurrency = groups.store?.base_currency || 'USD';

  const tabs = [
    ...GROUPS.map(([value, label]) => ({ value, label })),
    { value: 'currencies', label: 'Currencies' },
    { value: 'zones', label: 'Shipping zones' },
    { value: 'taxrates', label: 'Tax rates' },
  ];

  return (
    <>
      <PageHead
        title="Settings"
        subtitle="Store identity, appearance, payments, email, AI, tax, shipping and security. Secrets (API keys, passwords) live only in server environment variables and are never shown here."
        actions={
          <a href="/" target="_blank" rel="noreferrer" className="btn btn-sm btn-outline">
            <Icon name="eye" size={15} /> Preview storefront
          </a>
        }
      />
      <Tabs tabs={tabs} active={tab} onChange={setTab} />
      {GROUPS.some(([g]) => g === tab) && (
        <GroupForm
          key={tab}
          group={tab}
          values={groups[tab]}
          meta={meta}
          onSaved={(values) => settings.setData((d) => ({ ...d, groups: { ...d.groups, [tab]: values } }))}
        />
      )}
      {tab === 'currencies' && (
        <CurrenciesPanel
          currencies={currencies}
          baseCurrency={baseCurrency}
          onChanged={() => {
            currencies.reload();
            settings.reload();
          }}
        />
      )}
      {tab === 'zones' && <ZonesPanel zones={zones} onChanged={zones.reload} />}
      {tab === 'taxrates' && <TaxRatesPanel tax={tax} onChanged={tax.reload} />}
    </>
  );
}

