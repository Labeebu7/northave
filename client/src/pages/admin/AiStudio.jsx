import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../../lib/api.js';
import { useApi, useDocumentTitle, useStore } from '../../lib/store.jsx';
import { ErrorNote, Field, Loader, Notice, PageHead, StatusBadge, Tabs } from '../../components/UI.jsx';
import { Icon } from '../../components/Icons.jsx';
import { centsToDollars, dollarsToCents, formatDateTime, humanize } from '../../lib/format.js';

function AiUnavailable({ result }) {
  if (!result) return null;
  const message = result.reason || result.error || 'The AI provider is not available right now.';
  return (
    <Notice tone="warn" icon="info">
      <div>
        <strong>AI is not available:</strong> {message}
        {result.missing?.length ? (
          <div className="small" style={{ marginTop: 4 }}>
            Missing configuration: {result.missing.join(', ')}
          </div>
        ) : null}
      </div>
    </Notice>
  );
}

function JsonResult({ result }) {
  if (!result) return null;
  return (
    <details>
      <summary className="small muted" style={{ cursor: 'pointer' }}>
        Technical details
      </summary>
      <pre className="code-block" style={{ marginTop: 8, overflowX: 'auto' }}>
        {JSON.stringify(result, null, 2)}
      </pre>
    </details>
  );
}

