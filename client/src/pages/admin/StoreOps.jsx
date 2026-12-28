import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../lib/api.js';
import { useApi, useDocumentTitle, useStore } from '../../lib/store.jsx';
import { DangerButton, Empty, ErrorNote, Field, Loader, Modal, Notice, PageHead, StatusBadge, Tabs } from '../../components/UI.jsx';
import { Icon } from '../../components/Icons.jsx';
import { centsToDollars, dollarsToCents, formatDate, formatDateTime, humanize } from '../../lib/format.js';

function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fromLocalInput(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
const permKey = (p) => (typeof p === 'string' ? p : p.key || p.permission || '');
const permLabel = (p) => (typeof p === 'string' ? p : p.label || p.key || '');

/* ================================ promotions ================================ */

const EMPTY_PROMO = { code: '', name: '', type: 'percent', value: '', min_subtotal: '', max_discount: '', starts_at: '', ends_at: '', usage_limit: '', per_customer_limit: '0', status: 'active' };

export function Promotions() {
  useDocumentTitle('Promotions');
  const { formatBase, toast } = useStore();
  const { data, loading, error, reload } = useApi('/api/admin/promotions');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_PROMO);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

  function openNew() {
    setEditing(null);
    setForm(EMPTY_PROMO);
    setFormError(null);
    setOpen(true);
  }
  function openEdit(p) {
    setEditing(p);
    setForm({
      code: p.code || '',
      name: p.name || '',
      type: p.type || 'percent',
      value: p.type === 'fixed' ? centsToDollars(p.value) : p.type === 'free_shipping' ? '' : String(p.value ?? ''),
      min_subtotal: p.min_subtotal_cents ? centsToDollars(p.min_subtotal_cents) : '',
      max_discount: p.max_discount_cents ? centsToDollars(p.max_discount_cents) : '',
      starts_at: toLocalInput(p.starts_at),
      ends_at: toLocalInput(p.ends_at),
      usage_limit: p.usage_limit ?? '',
      per_customer_limit: String(p.per_customer_limit ?? 0),
      status: p.status || 'active',
    });
    setFormError(null);
    setOpen(true);
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const value = form.type === 'free_shipping' ? 0 : form.type === 'fixed' ? dollarsToCents(form.value) : Number(form.value);
      const payload = {
        code: form.code.trim().toUpperCase(),
        name: form.name.trim(),
        type: form.type,
        value,
        min_subtotal_cents: form.min_subtotal ? dollarsToCents(form.min_subtotal) : 0,
        max_discount_cents: form.max_discount ? dollarsToCents(form.max_discount) : null,
        starts_at: fromLocalInput(form.starts_at),
        ends_at: fromLocalInput(form.ends_at),
        usage_limit: form.usage_limit === '' ? null : Number(form.usage_limit),
        per_customer_limit: Number(form.per_customer_limit || 0),
        status: form.status,
      };
      if (editing) await api.put(`/api/admin/promotions/${editing.id}`, payload);
      else await api.post('/api/admin/promotions', payload);
      toast(editing ? 'Promotion saved.' : 'Promotion created.', 'success');
      setOpen(false);
      reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }
  async function remove(p) {
    try {
      await api.del(`/api/admin/promotions/${p.id}`);
      toast('Promotion deleted.', 'info');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }
  const valueLabel = (p) => (p.type === 'percent' ? `${p.value}% off` : p.type === 'fixed' ? `${formatBase(p.value)} off` : 'Free shipping');

  if (loading && !data) return <Loader label="Loading promotions…" />;
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  const items = data?.items || [];

  return (
    <>
      <PageHead
        title="Promotions"
        subtitle="Discount codes customers can enter in the bag or at checkout. Percent codes use 1–100; fixed codes use dollars."
        actions={
          <button type="button" className="btn btn-sm" onClick={openNew}>
            <Icon name="plus" size={15} /> New promotion
          </button>
        }
      />
      <div className="card table-card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Discount</th>
                <th>Rules</th>
                <th className="num">Used</th>
                <th>Window</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="table-empty">
                    No promotion codes yet. Create one to run your first offer.
                  </td>
                </tr>
              ) : (
                items.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <span className="cell-title mono">{p.code}</span>
                      <span className="cell-sub">{p.name || '—'}</span>
                    </td>
                    <td>{valueLabel(p)}</td>
                    <td className="small">
                      {p.min_subtotal_cents > 0 ? `Min spend ${formatBase(p.min_subtotal_cents)}` : 'No minimum'}
                      {p.max_discount_cents ? ` · Max ${formatBase(p.max_discount_cents)}` : ''}
                      {p.per_customer_limit > 0 ? ` · ${p.per_customer_limit}/customer` : ''}
                    </td>
                    <td className="num">
                      {p.used_count}
                      {p.usage_limit ? ` / ${p.usage_limit}` : ''}
                    </td>
                    <td className="small muted">
                      {p.starts_at || p.ends_at ? (
                        <>
                          {p.starts_at ? formatDate(p.starts_at) : 'Now'} → {p.ends_at ? formatDate(p.ends_at) : 'Open'}
                        </>
                      ) : (
                        'Always on'
                      )}
                    </td>
                    <td>
                      <StatusBadge status={p.status} />
                    </td>
                    <td className="actions">
                      <button type="button" className="btn btn-sm btn-outline" onClick={() => openEdit(p)}>
                        Edit
                      </button>{' '}
                      <DangerButton confirmText={`Delete promotion ${p.code}? Existing orders keep their discount.`} onConfirm={() => remove(p)}>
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

      <Modal
        open={open}
        title={editing ? `Edit ${editing.code}` : 'New promotion'}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="promo-form" className="btn" disabled={busy}>
              {busy ? 'Saving…' : 'Save promotion'}
            </button>
          </>
        }
      >
        <form id="promo-form" onSubmit={save} className="stack-sm" noValidate>
          {formError && <ErrorNote error={formError} />}
          <div className="form-grid">
            <Field label="Code" hint="Letters, numbers, dashes and underscores.">
              <input className="input mono" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} required minLength={3} />
            </Field>
            <Field label="Name" hint="Internal label shown to customers in the bag.">
              <input className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
            </Field>
            <Field label="Type">
              <select className="select" value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))}>
                <option value="percent">Percent off</option>
                <option value="fixed">Fixed amount off (USD)</option>
                <option value="free_shipping">Free shipping</option>
              </select>
            </Field>
            {form.type !== 'free_shipping' && (
              <Field label={form.type === 'percent' ? 'Percent off (1–100)' : 'Amount off (USD)'}>
                <input className="input" type="number" min={form.type === 'percent' ? 1 : 0.01} max={form.type === 'percent' ? 100 : undefined} step={form.type === 'percent' ? 1 : 0.01} value={form.value} onChange={(e) => setForm((f) => ({ ...f, value: e.target.value }))} required />
              </Field>
            )}
            <Field label="Minimum subtotal (USD)" hint="Optional. 0 means no minimum.">
              <input className="input" type="number" min="0" step="0.01" value={form.min_subtotal} onChange={(e) => setForm((f) => ({ ...f, min_subtotal: e.target.value }))} />
            </Field>
            <Field label="Maximum discount (USD)" hint="Optional cap for percent codes.">
              <input className="input" type="number" min="0" step="0.01" value={form.max_discount} onChange={(e) => setForm((f) => ({ ...f, max_discount: e.target.value }))} />
            </Field>
            <Field label="Starts at" hint="Optional.">
              <input className="input" type="datetime-local" value={form.starts_at} onChange={(e) => setForm((f) => ({ ...f, starts_at: e.target.value }))} />
            </Field>
            <Field label="Ends at" hint="Optional.">
              <input className="input" type="datetime-local" value={form.ends_at} onChange={(e) => setForm((f) => ({ ...f, ends_at: e.target.value }))} />
            </Field>
            <Field label="Total usage limit" hint="Optional.">
              <input className="input" type="number" min="1" value={form.usage_limit} onChange={(e) => setForm((f) => ({ ...f, usage_limit: e.target.value }))} />
            </Field>
            <Field label="Limit per customer" hint="0 = unlimited.">
              <input className="input" type="number" min="0" value={form.per_customer_limit} onChange={(e) => setForm((f) => ({ ...f, per_customer_limit: e.target.value }))} />
            </Field>
            <Field label="Status">
              <select className="select" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </Field>
          </div>
        </form>
      </Modal>
    </>
  );
}

