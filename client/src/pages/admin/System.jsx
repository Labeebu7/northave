import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage, qs } from '../../lib/api.js';
import { useApi, useDocumentTitle, useStore } from '../../lib/store.jsx';
import { DangerButton, ErrorNote, Field, Loader, Notice, PageHead, Pagination, Stat, StatusBadge, Tabs } from '../../components/UI.jsx';
import { Icon } from '../../components/Icons.jsx';
import { formatBytes, formatDate, formatDateTime, humanize } from '../../lib/format.js';

function useDebounced(value, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function SafeJson({ value }) {
  if (value === null || value === undefined || value === '') return null;
  let obj = value;
  if (typeof value === 'string') {
    try {
      obj = JSON.parse(value);
    } catch {
      return <pre className="code-block" style={{ marginTop: 8 }}>{value}</pre>;
    }
  }
  if (typeof obj !== 'object') return <span>{String(obj)}</span>;
  return (
    <details>
      <summary className="small muted" style={{ cursor: 'pointer' }}>
        Details
      </summary>
      <pre className="code-block" style={{ marginTop: 8, overflowX: 'auto' }}>
        {JSON.stringify(obj, null, 2)}
      </pre>
    </details>
  );
}

/* ================================== SYSTEM ================================== */

const SYSTEM_TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'jobs', label: 'Jobs' },
  { value: 'webhooks', label: 'Webhooks' },
  { value: 'alerts', label: 'Alerts' },
  { value: 'backups', label: 'Backups' },
  { value: 'reconcile', label: 'Reconciliation' },
];

export function System() {
  useDocumentTitle('System');
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState(() => (SYSTEM_TABS.some((t) => t.value === searchParams.get('tab')) ? searchParams.get('tab') : 'overview'));
  return (
    <>
      <PageHead title="System" subtitle="Health, background jobs, webhook delivery, alerts, backups and reconciliation. Use these tools when something looks wrong with an order or payment." />
      <Tabs tabs={SYSTEM_TABS} active={tab} onChange={setTab} />
      {tab === 'overview' && <OverviewPanel />}
      {tab === 'jobs' && <JobsPanel />}
      {tab === 'webhooks' && <WebhooksPanel />}
      {tab === 'alerts' && <AlertsPanel />}
      {tab === 'backups' && <BackupsPanel />}
      {tab === 'reconcile' && <ReconcilePanel />}
    </>
  );
}