export default function AiStudio() {
  useDocumentTitle('AI studio');
  const { toast, formatBase } = useStore();
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState(searchParams.get('ticket') ? 'support' : 'brief');
  const { data: statusData, loading, error, reload } = useApi('/api/admin/ai/status');
  const logs = useApi('/api/admin/ai/logs');
  const products = useApi('/api/admin/products?limit=100');
  const pages = useApi('/api/admin/pages');
  const tickets = useApi('/api/admin/tickets?limit=100');

  if (loading && !statusData) return <Loader label="Checking AI systems…" />;
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  const status = statusData.status || {};
  const sources = statusData.sources || [];
  const features = statusData.features || [];
  const productList = products.data?.items || [];
  const pageList = pages.data?.items || [];
  const ticketList = tickets.data?.items || [];
  const logList = logs.data?.items || [];
  const available = !!status.available;

  return (
    <>
      <PageHead
        title="AI studio"
        subtitle="Assistants that draft content, SEO text, support replies and research from your real product data. AI never publishes or sends anything on its own — you review every result first."
        actions={
          <>
            <span className={`badge ${available ? 'badge-success' : 'badge-warn'}`}>{available ? 'AI provider connected' : 'AI not configured'}</span>
            <Link to="/admin/settings" className="btn btn-sm btn-outline">
              AI settings
            </Link>
          </>
        }
      />

      <div className="detail-grid" style={{ marginBottom: 22 }}>
        <div className="card card-pad stack-sm">
          <h2 className="card-title">Provider status</h2>
          <dl className="kv">
            <dt>Available</dt>
            <dd>{available ? 'Yes' : 'No'}</dd>
            <dt>Provider</dt>
            <dd>{status.provider || 'none'}</dd>
            <dt>Model</dt>
            <dd className="mono small">{status.model || '—'}</dd>
            <dt>Missing configuration</dt>
            <dd>{status.missing?.length ? status.missing.join(', ') : 'None'}</dd>
          </dl>
          {!available && (
            <Notice tone="warn" icon="info">
              <div>
                AI drafting is not configured yet. Add <span className="mono">AI_API_KEY</span> (and optionally <span className="mono">AI_BASE_URL</span> and <span className="mono">AI_MODEL</span>) to the server environment variables. Then enable AI in Settings → AI. Until then every request returns an honest “not available” message and is logged below.
              </div>
            </Notice>
          )}
        </div>
        <div className="card card-pad stack-sm">
          <h2 className="card-title">What each tool does</h2>
          <ul className="small muted" style={{ listStyle: 'disc', paddingLeft: 20, lineHeight: 1.7 }}>
            {features.map((f) => (
              <li key={f.key}>
                <strong>{f.label}</strong> — {f.description}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <Tabs
        tabs={[
          { value: 'brief', label: 'Business brief' },
          { value: 'content', label: 'Product content' },
          { value: 'seo', label: 'SEO assistant' },
          { value: 'support', label: 'Support drafts' },
          { value: 'research', label: 'Product research' },
          { value: 'logs', label: 'Request log', count: logList.length },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'brief' && <BriefPanel formatBase={formatBase} />}
      {tab === 'content' && <ContentPanel products={productList} onDone={logs.reload} />}
      {tab === 'seo' && <SeoPanel products={productList} pages={pageList} onDone={logs.reload} />}
      {tab === 'support' && <SupportPanel tickets={ticketList} initialTicket={searchParams.get('ticket') || ''} onDone={logs.reload} />}
      {tab === 'research' && <ResearchPanel sources={sources} formatBase={formatBase} onDone={logs.reload} />}
      {tab === 'logs' && (
        <div className="card table-card">
          <div className="card-head">
            <div>
              <h2>AI request log</h2>
              <div className="card-sub">Every AI request, including blocked ones, is recorded. No secrets or full prompts are stored.</div>
            </div>
            <button type="button" className="btn btn-sm btn-outline" onClick={logs.reload}>
              Refresh
            </button>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Feature</th>
                  <th>Status</th>
                  <th>Model</th>
                  <th>Error / note</th>
                </tr>
              </thead>
              <tbody>
                {logList.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="table-empty">
                      No AI requests yet.
                    </td>
                  </tr>
                ) : (
                  logList.map((l) => (
                    <tr key={l.id}>
                      <td className="nowrap small">{formatDateTime(l.created_at)}</td>
                      <td>{humanize(l.feature || '—')}</td>
                      <td>
                        <StatusBadge status={l.status || (l.ok ? 'ok' : 'failed')} />
                      </td>
                      <td className="mono small">{l.model || '—'}</td>
                      <td className="small muted">{l.error || l.note || (l.latency_ms ? `${l.latency_ms} ms` : '—')}</td>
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

function BriefPanel({ formatBase }) {
  const [days, setDays] = useState(30);
  const summary = useApi(`/api/admin/ai/bi-summary?days=${days}`);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const s = summary.data;

  async function run() {
    setBusy(true);
    setResult(null);
    try {
      setResult(await api.post('/api/admin/ai/business-brief', { days }));
    } catch (err) {
      setResult({ ok: false, available: true, error: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="detail-grid">
      <div className="card card-pad stack">
        <div className="between">
          <h2 className="card-title">Your numbers (deterministic, from the database)</h2>
          <select className="select" style={{ width: 'auto', padding: '6px 10px' }} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
            <option value={365}>Last 12 months</option>
          </select>
        </div>
        {s ? (
          <div className="stat-grid" style={{ marginBottom: 0 }}>
            <div className="stat">
              <div className="stat-label">Paid orders</div>
              <div className="stat-value">{s.orders}</div>
              <div className="stat-hint">Gross {formatBase(s.gross_revenue_cents)}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Net revenue</div>
              <div className="stat-value">{formatBase(s.net_revenue_cents)}</div>
              <div className="stat-hint">Refunds {formatBase(s.refunded_cents)}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Average order</div>
              <div className="stat-value">{formatBase(s.average_order_value_cents)}</div>
              <div className="stat-hint">Conversion {s.conversion_rate_percent}%</div>
            </div>
            <div className="stat">
              <div className="stat-label">Est. gross margin</div>
              <div className="stat-value">{formatBase(s.estimated_gross_margin_cents)}</div>
              <div className="stat-hint">COGS {formatBase(s.estimated_cogs_cents)}</div>
            </div>
          </div>
        ) : (
          <p className="muted small">Loading numbers…</p>
        )}
        {s && (
          <div className="grid-2">
            <div>
              <div className="field-label" style={{ marginBottom: 8 }}>
                Top products
              </div>
              {(s.top_products || []).length === 0 ? (
                <p className="muted small">No product sales in this period.</p>
              ) : (
                <ul className="small" style={{ lineHeight: 1.8 }}>
                  {s.top_products.map((p) => (
                    <li key={p.product_id}>
                      {p.name} — {p.units} units · {formatBase(p.revenue)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <div className="field-label" style={{ marginBottom: 8 }}>
                Watch list
              </div>
              <ul className="small" style={{ lineHeight: 1.8 }}>
                <li>Low stock products: {(s.low_stock || []).length}</li>
                <li>Open cases: {s.open_cases}</li>
                <li>High-risk orders: {s.high_risk_orders}</li>
              </ul>
            </div>
          </div>
        )}
        <p className="small muted">{s?.source || 'Database records only.'}</p>
      </div>

      <div className="card card-pad stack">
        <h2 className="card-title">Written brief</h2>
        <p className="small muted">Ask the AI to summarise these numbers in a short brief for you. It only sees the numbers on the left. If AI is not configured, the numbers above remain fully available.</p>
        <div>
          <button type="button" className="btn" onClick={run} disabled={busy}>
            <Icon name="sparkle" size={16} /> {busy ? 'Writing…' : 'Generate business brief'}
          </button>
        </div>
        {result && !result.ok && <AiUnavailable result={result} />}
        {result?.ok && (
          <>
            <div className="ai-answer">{result.brief}</div>
            <p className="small muted">Model: {result.model}. Always check figures against the numbers on the left.</p>
          </>
        )}
      </div>
    </div>
  );
}

function ContentPanel({ products, onDone }) {
  const { toast } = useStore();
  const [productId, setProductId] = useState('');
  const [tone, setTone] = useState('considered');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  useEffect(() => {
    if (!productId && products.length) setProductId(String(products[0].id));
  }, [products, productId]);

  async function run(e) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      setResult(await api.post('/api/admin/ai/content', { product_id: Number(productId), tone }));
    } catch (err) {
      setResult({ ok: false, available: true, error: errorMessage(err) });
    } finally {
      setBusy(false);
      onDone();
    }
  }
  async function apply() {
    if (!result?.ok) return;
    setApplying(true);
    try {
      await api.put(`/api/admin/products/${productId}`, {
        subtitle: result.content.subtitle,
        description: result.content.description,
        seo_title: result.content.seo_title,
        seo_description: result.content.seo_description,
        tags: result.content.tags,
      });
      toast('Draft applied to the product.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="detail-grid">
      <form className="card card-pad stack" onSubmit={run}>
        <h2 className="card-title">Draft product content</h2>
        <p className="small muted">Uses only the facts stored on the product record. Missing facts are written around, not invented.</p>
        <Field label="Product">
          <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)} required>
            {products.length === 0 && <option value="">No products yet</option>}
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.sku})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tone">
          <select className="select" value={tone} onChange={(e) => setTone(e.target.value)}>
            <option value="considered">Considered</option>
            <option value="warm">Warm</option>
            <option value="premium">Premium</option>
            <option value="technical">Technical</option>
            <option value="playful">Playful</option>
          </select>
        </Field>
        <div>
          <button type="submit" className="btn" disabled={busy || !productId}>
            <Icon name="sparkle" size={16} /> {busy ? 'Drafting…' : 'Generate draft'}
          </button>
        </div>
        <p className="small muted">Nothing is saved until you press “Apply to product”. Review and edit afterwards in the product editor.</p>
      </form>

      <div className="card card-pad stack">
        <h2 className="card-title">Draft</h2>
        {!result && <p className="muted small">Choose a product and generate a draft. The result appears here.</p>}
        {result && !result.ok && <AiUnavailable result={result} />}
        {result?.ok && (
          <>
            <dl className="kv">
              <dt>Subtitle</dt>
              <dd>{result.content.subtitle}</dd>
              <dt>SEO title</dt>
              <dd>{result.content.seo_title}</dd>
              <dt>SEO description</dt>
              <dd>{result.content.seo_description}</dd>
              <dt>Tags</dt>
              <dd>{result.content.tags.join(', ')}</dd>
            </dl>
            <div>
              <div className="field-label" style={{ marginBottom: 6 }}>
                Description
              </div>
              <div className="ai-answer">{result.content.description}</div>
            </div>
            <div className="row">
              <button type="button" className="btn" onClick={apply} disabled={applying}>
                {applying ? 'Applying…' : 'Apply to product'}
              </button>
              <Link to={`/admin/products/${productId}`} className="btn btn-outline">
                Open product editor
              </Link>
            </div>
            <p className="small muted">Model: {result.model}. AI generated text can be wrong — check facts before you publish.</p>
          </>
        )}
      </div>
    </div>
  );
}

function SeoPanel({ products, pages, onDone }) {
  const { toast } = useStore();
  const [entity, setEntity] = useState('product');
  const [productId, setProductId] = useState('');
  const [pageId, setPageId] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  useEffect(() => {
    if (!productId && products.length) setProductId(String(products[0].id));
    if (!pageId && pages.length) setPageId(String(pages[0].id));
  }, [products, pages, productId, pageId]);

  async function run(e) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const body = entity === 'product' ? { product_id: Number(productId) } : { page_id: Number(pageId) };
      setResult(await api.post('/api/admin/ai/seo', body));
    } catch (err) {
      setResult({ ok: false, available: true, error: errorMessage(err) });
    } finally {
      setBusy(false);
      onDone();
    }
  }
  async function apply() {
    if (!result?.ok) return;
    setApplying(true);
    try {
      const body = { seo_title: result.content.seo_title, seo_description: result.content.seo_description };
      if (entity === 'product') await api.put(`/api/admin/products/${productId}`, body);
      else await api.put(`/api/admin/pages/${pageId}`, body);
      toast('SEO suggestions applied.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="detail-grid">
      <form className="card card-pad stack" onSubmit={run}>
        <h2 className="card-title">SEO suggestions</h2>
        <p className="small muted">Suggests a search title, meta description and keywords based only on the content you already have.</p>
        <Field label="Apply to">
          <select className="select" value={entity} onChange={(e) => setEntity(e.target.value)}>
            <option value="product">A product</option>
            <option value="page">A page</option>
          </select>
        </Field>
        {entity === 'product' ? (
          <Field label="Product">
            <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)}>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Field label="Page">
            <select className="select" value={pageId} onChange={(e) => setPageId(e.target.value)}>
              {pages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} (/pages/{p.slug})
                </option>
              ))}
            </select>
          </Field>
        )}
        <div>
          <button type="submit" className="btn" disabled={busy || (entity === 'product' ? !productId : !pageId)}>
            <Icon name="sparkle" size={16} /> {busy ? 'Thinking…' : 'Suggest SEO text'}
          </button>
        </div>
      </form>
      <div className="card card-pad stack">
        <h2 className="card-title">Suggestions</h2>
        {!result && <p className="muted small">Suggestions appear here.</p>}
        {result && !result.ok && <AiUnavailable result={result} />}
        {result?.ok && (
          <>
            <dl className="kv">
              <dt>SEO title</dt>
              <dd>
                {result.content.seo_title} <span className="muted small">({result.content.seo_title.length}/70)</span>
              </dd>
              <dt>Meta description</dt>
              <dd>
                {result.content.seo_description} <span className="muted small">({result.content.seo_description.length}/160)</span>
              </dd>
              <dt>Keywords</dt>
              <dd>{result.content.keywords.join(', ') || '—'}</dd>
            </dl>
            <div>
              <button type="button" className="btn" onClick={apply} disabled={applying}>
                {applying ? 'Applying…' : 'Apply to ' + entity}
              </button>
            </div>
            <p className="small muted">Model: {result.model}.</p>
          </>
        )}
      </div>
    </div>
  );
}

function SupportPanel({ tickets, initialTicket, onDone }) {
  const { toast } = useStore();
  const [ticketId, setTicketId] = useState(initialTicket || '');
  const [result, setResult] = useState(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(e) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    setDraft('');
    try {
      const res = await api.post('/api/admin/ai/support-reply', { ticket_id: Number(ticketId) });
      setResult(res);
      if (res.ok) setDraft(res.draft || '');
    } catch (err) {
      setResult({ ok: false, available: true, error: errorMessage(err) });
    } finally {
      setBusy(false);
      onDone();
    }
  }

  return (
    <div className="detail-grid">
      <form className="card card-pad stack" onSubmit={run}>
        <h2 className="card-title">Draft a support reply</h2>
        <p className="small muted">The AI reads the ticket conversation and your published return, shipping and privacy policies. The draft is never sent automatically.</p>
        <Field label="Ticket">
          <select className="select" value={ticketId} onChange={(e) => setTicketId(e.target.value)} required>
            <option value="">Choose a ticket…</option>
            {tickets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.ticket_number} — {t.subject} ({t.status})
              </option>
            ))}
          </select>
        </Field>
        <div className="row">
          <button type="submit" className="btn" disabled={busy || !ticketId}>
            <Icon name="sparkle" size={16} /> {busy ? 'Drafting…' : 'Draft reply'}
          </button>
          {ticketId && (
            <Link to={`/admin/tickets/${ticketId}`} className="btn btn-outline">
              Open ticket
            </Link>
          )}
        </div>
      </form>
      <div className="card card-pad stack">
        <h2 className="card-title">Draft reply</h2>
        {!result && <p className="muted small">Choose a ticket and generate a draft. Review and edit it before you send it from the ticket page.</p>}
        {result && !result.ok && <AiUnavailable result={result} />}
        {result?.ok && (
          <>
            <Field label="Editable draft (nothing is sent from this page)">
              <textarea className="textarea" rows={9} value={draft} onChange={(e) => setDraft(e.target.value)} />
            </Field>
            <div className="row">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  navigator.clipboard?.writeText(draft).then(
                    () => toast('Draft copied. Paste it into the ticket reply.', 'success'),
                    () => toast('Could not copy automatically. Select the text and copy it.', 'info'),
                  );
                }}
              >
                Copy draft
              </button>
              <Link to={`/admin/tickets/${ticketId}`} className="btn">
                Open ticket to send
              </Link>
            </div>
            <p className="small muted">{result.note || 'Draft only. Review and edit before sending.'} Model: {result.model}.</p>
          </>
        )}
      </div>
    </div>
  );
}

function ResearchPanel({ sources, formatBase, onDone }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState([]);
  const [asking, setAsking] = useState('');
  const [cost, setCost] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [score, setScore] = useState(null);
  const [scoreBusy, setScoreBusy] = useState(false);
  const [margin, setMargin] = useState('40');

  function toggle(slug) {
    setSelected((s) => (s.includes(slug) ? s.filter((x) => x !== slug) : [...s, slug]));
  }

  async function run(e) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    setScore(null);
    try {
      const res = await api.post('/api/admin/ai/research', {
        query: query.trim(),
        source_slugs: selected,
        asking_price_cents: asking ? dollarsToCents(asking) : null,
        unit_cost_cents: cost ? dollarsToCents(cost) : null,
      });
      setResult(res);
    } catch (err) {
      setResult({ ok: false, available: true, reason: errorMessage(err) });
    } finally {
      setBusy(false);
      onDone();
    }
  }

  async function runScore() {
    if (!result?.stats) return;
    setScoreBusy(true);
    setScore(null);
    try {
      setScore(await api.post('/api/admin/ai/score', { asking_price_cents: dollarsToCents(asking), unit_cost_cents: dollarsToCents(cost || '0'), target_margin_percent: Number(margin) || 40, stats: result.stats }));
    } catch (err) {
      setScore({ ok: false, reason: errorMessage(err) });
    } finally {
      setScoreBusy(false);
    }
  }

  const configured = sources.filter((s) => s.provider?.status === 'configured' || s.provider?.configured).length;

  return (
    <div className="stack">
      <Notice tone="neutral" icon="info">
        <div>
          Research pulls live listings from external marketplaces through their official APIs. It works only for sources with credentials configured on the server. With no provider connected, research honestly reports “unavailable” — it never invents market data. {configured} of {sources.length} source(s) configured.
        </div>
      </Notice>

      <div className="grid-3">
        {sources.map((s) => {
          const st = s.provider || {};
          const isConfigured = st.status === 'configured' || st.configured;
          return (
            <div className="source-card" key={s.slug}>
              <h4>
                {s.name}
                <span className={`badge ${isConfigured ? 'badge-success' : 'badge-warn'}`}>{isConfigured ? 'Configured' : 'Awaiting API key'}</span>
              </h4>
              <p className="small muted">{s.notes || s.description || s.best_for || ''}</p>
              {s.api_available && <div className="small">Access: {s.api_available}</div>}
              {s.cost_note && <div className="small muted">Cost: {s.cost_note}</div>}
              {st.missing_env?.length > 0 && <div className="small mono muted">Needs: {st.missing_env.join(', ')}</div>}
            </div>
          );
        })}
        {sources.length === 0 && <p className="muted small">No research sources are listed.</p>}
      </div>

      <div className="detail-grid">
        <form className="card card-pad stack" onSubmit={run}>
          <h2 className="card-title">Search live listings</h2>
          <Field label="Product or keyword">
            <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. waxed canvas weekender bag" required minLength={2} />
          </Field>
          <div>
            <div className="field-label" style={{ marginBottom: 8 }}>
              Sources (leave empty to use every configured source)
            </div>
            <div className="row">
              {sources.map((s) => (
                <label key={s.slug} className="checkbox" style={{ border: '1px solid var(--line)', borderRadius: 999, padding: '5px 12px' }}>
                  <input type="checkbox" checked={selected.includes(s.slug)} onChange={() => toggle(s.slug)} />
                  <span>{s.name}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="form-grid">
            <Field label="Your asking price (USD, optional)">
              <input className="input" type="number" min="0.01" step="0.01" value={asking} onChange={(e) => setAsking(e.target.value)} />
            </Field>
            <Field label="Your unit cost (USD, optional)">
              <input className="input" type="number" min="0" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} />
            </Field>
          </div>
          <div>
            <button type="submit" className="btn" disabled={busy || query.trim().length < 2}>
              <Icon name="search" size={16} /> {busy ? 'Searching…' : 'Run research'}
            </button>
          </div>
          <p className="small muted">Each source needs its own environment variables (for example EBAY_CLIENT_ID and EBAY_CLIENT_SECRET, SERPAPI_KEY, KEEPA_API_KEY, DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD). See the documentation for details.</p>
        </form>

        <div className="stack">
          {result && (
            <div className="card card-pad stack-sm">
              <h2 className="card-title">Research result</h2>
              {!result.ok && (
                <Notice tone={result.available ? 'warn' : 'neutral'} icon="info">
                  <div>
                    {result.reason || 'No results.'}
                    {Array.isArray(result.sources) && result.sources.length > 0 && (
                      <ul className="small" style={{ marginTop: 8, listStyle: 'disc', paddingLeft: 18 }}>
                        {result.sources.map((s, i) => (
                          <li key={s.slug || s.source || i}>
                            {s.name || s.slug || s.source || 'Source'}: {s.status || s.message || (s.ok ? 'ok' : 'unavailable')}
                            {s.missing_env?.length ? ` (needs ${s.missing_env.join(', ')})` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </Notice>
              )}
              {result.ok && result.stats && (
                <>
                  <div className="stat-grid" style={{ marginBottom: 0 }}>
                    <div className="stat">
                      <div className="stat-label">Listings found</div>
                      <div className="stat-value">{result.stats.count}</div>
                    </div>
                    <div className="stat">
                      <div className="stat-label">Median price</div>
                      <div className="stat-value">{formatBase(result.stats.median_price_cents, result.stats.currency || 'USD')}</div>
                    </div>
                    <div className="stat">
                      <div className="stat-label">Lowest</div>
                      <div className="stat-value">{formatBase(result.stats.min_price_cents, result.stats.currency || 'USD')}</div>
                    </div>
                    <div className="stat">
                      <div className="stat-label">Highest</div>
                      <div className="stat-value">{formatBase(result.stats.max_price_cents, result.stats.currency || 'USD')}</div>
                    </div>
                  </div>
                  {Array.isArray(result.observations) && result.observations.length > 0 && (
                    <div className="table-wrap" style={{ maxHeight: 320, overflowY: 'auto', border: '1px solid var(--line)' }}>
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Title</th>
                            <th>Source</th>
                            <th className="num">Price</th>
                          </tr>
                        </thead>
                        <tbody>
                          {result.observations.map((o, i) => {
                            const priceCents = o.price_cents ?? (o.price !== undefined ? Math.round(Number(o.price) * 100) : null);
                            return (
                              <tr key={o.id || o.url || i}>
                                <td className="small">
                                  {o.url ? (
                                    <a href={o.url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>
                                      {o.title || o.name || o.url}
                                    </a>
                                  ) : (
                                    o.title || o.name || '—'
                                  )}
                                </td>
                                <td className="small muted">{o.source || o.source_name || o.provider || '—'}</td>
                                <td className="num">{priceCents !== null ? formatBase(priceCents, o.currency || 'USD') : '—'}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
              {result.observations?.length > 0 && !result.ok && (
                <JsonResult result={{ observations: result.observations, stats: result.stats }} />
              )}
              <JsonResult result={result} />
            </div>
          )}

          <div className="card card-pad stack-sm">
            <h2 className="card-title">Score a product candidate</h2>
            <p className="small muted">Deterministic scoring from verified market statistics, your asking price, unit cost and target margin. No AI is needed for this step.</p>
            {!result?.stats ? (
              <p className="small muted">Run research first. Scoring needs verified observations (or paste stats through the API).</p>
            ) : (
              <>
                <div className="form-grid">
                  <Field label="Target margin (%)">
                    <input className="input" type="number" min="1" max="95" value={margin} onChange={(e) => setMargin(e.target.value)} />
                  </Field>
                  <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 2 }}>
                    <button type="button" className="btn btn-outline btn-sm" onClick={runScore} disabled={scoreBusy || !asking}>
                      {scoreBusy ? 'Scoring…' : 'Score candidate'}
                    </button>
                  </div>
                </div>
                {!asking && <p className="small muted">Enter your asking price above to enable scoring.</p>}
                {score && (
                  <div className="stack-sm">
                    {score.ok ? (
                      <>
                        <div className="row">
                          {Object.entries(score)
                            .filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
                            .map(([k, v]) => (
                              <span key={k} className="badge badge-info">
                                {humanize(k)}: {typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'number' && k.includes('cents') ? formatBase(v) : typeof v === 'number' && k.includes('percent') ? `${v}%` : String(v)}
                              </span>
                            ))}
                        </div>
                        {Array.isArray(score.reasons) && (
                          <ul className="small" style={{ listStyle: 'disc', paddingLeft: 20, lineHeight: 1.7 }}>
                            {score.reasons.map((r, i) => (
                              <li key={i}>{typeof r === 'string' ? r : JSON.stringify(r)}</li>
                            ))}
                          </ul>
                        )}
                        {Array.isArray(score.notes) && (
                          <ul className="small muted" style={{ listStyle: 'disc', paddingLeft: 20, lineHeight: 1.7 }}>
                            {score.notes.map((r, i) => (
                              <li key={i}>{String(r)}</li>
                            ))}
                          </ul>
                        )}
                        <JsonResult result={score} />
                      </>
                    ) : (
                      <Notice tone="warn">{score.reason || 'Could not score this candidate.'}</Notice>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export { centsToDollars };