/* ================================ suppliers ================================ */

const EMPTY_SUPPLIER = { name: '', adapter: 'manual', status: 'awaiting_config', lead_time_days: '3', ships_from: '', contact_email: '', config: '{}' };

export function Suppliers() {
  useDocumentTitle('Suppliers');
  const { toast } = useStore();
  const { data, loading, error, reload } = useApi('/api/admin/suppliers');
  const logs = useApi('/api/admin/suppliers/logs');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_SUPPLIER);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);
  const [acting, setActing] = useState(null);

  const adapters = data?.adapters || [];
  function openNew() {
    setEditing(null);
    setForm(EMPTY_SUPPLIER);
    setFormError(null);
    setOpen(true);
  }
  function openEdit(s) {
    setEditing(s);
    setForm({
      name: s.name || '',
      adapter: s.adapter || 'manual',
      status: s.status || 'awaiting_config',
      lead_time_days: String(s.lead_time_days ?? 3),
      ships_from: s.ships_from || '',
      contact_email: s.contact_email || '',
      config: JSON.stringify(s.config || {}, null, 2),
    });
    setFormError(null);
    setOpen(true);
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    let config;
    try {
      config = form.config.trim() ? JSON.parse(form.config) : {};
    } catch {
      setFormError({ message: 'Configuration must be valid JSON (for example {"stock": {"SKU": 10}}).' });
      setBusy(false);
      return;
    }
    try {
      const payload = { name: form.name.trim(), adapter: form.adapter, status: form.status, lead_time_days: Number(form.lead_time_days || 0), ships_from: form.ships_from, contact_email: form.contact_email, config };
      if (editing) await api.put(`/api/admin/suppliers/${editing.id}`, payload);
      else await api.post('/api/admin/suppliers', payload);
      toast(editing ? 'Supplier saved.' : 'Supplier created.', 'success');
      setOpen(false);
      reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }
  async function test(s) {
    setActing(`test-${s.id}`);
    try {
      const res = await api.post(`/api/admin/suppliers/${s.id}/test`, {});
      toast(res.message || (res.ok ? 'Connection OK.' : 'Connection failed.'), res.ok ? 'success' : 'danger');
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setActing(null);
    }
  }
  async function sync(s) {
    setActing(`sync-${s.id}`);
    try {
      const res = await api.post(`/api/admin/suppliers/${s.id}/sync`, {});
      toast(res.awaiting_config ? res.message || 'Supplier is awaiting configuration.' : `Inventory synced: ${res.updated} product(s) updated.`, res.awaiting_config ? 'info' : 'success');
      reload();
      logs.reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setActing(null);
    }
  }
  async function remove(s) {
    try {
      await api.del(`/api/admin/suppliers/${s.id}`);
      toast('Supplier deleted. Products linked to it now use manual fulfilment.', 'info');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }

  if (loading && !data) return <Loader label="Loading suppliers…" />;
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  const items = data?.items || [];
  const logsList = logs.data?.items || [];

  return (
    <>
      <PageHead
        title="Suppliers"
        subtitle="Who fulfils your orders. Suppliers can receive orders automatically, or you can fulfil them manually. API keys live in server environment variables, never in the database."
        actions={
          <button type="button" className="btn btn-sm" onClick={openNew}>
            <Icon name="plus" size={15} /> New supplier
          </button>
        }
      />

      <div className="stack">
        {items.length === 0 ? (
          <Empty icon="truck" title="No suppliers yet">
            Add a supplier to send orders for fulfilment, or use manual fulfilment.
          </Empty>
        ) : (
          items.map((s) => {
            const st = s.adapter_status || {};
            return (
              <div className="card card-pad" key={s.id}>
                <div className="between" style={{ alignItems: 'flex-start' }}>
                  <div>
                    <div className="row" style={{ gap: 8 }}>
                      <h2 style={{ fontSize: '1.05rem' }}>{s.name}</h2>
                      <StatusBadge status={s.status} />
                      <span className="badge badge-neutral">{s.adapter}</span>
                      {st.configured === false && <span className="badge badge-warn">Awaiting configuration</span>}
                      {st.configured === true && <span className="badge badge-success">Ready</span>}
                    </div>
                    <div className="small muted" style={{ marginTop: 6 }}>
                      {s.product_count} product(s) · lead time {s.lead_time_days} day(s) · ships from {s.ships_from || '—'}
                      {s.contact_email ? ` · ${s.contact_email}` : ''}
                    </div>
                    {(st.missing_env?.length > 0 || st.note) && <div className="small muted" style={{ marginTop: 4 }}>{st.note || `Missing: ${st.missing_env.join(', ')}`}</div>}
                    {s.last_sync && (
                      <div className="small muted" style={{ marginTop: 4 }}>
                        Last sync {formatDateTime(s.last_sync.created_at || s.last_sync.synced_at)} · {s.last_sync.status || ''} {s.last_sync.message || s.last_sync.note || ''}
                      </div>
                    )}
                  </div>
                  <div className="row">
                    <button type="button" className="btn btn-sm btn-outline" onClick={() => test(s)} disabled={acting === `test-${s.id}`}>
                      {acting === `test-${s.id}` ? 'Testing…' : 'Test connection'}
                    </button>
                    <button type="button" className="btn btn-sm btn-outline" onClick={() => sync(s)} disabled={acting === `sync-${s.id}`}>
                      {acting === `sync-${s.id}` ? 'Syncing…' : 'Sync inventory'}
                    </button>
                    <button type="button" className="btn btn-sm btn-outline" onClick={() => openEdit(s)}>
                      Edit
                    </button>
                    <DangerButton confirmText={`Delete supplier "${s.name}"?`} onConfirm={() => remove(s)}>
                      Delete
                    </DangerButton>
                  </div>
                </div>
              </div>
            );
          })
        )}

        <div className="card card-pad stack-sm">
          <h2 className="card-title">How fulfilment adapters work</h2>
          <ul className="small muted" style={{ listStyle: 'disc', paddingLeft: 20, lineHeight: 1.7 }}>
            {adapters.map((a) => (
              <li key={a.id}>
                <strong>{a.label || a.name || a.id}</strong> — {a.note || a.description || ''} {a.configured === false && a.missing_env?.length ? `(needs ${a.missing_env.join(', ')})` : ''}
              </li>
            ))}
          </ul>
        </div>

        <div className="card table-card">
          <div className="card-head">
            <h2>Inventory sync history</h2>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Supplier</th>
                  <th>Status</th>
                  <th>Message</th>
                </tr>
              </thead>
              <tbody>
                {logsList.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="table-empty">
                      No sync events recorded yet.
                    </td>
                  </tr>
                ) : (
                  logsList.map((l) => (
                    <tr key={l.id}>
                      <td className="nowrap small">{formatDateTime(l.created_at || l.synced_at)}</td>
                      <td>{l.supplier_name || '—'}</td>
                      <td>
                        <StatusBadge status={l.status || 'ok'} />
                      </td>
                      <td className="small muted">
                        {l.message || l.note || (l.updated !== undefined ? `${l.updated} updated of ${l.checked ?? '?'} checked` : '—')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <Modal
        open={open}
        title={editing ? 'Edit supplier' : 'New supplier'}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="supplier-form" className="btn" disabled={busy}>
              {busy ? 'Saving…' : 'Save supplier'}
            </button>
          </>
        }
      >
        <form id="supplier-form" onSubmit={save} className="stack-sm" noValidate>
          {formError && <ErrorNote error={formError} />}
          <div className="form-grid">
            <Field label="Name">
              <input className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
            </Field>
            <Field label="Adapter">
              <select className="select" value={form.adapter} onChange={(e) => setForm((f) => ({ ...f, adapter: e.target.value }))}>
                {(adapters.length ? adapters : [{ id: 'mock' }, { id: 'manual' }, { id: 'printful' }]).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label || a.name || a.id}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Status">
              <select className="select" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="awaiting_config">Awaiting configuration</option>
              </select>
            </Field>
            <Field label="Lead time (days)">
              <input className="input" type="number" min="0" value={form.lead_time_days} onChange={(e) => setForm((f) => ({ ...f, lead_time_days: e.target.value }))} />
            </Field>
            <Field label="Ships from">
              <input className="input" value={form.ships_from} onChange={(e) => setForm((f) => ({ ...f, ships_from: e.target.value }))} placeholder="Portland, USA" />
            </Field>
            <Field label="Contact email">
              <input className="input" type="email" value={form.contact_email} onChange={(e) => setForm((f) => ({ ...f, contact_email: e.target.value }))} />
            </Field>
            <Field label="Configuration (JSON)" hint='Simulated adapter example: {"stock": {"NH-CAR-WKND": 20}}. Never put secrets here.' className="span-2">
              <textarea className="textarea mono" rows={5} value={form.config} onChange={(e) => setForm((f) => ({ ...f, config: e.target.value }))} />
            </Field>
          </div>
        </form>
      </Modal>
    </>
  );
}

/* ================================ content ================================ */

const EMPTY_PAGE = { title: '', slug: '', excerpt: '', body: '', status: 'draft', template: 'page', show_in_footer: false, seo_title: '', seo_description: '' };
const EMPTY_SECTION = { type: 'editorial', title: '', subtitle: '', body: '', cta_label: '', cta_url: '', image_url: '', config: '{}', is_active: true };

export function Content() {
  useDocumentTitle('Content');
  const [tab, setTab] = useState('pages');
  return (
    <>
      <PageHead title="Content" subtitle="Pages, navigation menus and the homepage sections. Changes appear on the storefront as soon as you save them." />
      <Tabs
        tabs={[
          { value: 'pages', label: 'Pages' },
          { value: 'menus', label: 'Menus' },
          { value: 'homepage', label: 'Homepage' },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === 'pages' && <PagesPanel />}
      {tab === 'menus' && <MenusPanel />}
      {tab === 'homepage' && <HomepagePanel />}
    </>
  );
}

function PagesPanel() {
  const { toast } = useStore();
  const { data, loading, error, reload } = useApi('/api/admin/pages');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_PAGE);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

  function openNew() {
    setEditing(null);
    setForm(EMPTY_PAGE);
    setFormError(null);
    setOpen(true);
  }
  function openEdit(p) {
    setEditing(p);
    setForm({
      title: p.title || '',
      slug: p.slug || '',
      excerpt: p.excerpt || '',
      body: p.body || '',
      status: p.status || 'draft',
      template: p.template || 'page',
      show_in_footer: !!p.show_in_footer,
      seo_title: p.seo_title || '',
      seo_description: p.seo_description || '',
    });
    setFormError(null);
    setOpen(true);
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      if (editing) await api.put(`/api/admin/pages/${editing.id}`, form);
      else await api.post('/api/admin/pages', form);
      toast(editing ? 'Page saved.' : 'Page created.', 'success');
      setOpen(false);
      reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }
  async function remove(p) {
    try {
      await api.del(`/api/admin/pages/${p.id}`);
      toast('Page deleted.', 'info');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }

  return (
    <>
      <div className="toolbar">
        <span className="muted small">Markdown-style text: ## for headings, - for lists, [text](/link) for links, **bold**. Placeholders: {'{{store_name}}'}, {'{{support_email}}'}, {'{{legal_name}}'}, {'{{business_address}}'}.</span>
        <button type="button" className="btn btn-sm" onClick={openNew}>
          <Icon name="plus" size={15} /> New page
        </button>
      </div>
      {error ? (
        <ErrorNote error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loader />
      ) : (
        <div className="card table-card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Page</th>
                  <th>Slug</th>
                  <th>Template</th>
                  <th>Status</th>
                  <th>Updated</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(data?.items || []).map((p) => (
                  <tr key={p.id}>
                    <td>
                      <span className="cell-title">{p.title}</span>
                      <span className="cell-sub">{p.excerpt}</span>
                    </td>
                    <td className="mono small">/pages/{p.slug}</td>
                    <td>{p.template}</td>
                    <td>
                      <StatusBadge status={p.status} />
                    </td>
                    <td className="nowrap small muted">{formatDate(p.updated_at)}</td>
                    <td className="actions">
                      <button type="button" className="btn btn-sm btn-outline" onClick={() => openEdit(p)}>
                        Edit
                      </button>{' '}
                      <DangerButton confirmText={`Delete page "${p.title}"?`} onConfirm={() => remove(p)}>
                        Delete
                      </DangerButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={open}
        title={editing ? 'Edit page' : 'New page'}
        wide
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="page-form" className="btn" disabled={busy}>
              {busy ? 'Saving…' : 'Save page'}
            </button>
          </>
        }
      >
        <form id="page-form" onSubmit={save} className="stack-sm" noValidate>
          {formError && <ErrorNote error={formError} />}
          <div className="form-grid">
            <Field label="Title">
              <input className="input" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} required />
            </Field>
            <Field label="Slug" hint="Leave empty to create from the title.">
              <input className="input" value={form.slug} onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))} />
            </Field>
            <Field label="Template">
              <select className="select" value={form.template} onChange={(e) => setForm((f) => ({ ...f, template: e.target.value }))}>
                <option value="page">Page</option>
                <option value="policy">Policy</option>
              </select>
            </Field>
            <Field label="Status">
              <select className="select" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
              </select>
            </Field>
            <Field label="Excerpt" hint="Short summary shown under the title." className="span-2">
              <input className="input" value={form.excerpt} onChange={(e) => setForm((f) => ({ ...f, excerpt: e.target.value }))} />
            </Field>
            <Field label="Body" className="span-2">
              <textarea className="textarea mono" rows={14} value={form.body} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} />
            </Field>
            <Field label="SEO title" hint="Up to 70 characters.">
              <input className="input" maxLength={70} value={form.seo_title} onChange={(e) => setForm((f) => ({ ...f, seo_title: e.target.value }))} />
            </Field>
            <Field label="SEO description" hint="Up to 160 characters.">
              <input className="input" maxLength={160} value={form.seo_description} onChange={(e) => setForm((f) => ({ ...f, seo_description: e.target.value }))} />
            </Field>
            <label className="checkbox span-2">
              <input type="checkbox" checked={form.show_in_footer} onChange={(e) => setForm((f) => ({ ...f, show_in_footer: e.target.checked }))} />
              <span>Show in footer</span>
            </label>
          </div>
        </form>
      </Modal>
    </>
  );
}

const LOCATIONS = [
  ['header', 'Header'],
  ['footer', 'Footer — explore'],
  ['footer_legal', 'Footer — help & legal'],
];

function MenusPanel() {
  const { toast } = useStore();
  const { data, loading, error, reload } = useApi('/api/admin/menu-items');
  const [location, setLocation] = useState('header');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ location: 'header', label: '', url: '', is_active: true });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);
  const items = (data?.items || []).filter((m) => m.location === location);

  async function move(index, dir) {
    const next = [...items];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    try {
      await api.put('/api/admin/menu-items/reorder', { ids: next.map((m) => m.id) });
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }
  async function toggle(m) {
    try {
      await api.put(`/api/admin/menu-items/${m.id}`, { is_active: !m.is_active });
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      if (editing) await api.put(`/api/admin/menu-items/${editing.id}`, form);
      else await api.post('/api/admin/menu-items', { ...form, location });
      toast('Menu saved.', 'success');
      setOpen(false);
      reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }
  async function remove(m) {
    try {
      await api.del(`/api/admin/menu-items/${m.id}`);
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }

  return (
    <>
      <div className="toolbar">
        <div className="toolbar-group">
          {LOCATIONS.map(([v, l]) => (
            <button type="button" key={v} className={`chip ${location === v ? 'is-active' : ''}`} onClick={() => setLocation(v)}>
              {l}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setEditing(null);
            setForm({ location, label: '', url: '/', is_active: true });
            setFormError(null);
            setOpen(true);
          }}
        >
          <Icon name="plus" size={15} /> Add link
        </button>
      </div>
      {error ? (
        <ErrorNote error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loader />
      ) : (
        <div className="card table-card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Label</th>
                  <th>Link</th>
                  <th>Visible</th>
                  <th>Order</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="table-empty">
                      No links in this menu yet.
                    </td>
                  </tr>
                ) : (
                  items.map((m, i) => (
                    <tr key={m.id}>
                      <td>
                        <span className="cell-title">{m.label}</span>
                      </td>
                      <td className="mono small">{m.url}</td>
                      <td>
                        <button type="button" className="text-btn" onClick={() => toggle(m)} style={{ textDecoration: 'none' }}>
                          <StatusBadge status={m.is_active ? 'active' : 'inactive'} />
                        </button>
                      </td>
                      <td>
                        <button type="button" className="btn btn-sm btn-ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                          ↑
                        </button>
                        <button type="button" className="btn btn-sm btn-ghost" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label="Move down">
                          ↓
                        </button>
                      </td>
                      <td className="actions">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          onClick={() => {
                            setEditing(m);
                            setForm({ location: m.location, label: m.label, url: m.url, is_active: !!m.is_active });
                            setFormError(null);
                            setOpen(true);
                          }}
                        >
                          Edit
                        </button>{' '}
                        <DangerButton confirmText={`Remove "${m.label}" from the menu?`} onConfirm={() => remove(m)}>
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
        title={editing ? 'Edit menu link' : 'Add menu link'}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="menu-form" className="btn" disabled={busy}>
              {busy ? 'Saving…' : 'Save link'}
            </button>
          </>
        }
      >
        <form id="menu-form" onSubmit={save} className="stack-sm" noValidate>
          {formError && <ErrorNote error={formError} />}
          <Field label="Label">
            <input className="input" value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} required />
          </Field>
          <Field label="Link" hint="A store path like /shop or /pages/about, or a full https:// link.">
            <input className="input" value={form.url} onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))} required />
          </Field>
          <Field label="Menu location">
            <select className="select" value={form.location} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}>
              {LOCATIONS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <label className="checkbox">
            <input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} />
            <span>Visible in the menu</span>
          </label>
        </form>
      </Modal>
    </>
  );
}

function HomepagePanel() {
  const { toast } = useStore();
  const { data, loading, error, reload } = useApi('/api/admin/homepage-sections');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_SECTION);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);
  const items = data?.items || [];
  const types = data?.types || ['hero', 'benefits', 'featured_products', 'category_grid', 'editorial', 'newsletter'];

  async function move(index, dir) {
    const next = [...items];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    try {
      await api.put('/api/admin/homepage-sections/reorder', { ids: next.map((s) => s.id) });
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }
  function openNew() {
    setEditing(null);
    setForm({ ...EMPTY_SECTION, type: 'editorial' });
    setFormError(null);
    setOpen(true);
  }
  function openEdit(s) {
    setEditing(s);
    setForm({
      type: s.type,
      title: s.title || '',
      subtitle: s.subtitle || '',
      body: s.body || '',
      cta_label: s.cta_label || '',
      cta_url: s.cta_url || '',
      image_url: s.image_url || '',
      config: JSON.stringify(s.config || {}, null, 2),
      is_active: !!s.is_active,
    });
    setFormError(null);
    setOpen(true);
  }
  async function save(e) {
    e.preventDefault();
    let config;
    try {
      config = form.config.trim() ? JSON.parse(form.config) : {};
    } catch {
      setFormError({ message: 'Section configuration must be valid JSON.' });
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const payload = { ...form, config };
      if (editing) await api.put(`/api/admin/homepage-sections/${editing.id}`, payload);
      else await api.post('/api/admin/homepage-sections', payload);
      toast(editing ? 'Section saved.' : 'Section added.', 'success');
      setOpen(false);
      reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }
  async function toggle(s) {
    try {
      await api.put(`/api/admin/homepage-sections/${s.id}`, { is_active: !s.is_active });
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }
  async function remove(s) {
    try {
      await api.del(`/api/admin/homepage-sections/${s.id}`);
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }

  const typeHint = {
    hero: 'config example: {"eyebrow": "Volume 04 — The everyday edit"}',
    benefits: 'config example: {"items": [{"title": "Worldwide shipping", "text": "…"}]}',
    featured_products: 'config example: {"limit": 4} — shows active products, featured first',
    category_grid: 'Shows all active categories with images. No config needed.',
    editorial: 'Image on the left, text on the right. Body text is shown as paragraphs.',
    newsletter: 'Email sign-up band with consent checkbox.',
  };

  return (
    <>
      <div className="toolbar">
        <span className="muted small">Sections appear on the homepage in this order. Hide a section to take it off the page without deleting it.</span>
        <button type="button" className="btn btn-sm" onClick={openNew}>
          <Icon name="plus" size={15} /> Add section
        </button>
      </div>
      {error ? (
        <ErrorNote error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loader />
      ) : (
        <div className="card table-card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Section</th>
                  <th>Title</th>
                  <th>Visible</th>
                  <th>Order</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((s, i) => (
                  <tr key={s.id}>
                    <td>
                      <span className="cell-title">{humanize(s.type)}</span>
                      <span className="cell-sub mono">{s.type}</span>
                    </td>
                    <td>
                      {s.title || <span className="muted">—</span>}
                      {s.subtitle && <span className="cell-sub">{s.subtitle}</span>}
                    </td>
                    <td>
                      <button type="button" className="text-btn" style={{ textDecoration: 'none' }} onClick={() => toggle(s)}>
                        <StatusBadge status={s.is_active ? 'active' : 'inactive'} />
                      </button>
                    </td>
                    <td>
                      <button type="button" className="btn btn-sm btn-ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                        ↑
                      </button>
                      <button type="button" className="btn btn-sm btn-ghost" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label="Move down">
                        ↓
                      </button>
                    </td>
                    <td className="actions">
                      <button type="button" className="btn btn-sm btn-outline" onClick={() => openEdit(s)}>
                        Edit
                      </button>{' '}
                      <DangerButton confirmText="Delete this homepage section?" onConfirm={() => remove(s)}>
                        Delete
                      </DangerButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={open}
        title={editing ? 'Edit homepage section' : 'Add homepage section'}
        wide
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="section-form" className="btn" disabled={busy}>
              {busy ? 'Saving…' : 'Save section'}
            </button>
          </>
        }
      >
        <form id="section-form" onSubmit={save} className="stack-sm" noValidate>
          {formError && <ErrorNote error={formError} />}
          <div className="form-grid">
            <Field label="Type" hint={typeHint[form.type] || ''}>
              <select className="select" value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))}>
                {types.map((t) => (
                  <option key={t} value={t}>
                    {humanize(t)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Title">
              <input className="input" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
            </Field>
            <Field label="Subtitle / eyebrow">
              <input className="input" value={form.subtitle} onChange={(e) => setForm((f) => ({ ...f, subtitle: e.target.value }))} />
            </Field>
            <Field label="Image URL" hint="/images/..., /uploads/... or https://">
              <input className="input" value={form.image_url} onChange={(e) => setForm((f) => ({ ...f, image_url: e.target.value }))} />
            </Field>
            <Field label="Body" className="span-2">
              <textarea className="textarea" rows={4} value={form.body} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} />
            </Field>
            <Field label="Button label">
              <input className="input" value={form.cta_label} onChange={(e) => setForm((f) => ({ ...f, cta_label: e.target.value }))} />
            </Field>
            <Field label="Button link">
              <input className="input" value={form.cta_url} onChange={(e) => setForm((f) => ({ ...f, cta_url: e.target.value }))} placeholder="/shop" />
            </Field>
            <Field label="Configuration (JSON)" className="span-2">
              <textarea className="textarea mono" rows={5} value={form.config} onChange={(e) => setForm((f) => ({ ...f, config: e.target.value }))} />
            </Field>
            <label className="checkbox span-2">
              <input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} />
              <span>Visible on the homepage</span>
            </label>
          </div>
        </form>
      </Modal>
    </>
  );
}

/* ================================ staff & roles ================================ */

const EMPTY_ROLE = { name: '', description: '', permissions: [] };

export function Staff() {
  useDocumentTitle('Staff & roles');
  const { toast } = useStore();
  const [tab, setTab] = useState('staff');
  const staff = useApi('/api/admin/staff');
  const roles = useApi('/api/admin/roles');
  const [busy, setBusy] = useState(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState({ email: '', role_id: '' });
  const [inviteError, setInviteError] = useState(null);
  const [inviteResult, setInviteResult] = useState(null);
  const [roleOpen, setRoleOpen] = useState(false);
  const [editingRole, setEditingRole] = useState(null);
  const [roleForm, setRoleForm] = useState(EMPTY_ROLE);
  const [roleError, setRoleError] = useState(null);

  const roleList = roles.data?.items || [];
  const roleOptions = roleList.filter((r) => r.name !== 'owner' || true);

  async function updateStaff(member, patch) {
    setBusy(`staff-${member.id}`);
    try {
      await api.put(`/api/admin/staff/${member.id}`, patch);
      toast('Staff member updated.', 'success');
      staff.reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy(null);
    }
  }

  async function sendInvite(e) {
    e.preventDefault();
    setInviteError(null);
    setBusy('invite');
    try {
      const res = await api.post('/api/admin/invites', { email: inviteForm.email.trim(), role_id: Number(inviteForm.role_id) });
      setInviteResult(res);
      setInviteForm({ email: '', role_id: '' });
      staff.reload();
    } catch (err) {
      setInviteError(err);
    } finally {
      setBusy(null);
    }
  }
  async function revokeInvite(inv) {
    try {
      await api.del(`/api/admin/invites/${inv.id}`);
      toast('Invitation revoked.', 'info');
      staff.reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }
  function openNewRole() {
    setEditingRole(null);
    setRoleForm(EMPTY_ROLE);
    setRoleError(null);
    setRoleOpen(true);
  }
  function openEditRole(r) {
    setEditingRole(r);
    setRoleForm({ name: r.name, description: r.description || '', permissions: r.permissions || [] });
    setRoleError(null);
    setRoleOpen(true);
  }
  async function saveRole(e) {
    e.preventDefault();
    setBusy('role');
    setRoleError(null);
    try {
      if (editingRole) await api.put(`/api/admin/roles/${editingRole.id}`, { description: roleForm.description, permissions: roleForm.permissions });
      else await api.post('/api/admin/roles', roleForm);
      toast('Role saved.', 'success');
      setRoleOpen(false);
      roles.reload();
      staff.reload();
    } catch (err) {
      setRoleError(err);
    } finally {
      setBusy(null);
    }
  }
  async function removeRole(r) {
    try {
      await api.del(`/api/admin/roles/${r.id}`);
      toast('Role deleted.', 'info');
      roles.reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }
  function togglePerm(key) {
    setRoleForm((f) => ({ ...f, permissions: f.permissions.includes(key) ? f.permissions.filter((p) => p !== key) : [...f.permissions, key] }));
  }

  const allPerms = roles.data?.available_permissions || staff.data?.permissions || [];
  const pendingInvites = (staff.data?.invites || []).filter((i) => !i.accepted_at);

  return (
    <>
      <PageHead
        title="Staff & roles"
        subtitle="Invite team members and decide exactly what each role can see and change. New staff join only through an invitation."
        actions={
          <>
            <button type="button" className="btn btn-sm btn-outline" onClick={openNewRole}>
              New role
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setInviteResult(null);
                setInviteError(null);
                setInviteForm({ email: '', role_id: roleList[0]?.id || '' });
                setInviteOpen(true);
              }}
            >
              <Icon name="plus" size={15} /> Invite staff
            </button>
          </>
        }
      />
      <Tabs
        tabs={[
          { value: 'staff', label: 'Team', count: staff.data?.items?.length },
          { value: 'roles', label: 'Roles', count: roleList.length },
          { value: 'invites', label: 'Invitations', count: pendingInvites.length },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'staff' &&
        (staff.error ? (
          <ErrorNote error={staff.error} onRetry={staff.reload} />
        ) : staff.loading && !staff.data ? (
          <Loader />
        ) : (
          <div className="card table-card">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Last sign-in</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {(staff.data?.items || []).map((m) => (
                    <tr key={m.id}>
                      <td>
                        <span className="cell-title">{m.name || '—'}</span>
                        <span className="cell-sub">{m.email}</span>
                      </td>
                      <td>
                        {m.role === 'admin' ? (
                          <span className="badge badge-accent">Administrator</span>
                        ) : (
                          <select
                            className="select"
                            style={{ width: 'auto', padding: '6px 10px' }}
                            value={m.role_id || ''}
                            disabled={busy === `staff-${m.id}`}
                            onChange={(e) => updateStaff(m, { role_id: Number(e.target.value) })}
                            aria-label={`Role for ${m.email}`}
                          >
                            <option value="">No role</option>
                            {roleOptions.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td>
                        <StatusBadge status={m.status} />
                      </td>
                      <td className="nowrap small muted">{m.last_login_at ? formatDate(m.last_login_at, true) : 'Never'}</td>
                      <td className="actions">
                        {m.role === 'admin' ? (
                          <span className="small muted">Managed on the server</span>
                        ) : (
                          m.status === 'active' ? (
                            <DangerButton confirmText={`Disable ${m.email}? They will be signed out immediately.`} onConfirm={() => updateStaff(m, { status: 'disabled' })}>
                              Disable
                            </DangerButton>
                          ) : (
                            <button type="button" className="btn btn-sm btn-outline" onClick={() => updateStaff(m, { status: 'active' })}>
                              Enable
                            </button>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}

      {tab === 'roles' &&
        (roles.error ? (
          <ErrorNote error={roles.error} onRetry={roles.reload} />
        ) : roles.loading && !roles.data ? (
          <Loader />
        ) : (
          <div className="stack">
            {roleList.map((r) => (
              <div className="card card-pad" key={r.id}>
                <div className="between" style={{ alignItems: 'flex-start' }}>
                  <div>
                    <div className="row">
                      <h2 style={{ fontSize: '1.02rem' }}>{r.name}</h2>
                      {r.is_system ? <span className="badge badge-neutral">System role</span> : null}
                      <span className="badge">{r.user_count} member(s)</span>
                    </div>
                    <p className="small muted" style={{ marginTop: 4 }}>
                      {r.description || 'No description.'}
                    </p>
                    <div className="row" style={{ marginTop: 10, gap: 6 }}>
                      {(r.permissions || []).map((p) => (
                        <span key={permKey(p)} className="tag">
                          {permKey(p) === '*' ? 'Full access (all permissions)' : permLabel(p) || permKey(p)}
                        </span>
                      ))}
                    </div>
                  </div>
                  {!r.is_system && (
                    <div className="row">
                      <button type="button" className="btn btn-sm btn-outline" onClick={() => openEditRole(r)}>
                        Edit
                      </button>
                      <DangerButton confirmText={`Delete role "${r.name}"?`} onConfirm={() => removeRole(r)}>
                        Delete
                      </DangerButton>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        ))}

      {tab === 'invites' && (
        <div className="card table-card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Invited by</th>
                  <th>Status</th>
                  <th>Expires</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(staff.data?.invites || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="table-empty">
                      No invitations yet.
                    </td>
                  </tr>
                ) : (
                  staff.data.invites.map((inv) => {
                    const expired = !inv.accepted_at && new Date(inv.expires_at).getTime() < Date.now();
                    return (
                      <tr key={inv.id}>
                        <td>{inv.email}</td>
                        <td>{inv.role_name || '—'}</td>
                        <td className="small muted">{inv.invited_by_email || '—'}</td>
                        <td>{inv.accepted_at ? <span className="badge badge-success">Accepted</span> : expired ? <span className="badge badge-neutral">Expired</span> : <span className="badge badge-warn">Pending</span>}</td>
                        <td className="nowrap small muted">{formatDate(inv.expires_at, true)}</td>
                        <td className="actions">
                          {!inv.accepted_at && (
                            <DangerButton confirmText={`Revoke the invitation for ${inv.email}?`} onConfirm={() => revokeInvite(inv)}>
                              Revoke
                            </DangerButton>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={inviteOpen}
        title="Invite a staff member"
        onClose={() => setInviteOpen(false)}
        footer={
          inviteResult ? (
            <button type="button" className="btn" onClick={() => setInviteOpen(false)}>
              Done
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setInviteOpen(false)}>
                Cancel
              </button>
              <button type="submit" form="invite-form" className="btn" disabled={busy === 'invite'}>
                {busy === 'invite' ? 'Sending…' : 'Send invitation'}
              </button>
            </>
          )
        }
      >
        {inviteResult ? (
          <div className="stack-sm">
            <Notice tone="success" icon="check">
              Invitation created for {inviteResult.invite.email} as {inviteResult.invite.role_name}.
            </Notice>
            <p className="small muted">{inviteResult.note}</p>
            <div className="code-block" style={{ wordBreak: 'break-all' }}>
              {inviteResult.accept_url}
            </div>
            <div>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => {
                  navigator.clipboard?.writeText(inviteResult.accept_url).then(
                    () => toast('Link copied.', 'success'),
                    () => toast('Could not copy automatically. Select the link and copy it manually.', 'info'),
                  );
                }}
              >
                Copy invitation link
              </button>
            </div>
            <p className="small muted">The link expires in 72 hours and can be used once. In live email mode the same link is emailed to the recipient.</p>
          </div>
        ) : (
          <form id="invite-form" onSubmit={sendInvite} className="stack-sm" noValidate>
            {inviteError && <ErrorNote error={inviteError} />}
            <Field label="Email address">
              <input className="input" type="email" value={inviteForm.email} onChange={(e) => setInviteForm((f) => ({ ...f, email: e.target.value }))} required />
            </Field>
            <Field label="Role">
              <select className="select" value={inviteForm.role_id} onChange={(e) => setInviteForm((f) => ({ ...f, role_id: e.target.value }))} required>
                <option value="">Choose a role…</option>
                {roleList.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} — {r.description || 'custom role'}
                  </option>
                ))}
              </select>
            </Field>
            <p className="small muted">For safety, full administrator accounts cannot be invited. Use server settings for additional administrators.</p>
          </form>
        )}
      </Modal>

      <Modal
        open={roleOpen}
        title={editingRole ? `Edit role “${editingRole.name}”` : 'New role'}
        wide
        onClose={() => setRoleOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setRoleOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="role-form" className="btn" disabled={busy === 'role'}>
              {busy === 'role' ? 'Saving…' : 'Save role'}
            </button>
          </>
        }
      >
        <form id="role-form" onSubmit={saveRole} className="stack-sm" noValidate>
          {roleError && <ErrorNote error={roleError} />}
          <div className="form-grid">
            <Field label="Role name" hint="Lowercase letters, numbers and underscores.">
              <input className="input mono" value={roleForm.name} onChange={(e) => setRoleForm((f) => ({ ...f, name: e.target.value }))} disabled={!!editingRole} required />
            </Field>
            <Field label="Description">
              <input className="input" value={roleForm.description} onChange={(e) => setRoleForm((f) => ({ ...f, description: e.target.value }))} />
            </Field>
          </div>
          <div>
            <div className="field-label" style={{ marginBottom: 8 }}>
              Permissions
            </div>
            <div className="form-grid">
              {allPerms.map((p) => {
                const key = permKey(p);
                return (
                  <label className="checkbox" key={key} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '9px 12px', alignItems: 'center' }}>
                    <input type="checkbox" checked={roleForm.permissions.includes(key)} onChange={() => togglePerm(key)} />
                    <span>
                      <strong>{permLabel(p) || key}</strong> <span className="muted small mono">{key}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        </form>
      </Modal>
    </>
  );
}