function OverviewPanel() {
  const { toast } = useStore();
  const { data, loading, error, reload } = useApi('/api/admin/system/health');
  const [busy, setBusy] = useState('');
  if (loading && !data) return <Loader label="Checking system health…" />;
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  const h = data;
  const integ = h.integrations || {};

  async function act(key, fn, msg) {
    setBusy(key);
    try {
      const res = await fn();
      toast(msg(res), 'success');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy('');
    }
  }
  const uptime = () => {
    const s = Number(h.uptime_seconds) || 0;
    const d = Math.floor(s / 86400);
    const hrs = Math.floor((s % 86400) / 3600);
    const mins = Math.floor((s % 3600) / 60);
    return d > 0 ? `${d}d ${hrs}h` : hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
  };

  return (
    <div className="stack">
      <div className="stat-grid">
        <Stat label="Overall status" value={h.status === 'ok' ? 'Healthy' : 'Needs attention'} hint={`Version ${h.version} · ${h.environment}`} tone={h.status === 'ok' ? 'default' : 'warn'} />
        <Stat label="Database" value={h.database === 'ok' ? 'OK' : 'Error'} hint={`Uptime ${uptime()} · ${h.memory_mb} MB memory`} tone={h.database === 'ok' ? 'default' : 'danger'} />
        <Stat label="Open alerts" value={h.alerts?.open ?? 0} hint={`${h.alerts?.critical ?? 0} critical`} tone={h.alerts?.critical > 0 ? 'danger' : 'default'} />
        <Stat label="Failed webhooks" value={h.webhooks?.failed ?? 0} hint={`${h.webhooks?.unprocessed ?? 0} not yet processed`} tone={h.webhooks?.failed > 0 ? 'warn' : 'default'} />
      </div>

      <div className="row">
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy === 'reconcile'}
          onClick={() =>
            act('reconcile', () => api.post('/api/admin/system/reconcile', {}), (res) => `Reconciliation finished: ${res.issues_found ?? res.issues ?? 0} issue(s), ${Array.isArray(res.repaired) ? res.repaired.length : res.repaired ?? 0} repaired.`)
          }
        >
          <Icon name="refresh" size={15} /> {busy === 'reconcile' ? 'Running…' : 'Run reconciliation now'}
        </button>
        <button type="button" className="btn btn-sm btn-outline" disabled={busy === 'backup'} onClick={() => act('backup', () => api.post('/api/admin/system/backups', {}), () => 'Backup created.')}>
          <Icon name="database" size={15} /> {busy === 'backup' ? 'Creating…' : 'Create backup now'}
        </button>
        <span className="small muted">Errors in last 24h: {h.errors_24h ?? 0} · Maintenance mode: {h.maintenance?.enabled ? 'ON' : 'off'} · Search indexing: {h.seo_index_enabled ? 'allowed' : 'blocked'}</span>
      </div>

      <div className="grid-2">
        <div className="card card-pad stack-sm">
          <h2 className="card-title">Integrations</h2>
          {[
            ['Payments', integ.payments?.configured, `${integ.payments?.provider || '—'}${integ.payments?.test_mode ? ' (test mode)' : ''}`, integ.payments?.note],
            ['Email', integ.email?.configured, integ.email?.provider, integ.email?.note],
            ['AI drafting', integ.ai?.available, `${integ.ai?.provider || 'none'} ${integ.ai?.model ? `· ${integ.ai.model}` : ''}`, integ.ai?.note],
            ['Backups', !integ.backups?.stale, integ.backups?.last_backup_at ? `Last backup ${formatDateTime(integ.backups.last_backup_at)}` : 'No backup yet', integ.backups?.note],
          ].map(([label, ok, value, note]) => (
            <div key={label} className="between" style={{ borderBottom: '1px solid var(--line)', paddingBottom: 10 }}>
              <div>
                <div style={{ fontWeight: 600 }}>{label}</div>
                <div className="small muted">{value}</div>
                <div className="small muted">{note}</div>
              </div>
              <span className={`badge ${ok ? 'badge-success' : 'badge-warn'}`}>{ok ? 'Ready' : 'Awaiting configuration'}</span>
            </div>
          ))}
        </div>

        <div className="card card-pad stack-sm">
          <h2 className="card-title">Suppliers</h2>
          {(integ.suppliers || []).map((s) => (
            <div key={s.id} className="between" style={{ borderBottom: '1px solid var(--line)', paddingBottom: 8 }}>
              <div>
                <div style={{ fontWeight: 600 }}>{s.name}</div>
                <div className="small muted">
                  {s.adapter} · {s.status}
                </div>
              </div>
              <span className={`badge ${s.configured ? 'badge-success' : 'badge-warn'}`}>{s.configured ? 'Ready' : 'Needs API key'}</span>
            </div>
          ))}
          {(integ.suppliers || []).length === 0 && <p className="muted small">No suppliers configured.</p>}
          <h2 className="card-title" style={{ marginTop: 8 }}>
            Background jobs
          </h2>
          <div className="row">
            {Object.entries(h.jobs || {}).map(([k, v]) => (
              <span key={k} className="badge badge-neutral">
                {humanize(k)}: {typeof v === 'object' ? JSON.stringify(v) : String(v)}
              </span>
            ))}
          </div>
          <h2 className="card-title" style={{ marginTop: 8 }}>
            Last reconciliation
          </h2>
          {h.reconciliation ? (
            <p className="small muted">
              Ran {formatDateTime(h.reconciliation.ran_at)} · {h.reconciliation.issues ?? 0} issue(s)
            </p>
          ) : (
            <p className="small muted">No reconciliation has run yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function JobsPanel() {
  const { toast } = useStore();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useApi(`/api/admin/system/jobs${qs({ status, page, limit: 30 })}`);
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    setPage(1);
  }, [status]);

  async function retry(job) {
    setBusy(job.id);
    try {
      const res = await api.post(`/api/admin/system/jobs/${job.id}/retry`, {});
      toast(res.result?.ok ? 'Job retried and finished.' : `Job retried${res.result?.error ? `: ${res.result.error}` : '.'}`, res.result?.ok ? 'success' : 'info');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy(null);
    }
  }

  const items = data?.items || [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (data?.limit || 30)));

  return (
    <>
      <div className="stat-grid">
        {Object.entries(data?.summary || {}).map(([k, v]) => (
          <Stat key={k} label={humanize(k)} value={typeof v === 'object' ? JSON.stringify(v) : v} />
        ))}
      </div>
      <div className="toolbar">
        <div className="toolbar-group">
          <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter jobs by status">
            <option value="">All statuses</option>
            {['queued', 'running', 'done', 'failed', 'dead'].map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </select>
        </div>
        <span className="small muted">Background jobs run in the server worker. Recurring jobs keep payments, backups and cleanup in order.</span>
      </div>
      {error ? (
        <ErrorNote error={error} onRetry={reload} />
      ) : (
        <>
          <div className="card table-card">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Type</th>
                    <th>Status</th>
                    <th className="num">Attempts</th>
                    <th>Run at / created</th>
                    <th>Last error</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {loading && !data ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        Loading jobs…
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        No jobs in this view.
                      </td>
                    </tr>
                  ) : (
                    items.map((j) => (
                      <tr key={j.id}>
                        <td className="mono">#{j.id}</td>
                        <td>{j.type}</td>
                        <td>
                          <StatusBadge status={j.status} />
                        </td>
                        <td className="num">
                          {j.attempts ?? 0}/{j.max_attempts ?? '—'}
                        </td>
                        <td className="nowrap small muted">{formatDateTime(j.run_at || j.created_at)}</td>
                        <td className="small" style={{ maxWidth: 260, color: j.last_error || j.error ? 'var(--danger)' : undefined }}>
                          {j.last_error || j.error || '—'}
                        </td>
                        <td className="actions">
                          {['failed', 'dead'].includes(j.status) && (
                            <button type="button" className="btn btn-sm btn-outline" disabled={busy === j.id} onClick={() => retry(j)}>
                              {busy === j.id ? 'Retrying…' : 'Retry'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination page={page} pages={pages} onChange={setPage} />
        </>
      )}
    </>
  );
}

function WebhooksPanel() {
  const { toast } = useStore();
  const [status, setStatus] = useState('');
  const { data, loading, error, reload } = useApi(`/api/admin/system/webhooks${qs({ status })}`);
  const [busy, setBusy] = useState(false);

  async function reprocess() {
    setBusy(true);
    try {
      const res = await api.post('/api/admin/system/webhooks/reprocess', {});
      toast(`Reprocessed ${res.processed} failed webhook event(s).`, 'success');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy(false);
    }
  }

  const counts = data?.counts || {};
  const items = data?.items || [];

  return (
    <>
      <div className="toolbar">
        <div className="toolbar-group">
          {['', 'received', 'processed', 'failed'].map((s) => (
            <button type="button" key={s || 'all'} className={`chip ${status === s ? 'is-active' : ''}`} onClick={() => setStatus(s)}>
              {s ? humanize(s) : 'All'}
              {s && counts[s] !== undefined ? ` (${counts[s]})` : ''}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-sm btn-outline" onClick={reprocess} disabled={busy}>
          <Icon name="refresh" size={15} /> {busy ? 'Reprocessing…' : 'Reprocess failed webhooks'}
        </button>
      </div>
      <Notice tone="neutral" icon="info">
        <div>Payment webhooks (mock or Stripe) and supplier webhooks land here. Signatures are verified before any processing. Failed events with valid signatures can be reprocessed safely; duplicates are ignored.</div>
      </Notice>
      {error ? (
        <ErrorNote error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loader />
      ) : (
        <div className="card table-card" style={{ marginTop: 14 }}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Received</th>
                  <th>Provider</th>
                  <th>Event</th>
                  <th>Signature</th>
                  <th>Status</th>
                  <th>Error</th>
                  <th>Processed</th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="table-empty">
                      No webhook events recorded.
                    </td>
                  </tr>
                ) : (
                  items.map((w) => (
                    <tr key={w.id}>
                      <td className="nowrap small muted">{formatDateTime(w.received_at)}</td>
                      <td>{w.provider}</td>
                      <td>
                        <span className="mono small">{w.type}</span>
                        <span className="cell-sub mono">{w.event_id}</span>
                      </td>
                      <td>{w.signature_valid ? <span className="badge badge-success">Valid</span> : <span className="badge badge-danger">Invalid</span>}</td>
                      <td>
                        <StatusBadge status={w.status} />
                      </td>
                      <td className="small" style={{ maxWidth: 260, color: w.error ? 'var(--danger)' : undefined }}>
                        {w.error || '—'}
                      </td>
                      <td className="nowrap small muted">{w.processed_at ? formatDateTime(w.processed_at) : '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

function AlertsPanel() {
  const { toast } = useStore();
  const [status, setStatus] = useState('open');
  const { data, loading, error, reload } = useApi(`/api/admin/system/alerts${qs({ status })}`);
  const [busy, setBusy] = useState(null);

  async function resolve(a) {
    setBusy(a.id);
    try {
      await api.post(`/api/admin/system/alerts/${a.id}/resolve`, {});
      toast('Alert resolved.', 'success');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy(null);
    }
  }
  const items = data?.items || [];

  return (
    <>
      <div className="toolbar">
        <div className="toolbar-group">
          <button type="button" className={`chip ${status === 'open' ? 'is-active' : ''}`} onClick={() => setStatus('open')}>
            Open
          </button>
          <button type="button" className={`chip ${status === '' ? 'is-active' : ''}`} onClick={() => setStatus('')}>
            All alerts
          </button>
        </div>
      </div>
      {error ? (
        <ErrorNote error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loader />
      ) : items.length === 0 ? (
        <div className="card table-empty">No alerts. Nice and quiet.</div>
      ) : (
        <div className="stack-sm">
          {items.map((a) => (
            <div key={a.id} className={`alert-item sev-${a.severity}`}>
              <Icon name="alert" size={18} />
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 600 }}>{a.message}</div>
                <div className="small muted">
                  {humanize(a.severity)} · {humanize(a.type)} · {a.entity_type ? `${a.entity_type} ${a.entity_id}` : ''} · {formatDateTime(a.created_at)}
                  {a.status && a.status !== 'open' ? ` · ${a.status}` : ''}
                </div>
              </div>
              {a.status === 'open' && (
                <button type="button" className="btn btn-sm btn-outline" disabled={busy === a.id} onClick={() => resolve(a)}>
                  {busy === a.id ? 'Resolving…' : 'Resolve'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function BackupsPanel() {
  const { toast } = useStore();
  const { data, loading, error, reload } = useApi('/api/admin/system/backups');
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    try {
      const res = await api.post('/api/admin/system/backups', {});
      toast(`Backup created: ${res.backup.filename}`, 'success');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy(false);
    }
  }
  const items = data?.items || [];

  return (
    <>
      <div className="toolbar">
        <span className="small muted">Backups are consistent SQLite copies made with VACUUM INTO. Daily backups run automatically when the worker is enabled; old ones are pruned by the retention setting.</span>
        <button type="button" className="btn btn-sm" onClick={create} disabled={busy}>
          <Icon name="database" size={15} /> {busy ? 'Creating…' : 'Create backup now'}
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
                  <th>File</th>
                  <th>Kind</th>
                  <th className="num">Size</th>
                  <th>Created</th>
                  <th>On disk</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="table-empty">
                      No backups yet. Create one now to protect your data.
                    </td>
                  </tr>
                ) : (
                  items.map((b) => (
                    <tr key={b.id}>
                      <td className="mono small">{b.filename}</td>
                      <td>{humanize(b.kind || 'manual')}</td>
                      <td className="num">{formatBytes(b.size_bytes)}</td>
                      <td className="nowrap small muted">{formatDateTime(b.created_at)}</td>
                      <td>{b.exists ? <span className="badge badge-success">Present</span> : <span className="badge badge-danger">Missing</span>}</td>
                      <td className="actions">
                        {b.exists && (
                          <a href={`/api/admin/system/backups/${b.id}/download`} className="btn btn-sm btn-outline">
                            <Icon name="download" size={14} /> Download
                          </a>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <Notice tone="neutral" icon="info">
        <div>
          To restore a backup, stop the server and run the restore command with the backup file name (see DEPLOYMENT.md). Downloads require the “system write” permission and are recorded in the audit log.
        </div>
      </Notice>
    </>
  );
}

function ReconcilePanel() {
  const { toast } = useStore();
  const runs = useApi('/api/admin/system/reconciliations');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      const res = await api.post('/api/admin/system/reconcile', {});
      setResult(res);
      toast('Reconciliation finished.', 'success');
      runs.reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy(false);
    }
  }
  const items = runs.data?.items || [];

  return (
    <>
      <Notice tone="neutral" icon="info">
        <div>Reconciliation compares payments, orders, stock, webhooks and jobs, and repairs what is safe to repair: confirming paid orders that were left pending, releasing stock for cancelled orders, retrying valid failed webhooks and resetting inconsistent counters. Results are stored in the run history.</div>
      </Notice>
      <div className="row" style={{ margin: '14px 0' }}>
        <button type="button" className="btn" onClick={run} disabled={busy}>
          <Icon name="refresh" size={16} /> {busy ? 'Running reconciliation…' : 'Run reconciliation now'}
        </button>
      </div>
      {result && (
        <div className="card card-pad stack-sm" style={{ marginBottom: 18 }}>
          <h2 className="card-title">Latest run result</h2>
          <div className="row">
            <span className="badge badge-info">Issues found: {result.issues_found ?? result.issues?.length ?? 0}</span>
            <span className="badge badge-success">Repaired: {Array.isArray(result.repaired) ? result.repaired.length : result.repaired ?? 0}</span>
            {result.webhooks_retried !== undefined && <span className="badge badge-neutral">Webhooks retried: {result.webhooks_retried}</span>}
          </div>
          {Array.isArray(result.issues) && result.issues.length > 0 && (
            <ul className="small" style={{ listStyle: 'disc', paddingLeft: 20, lineHeight: 1.7 }}>
              {result.issues.map((i, idx) => (
                <li key={idx}>{typeof i === 'string' ? i : `${humanize(i.type)}${i.order ? ` — order ${i.order}` : ''}${i.product_id ? ` — product #${i.product_id}` : ''}`}</li>
              ))}
            </ul>
          )}
          <SafeJson value={result} />
        </div>
      )}
      {runs.error ? (
        <ErrorNote error={runs.error} onRetry={runs.reload} />
      ) : runs.loading && !runs.data ? (
        <Loader />
      ) : (
        <div className="card table-card">
          <div className="card-head">
            <h2>Run history</h2>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Finished</th>
                  <th className="num">Issues</th>
                  <th>Repaired</th>
                  <th>Summary</th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="table-empty">
                      No reconciliation runs recorded yet. Automatic runs happen hourly when the worker is enabled.
                    </td>
                  </tr>
                ) : (
                  items.map((r) => (
                    <tr key={r.id}>
                      <td className="nowrap small">{formatDateTime(r.started_at)}</td>
                      <td className="nowrap small muted">{r.finished_at ? formatDateTime(r.finished_at) : '—'}</td>
                      <td className="num">{typeof r.issues === 'number' ? r.issues : r.issues ?? '—'}</td>
                      <td className="small">{typeof r.repaired === 'number' ? r.repaired : Array.isArray(r.repaired) ? r.repaired.length : r.repaired ?? '—'}</td>
                      <td className="small muted" style={{ maxWidth: 320 }}>
                        <SafeJson value={r.summary} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

/* ================================= SECURITY ================================= */

export function Security() {
  useDocumentTitle('Security');
  const [tab, setTab] = useState('audit');
  return (
    <>
      <PageHead title="Security" subtitle="Audit trail, active admin sessions, error logs and your own password. Every staff action that changes data is recorded." />
      <Tabs
        tabs={[
          { value: 'audit', label: 'Audit log' },
          { value: 'sessions', label: 'Admin sessions' },
          { value: 'errors', label: 'Error log' },
          { value: 'password', label: 'Your password' },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === 'audit' && <AuditPanel />}
      {tab === 'sessions' && <SessionsPanel />}
      {tab === 'errors' && <ErrorsPanel />}
      {tab === 'password' && <PasswordPanel />}
    </>
  );
}

function AuditPanel() {
  const [search, setSearch] = useState('');
  const [actorType, setActorType] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const { data, loading, error, reload } = useApi(`/api/admin/security/audit-logs${qs({ q, actor_type: actorType, page, limit: 40 })}`);

  useEffect(() => {
    setPage(1);
  }, [q, actorType]);

  const items = data?.items || [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (data?.limit || 40)));

  return (
    <>
      <div className="toolbar">
        <div className="toolbar-group">
          <input className="input" type="search" placeholder="Action, summary, email or record ID" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search audit log" />
          <select className="select" value={actorType} onChange={(e) => setActorType(e.target.value)} aria-label="Filter by actor type">
            <option value="">All actors</option>
            <option value="staff">Staff</option>
            <option value="admin">Admin</option>
            <option value="system">System</option>
            <option value="webhook">Webhook</option>
            <option value="customer">Customer</option>
          </select>
        </div>
        <span className="small muted">{total} record(s)</span>
      </div>
      {error ? (
        <ErrorNote error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loader />
      ) : (
        <>
          <div className="card table-card">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Actor</th>
                    <th>Action</th>
                    <th>Record</th>
                    <th>Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="table-empty">
                        No audit records match these filters.
                      </td>
                    </tr>
                  ) : (
                    items.map((a) => (
                      <tr key={a.id}>
                        <td className="nowrap small muted">{formatDateTime(a.created_at)}</td>
                        <td className="small">
                          {a.actor_email || a.actor_type || 'system'}
                          <span className="cell-sub">{a.actor_type}{a.ip ? ` · ${a.ip}` : ''}</span>
                        </td>
                        <td className="mono small">{a.action}</td>
                        <td className="small">
                          {a.entity_type || '—'} {a.entity_id || ''}
                        </td>
                        <td className="small" style={{ maxWidth: 320 }}>
                          {a.summary || '—'}
                          <SafeJson value={a.metadata} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination page={page} pages={pages} onChange={setPage} />
        </>
      )}
    </>
  );
}

function SessionsPanel() {
  const { toast } = useStore();
  const { data, loading, error, reload } = useApi('/api/admin/security/sessions');
  const [busy, setBusy] = useState(null);

  async function revoke(s) {
    setBusy(s.id);
    try {
      await api.del(`/api/admin/security/sessions/${s.id}`);
      toast('Session revoked.', 'success');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy(null);
    }
  }
  const items = data?.items || [];

  return (
    <>
      <Notice tone="neutral" icon="info">
        <div>These are the admin and staff sessions that are signed in right now. Revoke any session you do not recognise. Your own current session cannot be revoked here — use Sign out instead.</div>
      </Notice>
      {error ? (
        <ErrorNote error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loader />
      ) : (
        <div className="card table-card" style={{ marginTop: 14 }}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Signed in</th>
                  <th>Expires</th>
                  <th>IP address</th>
                  <th>Device</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="table-empty">
                      No active admin sessions.
                    </td>
                  </tr>
                ) : (
                  items.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <span className="cell-title">{s.name || s.email}</span>
                        <span className="cell-sub">{s.email}</span>
                      </td>
                      <td className="nowrap small">{formatDateTime(s.created_at)}</td>
                      <td className="nowrap small muted">{formatDateTime(s.expires_at)}</td>
                      <td className="mono small">{s.ip || '—'}</td>
                      <td className="small muted" style={{ maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={s.user_agent || ''}>
                        {s.user_agent || '—'}
                      </td>
                      <td className="actions">
                        {s.current ? (
                          <span className="badge badge-info">This session</span>
                        ) : (
                          <button type="button" className="btn btn-sm btn-outline-danger" disabled={busy === s.id} onClick={() => revoke(s)}>
                            {busy === s.id ? 'Revoking…' : 'Revoke'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

function ErrorsPanel() {
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useApi(`/api/admin/security/error-logs${qs({ page, limit: 40 })}`);
  const items = data?.items || [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (data?.limit || 40)));

  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (loading && !data) return <Loader />;
  return (
    <>
      <Notice tone="neutral" icon="info">
        <div>Server-side errors recorded by the application. Stack traces stay on the server; this page shows the safe summary to help you describe the problem.</div>
      </Notice>
      <div className="card table-card" style={{ marginTop: 14 }}>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>Level</th>
                <th>Message</th>
                <th>Context</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={4} className="table-empty">
                    No errors recorded. Everything is running smoothly.
                  </td>
                </tr>
              ) : (
                items.map((e) => (
                  <tr key={e.id}>
                    <td className="nowrap small muted">{formatDateTime(e.created_at)}</td>
                    <td>
                      <StatusBadge status={e.level} />
                    </td>
                    <td className="small" style={{ maxWidth: 380 }}>
                      {e.message || e.error || e.msg || '—'}
                      {e.route ? <span className="cell-sub mono">{e.route}</span> : null}
                    </td>
                    <td className="small muted" style={{ maxWidth: 280 }}>
                      <SafeJson value={e.context || e.meta || e.details} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <Pagination page={page} pages={pages} onChange={setPage} />
    </>
  );
}

function PasswordPanel() {
  const { toast } = useStore();
  const [form, setForm] = useState({ current_password: '', new_password: '', confirm: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError(null);
    if (form.new_password !== form.confirm) {
      setError({ message: 'The new passwords do not match.' });
      return;
    }
    setBusy(true);
    try {
      const res = await api.post('/api/admin/profile/password', { current_password: form.current_password, new_password: form.new_password });
      toast(res.message || 'Password updated.', 'success');
      setForm({ current_password: '', new_password: '', confirm: '' });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card card-pad stack" style={{ maxWidth: 560 }} onSubmit={submit} noValidate>
      <div>
        <h2 className="card-title">Change your admin password</h2>
        <p className="small muted" style={{ marginTop: 4 }}>
          Use at least 10 characters with a letter and a number. Other sessions for your account are signed out.
        </p>
      </div>
      {error && <ErrorNote error={error} />}
      <Field label="Current password">
        <input className="input" type="password" autoComplete="current-password" value={form.current_password} onChange={(e) => setForm((f) => ({ ...f, current_password: e.target.value }))} required />
      </Field>
      <Field label="New password">
        <input className="input" type="password" autoComplete="new-password" value={form.new_password} onChange={(e) => setForm((f) => ({ ...f, new_password: e.target.value }))} required />
      </Field>
      <Field label="Confirm new password">
        <input className="input" type="password" autoComplete="new-password" value={form.confirm} onChange={(e) => setForm((f) => ({ ...f, confirm: e.target.value }))} required />
      </Field>
      <div>
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Updating…' : 'Update password'}
        </button>
      </div>
    </form>
  );
}

export { Link };
