import { useEffect, useState } from 'react';
import { api, errorMessage, qs } from '../../lib/api.js';
import { useApi, useDocumentTitle, useStore } from '../../lib/store.jsx';
import { DangerButton, ErrorNote, Field, Loader, Modal, Notice, PageHead, Pagination, Stat, StatusBadge } from '../../components/UI.jsx';
import { Icon } from '../../components/Icons.jsx';
import { centsToDollars, dollarsToCents, formatDate, todayIso } from '../../lib/format.js';

const EMPTY_EXPENSE = { category: '', vendor: '', description: '', amount: '', currency: 'USD', incurred_on: todayIso(), status: 'paid', reference: '' };

export default function Expenses() {
  useDocumentTitle('Expenses');
  const { formatBase, toast } = useStore();
  const defaultFrom = new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10);
  const [range, setRange] = useState({ from: defaultFrom, to: todayIso() });
  const [page, setPage] = useState(1);
  const summary = useApi(`/api/admin/expenses/summary${qs(range)}`);
  const { data, loading, error, reload } = useApi(`/api/admin/expenses${qs({ from: range.from, to: range.to, page, limit: 25 })}`);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_EXPENSE);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

  useEffect(() => {
    setPage(1);
  }, [range]);

  function openNew() {
    setEditing(null);
    setForm({ ...EMPTY_EXPENSE, incurred_on: todayIso() });
    setFormError(null);
    setOpen(true);
  }
  function openEdit(e) {
    setEditing(e);
    setForm({ category: e.category || '', vendor: e.vendor || '', description: e.description || '', amount: centsToDollars(e.amount_cents), currency: e.currency || 'USD', incurred_on: e.incurred_on || todayIso(), status: e.status || 'paid', reference: e.reference || '' });
    setFormError(null);
    setOpen(true);
  }
  async function save(ev) {
    ev.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const payload = { ...form, amount_cents: dollarsToCents(form.amount), currency: form.currency.toUpperCase() };
      if (editing) await api.put(`/api/admin/expenses/${editing.id}`, payload);
      else await api.post('/api/admin/expenses', payload);
      toast(editing ? 'Expense updated.' : 'Expense recorded.', 'success');
      setOpen(false);
      reload();
      summary.reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }
  async function remove(e) {
    try {
      await api.del(`/api/admin/expenses/${e.id}`);
      toast('Expense deleted.', 'info');
      reload();
      summary.reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }

  const s = summary.data;
  const pl = s?.profit_and_loss;
  const items = data?.items || [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (data?.limit || 25)));
  const maxCat = Math.max(1, ...(s?.expenses_by_category || []).map((c) => c.total_cents));

  return (
    <>
      <PageHead
        title="Expenses & profitability"
        subtitle="Record business costs and see a simple profit and loss from real numbers: paid orders, refunds, product cost at time of sale and your recorded expenses."
        actions={
          <button type="button" className="btn btn-sm" onClick={openNew}>
            <Icon name="plus" size={15} /> Add expense
          </button>
        }
      />

      <div className="toolbar">
        <div className="toolbar-group">
          <label className="small muted" htmlFor="exp-from">
            From
          </label>
          <input id="exp-from" className="input" type="date" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
          <label className="small muted" htmlFor="exp-to">
            To
          </label>
          <input id="exp-to" className="input" type="date" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
        </div>
      </div>

      {summary.error && <ErrorNote error={summary.error} onRetry={summary.reload} />}
      {pl && (
        <>
          <div className="stat-grid">
            <Stat label="Gross revenue" value={formatBase(pl.gross_revenue_cents)} hint={`${pl.paid_orders} paid order(s)`} />
            <Stat label="Net revenue" value={formatBase(pl.net_revenue_cents)} hint={`After ${formatBase(pl.refunds_cents)} refunds`} />
            <Stat label="Gross margin" value={formatBase(pl.gross_margin_cents)} hint={`COGS ${formatBase(pl.cost_of_goods_cents)}`} />
            <Stat label="Net profit" value={formatBase(pl.net_profit_cents)} hint={`Operating expenses ${formatBase(pl.operating_expenses_cents)}`} tone={pl.net_profit_cents < 0 ? 'danger' : 'default'} />
          </div>
          <Notice tone="neutral" icon="info">
            {s.note} Period: {formatDate(s.from)} – {formatDate(s.to)}.
          </Notice>
        </>
      )}

      <div className="detail-grid" style={{ marginTop: 22 }}>
        <div className="stack">
          <div className="card table-card">
            <div className="card-head">
              <h2>Recorded expenses</h2>
              <span className="muted small">{total} record(s) in this period</span>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Category</th>
                    <th>Vendor / description</th>
                    <th className="num">Amount</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {loading && !data ? (
                    <tr>
                      <td colSpan={6} className="table-empty">
                        Loading expenses…
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="table-empty">
                        No expenses recorded in this period.
                      </td>
                    </tr>
                  ) : (
                    items.map((e) => (
                      <tr key={e.id}>
                        <td className="nowrap">{formatDate(e.incurred_on)}</td>
                        <td>{e.category}</td>
                        <td>
                          <span className="cell-title">{e.vendor || '—'}</span>
                          <span className="cell-sub">{e.description || e.reference || ''}</span>
                        </td>
                        <td className="num">{formatBase(e.amount_cents, e.currency || 'USD')}</td>
                        <td>
                          <StatusBadge status={e.status} />
                        </td>
                        <td className="actions">
                          <button type="button" className="btn btn-sm btn-outline" onClick={() => openEdit(e)}>
                            Edit
                          </button>{' '}
                          <DangerButton confirmText="Delete this expense?" onConfirm={() => remove(e)}>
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
          <Pagination page={page} pages={pages} onChange={setPage} />
        </div>

        <div className="stack">
          <div className="card card-pad stack-sm">
            <h2 className="card-title">Expenses by category</h2>
            {(s?.expenses_by_category || []).length === 0 ? (
              <p className="muted small">No non-void expenses in this period.</p>
            ) : (
              <div className="bar-list">
                {s.expenses_by_category.map((c) => (
                  <div className="bar-row" key={c.category}>
                    <span>{c.category}</span>
                    <div className="bar-track">
                      <div className="bar-fill" style={{ width: `${Math.max(3, Math.round((c.total_cents / maxCat) * 100))}%` }} />
                    </div>
                    <span className="nowrap">{formatBase(c.total_cents)}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="summary-total">
              <span>Total expenses</span>
              <span>{formatBase(s?.expenses_total_cents || 0)}</span>
            </div>
          </div>

          <div className="card card-pad stack-sm">
            <h2 className="card-title">How net profit is calculated</h2>
            <ul className="small muted" style={{ listStyle: 'disc', paddingLeft: 20, lineHeight: 1.7 }}>
              <li>Gross revenue: recorded totals of paid orders placed in the period.</li>
              <li>Net revenue: gross revenue minus refunded amounts.</li>
              <li>Cost of goods: product cost at the time of sale × quantity.</li>
              <li>Operating expenses: your recorded expenses marked paid or planned (void ones are ignored).</li>
              <li>Net profit = net revenue − cost of goods − operating expenses.</li>
            </ul>
            <p className="small muted">Expenses are recorded in their own currency and added as entered. Keep them in your base currency for an exact profit figure.</p>
          </div>
        </div>
      </div>

      <Modal
        open={open}
        title={editing ? 'Edit expense' : 'Add expense'}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="expense-form" className="btn" disabled={busy}>
              {busy ? 'Saving…' : 'Save expense'}
            </button>
          </>
        }
      >
        <form id="expense-form" onSubmit={save} className="stack-sm" noValidate>
          {formError && <ErrorNote error={formError} />}
          <div className="form-grid">
            <Field label="Category" hint="e.g. Packaging, Software, Shipping, Marketing">
              <input className="input" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} required minLength={2} />
            </Field>
            <Field label="Vendor">
              <input className="input" value={form.vendor} onChange={(e) => setForm((f) => ({ ...f, vendor: e.target.value }))} />
            </Field>
            <Field label="Amount">
              <input className="input" type="number" min="0.01" step="0.01" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} required />
            </Field>
            <Field label="Currency">
              <input className="input" maxLength={3} value={form.currency} onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value.toUpperCase() }))} />
            </Field>
            <Field label="Date incurred">
              <input className="input" type="date" value={form.incurred_on} onChange={(e) => setForm((f) => ({ ...f, incurred_on: e.target.value }))} required />
            </Field>
            <Field label="Status">
              <select className="select" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
                <option value="paid">Paid</option>
                <option value="planned">Planned</option>
                <option value="void">Void (ignore)</option>
              </select>
            </Field>
            <Field label="Reference" hint="Invoice number or receipt reference.">
              <input className="input" value={form.reference} onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))} />
            </Field>
            <Field label="Description">
              <input className="input" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
            </Field>
          </div>
        </form>
      </Modal>
    </>
  );
}
