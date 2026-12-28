import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, detailsOf, errorMessage, qs, uploadImage } from '../../lib/api.js';
import { useApi, useDocumentTitle, useStore } from '../../lib/store.jsx';
import { DangerButton, Empty, ErrorNote, Field, Loader, Modal, Notice, PageHead, Pagination, StatusBadge } from '../../components/UI.jsx';
import { Icon } from '../../components/Icons.jsx';
import { centsToDollars, dollarsToCents, formatDate, formatDateTime } from '../../lib/format.js';

function useDebounced(value, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/* ----------------------------- products list ----------------------------- */

export function Products() {
  useDocumentTitle('Products');
  const { formatBase } = useStore();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [lowStock, setLowStock] = useState(false);
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const { data, loading, error, reload } = useApi(`/api/admin/products${qs({ q, status, low_stock: lowStock ? 1 : '', page, limit: 20 })}`);
  const categories = useApi('/api/admin/categories');
  const [catId, setCatId] = useState('');

  useEffect(() => {
    setPage(1);
  }, [q, status, lowStock]);

  const items = (data?.items || []).filter((p) => !catId || String(p.category_id) === String(catId));
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (data?.limit || 20)));

  async function remove(p) {
    try {
      const res = await api.del(`/api/admin/products/${p.id}`);
      if (res.archived) window.alert(res.message);
      reload();
    } catch (err) {
      window.alert(errorMessage(err));
    }
  }

  return (
    <>
      <PageHead
        title="Products"
        subtitle="Your catalogue: prices, stock, status and SEO. Stock changes are tracked as inventory movements."
        actions={
          <Link to="/admin/products/new" className="btn btn-sm">
            <Icon name="plus" size={15} /> New product
          </Link>
        }
      />
      <div className="toolbar">
        <div className="toolbar-group">
          <input className="input" type="search" placeholder="Search name, SKU or slug" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search products" />
          <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </select>
          <select className="select" value={catId} onChange={(e) => setCatId(e.target.value)} aria-label="Filter by category">
            <option value="">All categories</option>
            {(categories.data?.items || []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <label className="checkbox" style={{ padding: '0 6px' }}>
            <input type="checkbox" checked={lowStock} onChange={(e) => setLowStock(e.target.checked)} />
            <span>Low stock only</span>
          </label>
        </div>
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
                    <th>Product</th>
                    <th>Category</th>
                    <th className="num">Price</th>
                    <th className="num">Stock</th>
                    <th>Status</th>
                    <th>Updated</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {loading && !data ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        Loading products…
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        No products match these filters.
                      </td>
                    </tr>
                  ) : (
                    items.map((p) => {
                      const available = Math.max(0, p.stock - p.reserved);
                      const low = available <= (p.low_stock_threshold ?? 5);
                      return (
                        <tr key={p.id}>
                          <td>
                            <div className="cell-main">
                              <img className="table-thumb" src={p.image_url || '/images/hero.jpg'} alt="" />
                              <div>
                                <Link to={`/admin/products/${p.id}`} className="cell-title">
                                  {p.name}
                                </Link>
                                <span className="cell-sub mono">{p.sku}</span>
                              </div>
                            </div>
                          </td>
                          <td>{p.category_name || <span className="muted">—</span>}</td>
                          <td className="num">{formatBase(p.price_cents)}</td>
                          <td className="num">
                            <span style={low ? { color: 'var(--danger)', fontWeight: 700 } : undefined}>{available}</span>
                            <span className="cell-sub">
                              {p.stock} on hand{p.reserved ? ` · ${p.reserved} reserved` : ''}
                            </span>
                          </td>
                          <td>
                            <StatusBadge status={p.status} />
                          </td>
                          <td className="nowrap small muted">{formatDate(p.updated_at)}</td>
                          <td className="actions">
                            <Link to={`/admin/products/${p.id}`} className="btn btn-sm btn-outline">
                              Edit
                            </Link>{' '}
                            <DangerButton confirmText={`Delete "${p.name}"? Products with orders are archived instead.`} onConfirm={() => remove(p)}>
                              Delete
                            </DangerButton>
                          </td>
                        </tr>
                      );
                    })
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

/* ----------------------------- product editor ----------------------------- */

const EMPTY_PRODUCT = {
  name: '',
  slug: '',
  subtitle: '',
  description: '',
  category_id: '',
  supplier_id: '',
  supplier_sku: '',
  status: 'draft',
  sku: '',
  price: '',
  compare_at: '',
  cost: '',
  stock: '0',
  low_stock_threshold: '',
  weight_grams: '0',
  image_url: '',
  images: [],
  tags: '',
  is_featured: false,
  requires_shipping: true,
  is_restricted: false,
  seo_title: '',
  seo_description: '',
};

export function ProductEdit() {
  const { id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const { toast, formatBase } = useStore();
  const categories = useApi('/api/admin/categories');
  const suppliers = useApi('/api/admin/suppliers');
  const existing = useApi(isNew ? null : `/api/admin/products/${id}`);
  const [form, setForm] = useState(EMPTY_PRODUCT);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [imageInput, setImageInput] = useState('');
  const [uploading, setUploading] = useState(false);
  const [adjust, setAdjust] = useState({ delta: '', note: '' });
  const [adjustBusy, setAdjustBusy] = useState(false);
  useDocumentTitle(isNew ? 'New product' : form.name || 'Product');

  useEffect(() => {
    if (isNew) {
      setForm(EMPTY_PRODUCT);
      setLoaded(true);
      return;
    }
    if (existing.data?.product && !loaded) {
      const p = existing.data.product;
      setForm({
        name: p.name || '',
        slug: p.slug || '',
        subtitle: p.subtitle || '',
        description: p.description || '',
        category_id: p.category_id || '',
        supplier_id: p.supplier_id || '',
        supplier_sku: p.supplier_sku || '',
        status: p.status || 'draft',
        sku: p.sku || '',
        price: centsToDollars(p.price_cents),
        compare_at: p.compare_at_cents ? centsToDollars(p.compare_at_cents) : '',
        cost: centsToDollars(p.cost_cents || 0),
        stock: String(p.stock),
        low_stock_threshold: p.low_stock_threshold ?? '',
        weight_grams: String(p.weight_grams || 0),
        image_url: p.image_url || '',
        images: Array.isArray(p.images) ? p.images : [],
        tags: (p.tags || []).join(', '),
        is_featured: !!p.is_featured,
        requires_shipping: !!p.requires_shipping,
        is_restricted: !!p.is_restricted,
        seo_title: p.seo_title || '',
        seo_description: p.seo_description || '',
      });
      setLoaded(true);
    }
  }, [existing.data, isNew, loaded]);

  if (!isNew && existing.error) {
    return (
      <>
        <Link to="/admin/products" className="back-link">
          <Icon name="arrow-left" size={16} /> Products
        </Link>
        <ErrorNote error={existing.error} onRetry={existing.reload} />
      </>
    );
  }
  if (!isNew && (!loaded || existing.loading) && !existing.data) return <Loader label="Loading product…" />;

  const product = existing.data?.product;
  const movements = existing.data?.movements || [];
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const fe = (key) => (fieldErrors[key] ? String(fieldErrors[key]) : '');

  async function save(e) {
    e?.preventDefault?.();
    setError(null);
    setFieldErrors({});
    setBusy(true);
    const payload = {
      name: form.name.trim(),
      slug: form.slug.trim(),
      subtitle: form.subtitle.trim(),
      description: form.description,
      category_id: form.category_id ? Number(form.category_id) : null,
      supplier_id: form.supplier_id ? Number(form.supplier_id) : null,
      supplier_sku: form.supplier_sku.trim(),
      status: form.status,
      sku: form.sku.trim(),
      price_cents: dollarsToCents(form.price),
      compare_at_cents: form.compare_at ? dollarsToCents(form.compare_at) : null,
      cost_cents: dollarsToCents(form.cost || '0'),
      low_stock_threshold: form.low_stock_threshold === '' ? null : Number(form.low_stock_threshold),
      weight_grams: Number(form.weight_grams || 0),
      image_url: form.image_url.trim(),
      images: form.images,
      tags: form.tags
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean),
      is_featured: form.is_featured,
      requires_shipping: form.requires_shipping,
      is_restricted: form.is_restricted,
      seo_title: form.seo_title.trim(),
      seo_description: form.seo_description.trim(),
    };
    if (isNew) payload.stock = Number(form.stock || 0);
    try {
      const res = isNew ? await api.post('/api/admin/products', payload) : await api.put(`/api/admin/products/${id}`, payload);
      toast(isNew ? 'Product created.' : 'Product saved.', 'success');
      if (isNew) navigate(`/admin/products/${res.product.id}`);
      else existing.reload();
    } catch (err) {
      setError(err);
      setFieldErrors(detailsOf(err));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  }

  async function onUpload(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const res = await uploadImage(file);
      setForm((f) => ({ ...f, images: f.images.includes(res.url) ? f.images : [...f.images, res.url], image_url: f.image_url || res.url }));
      toast('Image uploaded.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setUploading(false);
    }
  }

  function addImageUrl() {
    const url = imageInput.trim();
    if (!url) return;
    if (!(url.startsWith('/images/') || url.startsWith('/uploads/') || /^https:\/\//.test(url))) {
      toast('Use an uploaded image, a /images/ path or an https:// URL.', 'danger');
      return;
    }
    setForm((f) => ({ ...f, images: f.images.includes(url) ? f.images : [...f.images, url], image_url: f.image_url || url }));
    setImageInput('');
  }

  async function adjustStock(e) {
    e.preventDefault();
    const delta = Number(adjust.delta);
    if (!Number.isInteger(delta) || delta === 0) {
      toast('Enter a non-zero whole number (for example 10 or -2).', 'danger');
      return;
    }
    setAdjustBusy(true);
    try {
      const res = await api.post(`/api/admin/products/${id}/adjust-stock`, { delta, note: adjust.note });
      setForm((f) => ({ ...f, stock: String(res.stock) }));
      setAdjust({ delta: '', note: '' });
      toast(`Stock adjusted by ${delta > 0 ? '+' : ''}${delta}. New stock: ${res.stock}.`, 'success');
      existing.reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setAdjustBusy(false);
    }
  }

  async function remove() {
    try {
      const res = await api.del(`/api/admin/products/${id}`);
      toast(res.archived ? res.message : 'Product deleted.', 'info');
      navigate('/admin/products');
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }

  return (
    <>
      <Link to="/admin/products" className="back-link">
        <Icon name="arrow-left" size={16} /> Products
      </Link>
      <PageHead
        title={isNew ? 'New product' : form.name || 'Edit product'}
        subtitle={isNew ? 'Add a piece to your catalogue. You can keep it as a draft until it is ready.' : `SKU ${product?.sku || ''} · ${product?.status || ''}`}
        actions={
          !isNew && (
            <>
              {product?.status === 'active' && (
                <Link to={`/products/${product.slug}`} target="_blank" className="btn btn-sm btn-outline">
                  <Icon name="eye" size={15} /> View on store
                </Link>
              )}
              <DangerButton confirmText="Delete this product? Products referenced by orders are archived instead." onConfirm={remove}>
                Delete
              </DangerButton>
            </>
          )
        }
      />

      {error && (
        <div style={{ marginBottom: 16 }}>
          <ErrorNote error={error} />
        </div>
      )}

      <div>
        <div className="detail-grid">
          <div className="stack">
            <div className="card card-pad stack">
              <h2 className="card-title">Basics</h2>
              <div className="form-grid">
                <Field label="Product name" error={fe('name')} className="span-2">
                  <input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} required />
                </Field>
                <Field label="Subtitle" hint="One short line shown under the name." error={fe('subtitle')}>
                  <input className="input" value={form.subtitle} onChange={(e) => set('subtitle', e.target.value)} />
                </Field>
                <Field label="URL slug" hint="Leave empty to create it from the name." error={fe('slug')}>
                  <input className="input" value={form.slug} onChange={(e) => set('slug', e.target.value)} placeholder="ardent-weekender-bag" />
                </Field>
                <Field label="Description" hint="Plain text. Separate paragraphs with a blank line." error={fe('description')} className="span-2">
                  <textarea className="textarea" rows={8} value={form.description} onChange={(e) => set('description', e.target.value)} />
                </Field>
                <Field label="Tags" hint="Comma separated, e.g. bag, travel, canvas" error={fe('tags')} className="span-2">
                  <input className="input" value={form.tags} onChange={(e) => set('tags', e.target.value)} />
                </Field>
              </div>
            </div>

            <div className="card card-pad stack">
              <h2 className="card-title">Pricing</h2>
              <div className="form-grid form-grid-3">
                <Field label="Price (USD)" error={fe('price_cents')}>
                  <input className="input" type="number" min="0" step="0.01" value={form.price} onChange={(e) => set('price', e.target.value)} required />
                </Field>
                <Field label="Compare-at price (USD)" hint="Optional. Must be higher than the price." error={fe('compare_at_cents')}>
                  <input className="input" type="number" min="0" step="0.01" value={form.compare_at} onChange={(e) => set('compare_at', e.target.value)} />
                </Field>
                <Field label="Unit cost (USD)" hint="Used for margin estimates only." error={fe('cost_cents')}>
                  <input className="input" type="number" min="0" step="0.01" value={form.cost} onChange={(e) => set('cost', e.target.value)} />
                </Field>
              </div>
            </div>

            <div className="card card-pad stack">
              <h2 className="card-title">Images</h2>
              <div className="row">
                <img src={form.image_url || '/images/hero.jpg'} alt="" style={{ width: 96, height: 104, objectFit: 'cover', borderRadius: 12, background: 'var(--paper-2)' }} />
                <div className="stack-sm" style={{ flex: 1, minWidth: 220 }}>
                  <Field label="Main image URL" hint="Use /images/..., /uploads/... or an https:// URL." error={fe('image_url')}>
                    <input className="input" value={form.image_url} onChange={(e) => set('image_url', e.target.value)} />
                  </Field>
                  <div className="row">
                    <label className="btn btn-sm btn-outline" style={{ cursor: 'pointer' }}>
                      <Icon name="upload" size={15} /> {uploading ? 'Uploading…' : 'Upload image'}
                      <input type="file" accept="image/jpeg,image/png,image/webp" onChange={onUpload} style={{ display: 'none' }} disabled={uploading} />
                    </label>
                    <input className="input" style={{ flex: 1, minWidth: 180 }} placeholder="Or paste an image URL" value={imageInput} onChange={(e) => setImageInput(e.target.value)} />
                    <button type="button" className="btn btn-sm btn-outline" onClick={addImageUrl}>
                      Add
                    </button>
                  </div>
                </div>
              </div>
              {form.images.length > 0 && (
                <div className="row">
                  {form.images.map((src) => (
                    <div key={src} style={{ position: 'relative' }}>
                      <img src={src} alt="" style={{ width: 70, height: 76, objectFit: 'cover', borderRadius: 10, border: src === form.image_url ? '2px solid var(--ink)' : '1px solid var(--line)' }} />
                      <button type="button" className="text-btn" style={{ marginTop: 4, display: 'block' }} onClick={() => setForm((f) => ({ ...f, images: f.images.filter((i) => i !== src), image_url: f.image_url === src ? f.images.find((i) => i !== src) || '' : f.image_url }))}>
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="stack">
            <div className="card card-pad stack">
              <h2 className="card-title">Organisation</h2>
              <Field label="Status">
                <select className="select" value={form.status} onChange={(e) => set('status', e.target.value)}>
                  <option value="draft">Draft (hidden)</option>
                  <option value="active">Active (visible in shop)</option>
                  <option value="archived">Archived</option>
                </select>
              </Field>
              <Field label="Category" error={fe('category_id')}>
                <select className="select" value={form.category_id} onChange={(e) => set('category_id', e.target.value)}>
                  <option value="">No category</option>
                  {(categories.data?.items || []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Supplier" error={fe('supplier_id')}>
                <select className="select" value={form.supplier_id} onChange={(e) => set('supplier_id', e.target.value)}>
                  <option value="">Manual fulfilment (no supplier)</option>
                  {(suppliers.data?.items || []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.adapter})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Supplier SKU" error={fe('supplier_sku')}>
                <input className="input" value={form.supplier_sku} onChange={(e) => set('supplier_sku', e.target.value)} />
              </Field>
              <div className="form-grid">
                <Field label="SKU" error={fe('sku')}>
                  <input className="input mono" value={form.sku} onChange={(e) => set('sku', e.target.value.toUpperCase())} required />
                </Field>
                <Field label="Weight (grams)" error={fe('weight_grams')}>
                  <input className="input" type="number" min="0" value={form.weight_grams} onChange={(e) => set('weight_grams', e.target.value)} />
                </Field>
              </div>
              <div className="stack-sm">
                <label className="checkbox">
                  <input type="checkbox" checked={form.is_featured} onChange={(e) => set('is_featured', e.target.checked)} />
                  <span>Featured product (shown first on the homepage)</span>
                </label>
                <label className="checkbox">
                  <input type="checkbox" checked={form.requires_shipping} onChange={(e) => set('requires_shipping', e.target.checked)} />
                  <span>Requires shipping</span>
                </label>
                <label className="checkbox">
                  <input type="checkbox" checked={form.is_restricted} onChange={(e) => set('is_restricted', e.target.checked)} />
                  <span>Restricted (cannot be bought online; adds fraud risk points)</span>
                </label>
              </div>
            </div>

            <div className="card card-pad stack">
              <h2 className="card-title">Stock</h2>
              {isNew ? (
                <div className="form-grid">
                  <Field label="Opening stock" error={fe('stock')}>
                    <input className="input" type="number" min="0" value={form.stock} onChange={(e) => set('stock', e.target.value)} />
                  </Field>
                  <Field label="Low stock threshold" hint="Default 5" error={fe('low_stock_threshold')}>
                    <input className="input" type="number" min="0" value={form.low_stock_threshold} onChange={(e) => set('low_stock_threshold', e.target.value)} />
                  </Field>
                </div>
              ) : (
                <>
                  <dl className="kv">
                    <dt>On hand</dt>
                    <dd>{product?.stock ?? 0}</dd>
                    <dt>Reserved for orders</dt>
                    <dd>{product?.reserved ?? 0}</dd>
                    <dt>Available to sell</dt>
                    <dd>
                      <strong>{product ? Math.max(0, product.stock - product.reserved) : 0}</strong>
                    </dd>
                  </dl>
                  <div className="form-grid">
                    <Field label="Low stock threshold" error={fe('low_stock_threshold')}>
                      <input className="input" type="number" min="0" value={form.low_stock_threshold} onChange={(e) => set('low_stock_threshold', e.target.value)} placeholder="5" />
                    </Field>
                    <div />
                  </div>
                  <hr className="divider" />
                  <form onSubmit={adjustStock} className="stack-sm">
                    <div className="form-grid">
                      <Field label="Adjust stock by" hint="Positive to add, negative to remove.">
                        <input className="input" type="number" step="1" value={adjust.delta} onChange={(e) => setAdjust((a) => ({ ...a, delta: e.target.value }))} placeholder="e.g. 10 or -2" />
                      </Field>
                      <Field label="Reason / note">
                        <input className="input" value={adjust.note} onChange={(e) => setAdjust((a) => ({ ...a, note: e.target.value }))} placeholder="New delivery, stock count…" />
                      </Field>
                    </div>
                    <div>
                      <button type="submit" className="btn btn-sm btn-outline" disabled={adjustBusy}>
                        {adjustBusy ? 'Adjusting…' : 'Adjust stock'}
                      </button>
                    </div>
                  </form>
                </>
              )}
            </div>

            <div className="card card-pad stack">
              <h2 className="card-title">Search engine listing</h2>
              <Field label="SEO title" hint="Up to 70 characters." error={fe('seo_title')}>
                <input className="input" maxLength={70} value={form.seo_title} onChange={(e) => set('seo_title', e.target.value)} />
              </Field>
              <Field label="SEO description" hint="Up to 160 characters." error={fe('seo_description')}>
                <textarea className="textarea" rows={3} maxLength={160} value={form.seo_description} onChange={(e) => set('seo_description', e.target.value)} />
              </Field>
              <p className="small muted">Tip: use the AI studio to draft SEO text from the product facts.</p>
            </div>
          </div>
        </div>

        <div className="form-actions" style={{ position: 'sticky', bottom: 0, background: '#f2f0ec', padding: '14px 0', marginTop: 22, borderTop: '1px solid var(--line)' }}>
          <button type="button" className="btn" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : isNew ? 'Create product' : 'Save changes'}
          </button>
          <Link to="/admin/products" className="btn btn-ghost">
            Cancel
          </Link>
        </div>
      </div>

      {!isNew && movements.length > 0 && (
        <div className="card table-card" style={{ marginTop: 24 }}>
          <div className="card-head">
            <div>
              <h2>Inventory movements</h2>
              <div className="card-sub">Latest 30 stock changes for this product</div>
            </div>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th className="num">Change</th>
                  <th>Reason</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td className="nowrap">{formatDateTime(m.created_at)}</td>
                    <td className="num" style={{ fontWeight: 700, color: m.delta < 0 ? 'var(--danger)' : 'var(--success)' }}>
                      {m.delta > 0 ? '+' : ''}
                      {m.delta}
                    </td>
                    <td>{String(m.reason || '').replace(/_/g, ' ')}</td>
                    <td className="small muted">{m.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

/* ----------------------------- categories ----------------------------- */

const EMPTY_CATEGORY = { name: '', slug: '', description: '', image_url: '', position: 0, is_active: true, seo_title: '', seo_description: '' };

export function Categories() {
  useDocumentTitle('Categories');
  const { toast } = useStore();
  const { data, loading, error, reload } = useApi('/api/admin/categories');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_CATEGORY);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);

  function openNew() {
    setEditing(null);
    setForm(EMPTY_CATEGORY);
    setFormError(null);
    setOpen(true);
  }
  function openEdit(c) {
    setEditing(c);
    setForm({ ...EMPTY_CATEGORY, ...c, is_active: !!c.is_active });
    setFormError(null);
    setOpen(true);
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const payload = { ...form, position: Number(form.position) || 0 };
      if (editing) await api.put(`/api/admin/categories/${editing.id}`, payload);
      else await api.post('/api/admin/categories', payload);
      toast(editing ? 'Category saved.' : 'Category created.', 'success');
      setOpen(false);
      reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }
  async function remove(c) {
    try {
      await api.del(`/api/admin/categories/${c.id}`);
      toast('Category deleted. Products in it now have no category.', 'info');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }

  return (
    <>
      <PageHead
        title="Categories"
        subtitle="Categories group products in the shop menu and filters."
        actions={
          <button type="button" className="btn btn-sm" onClick={openNew}>
            <Icon name="plus" size={15} /> New category
          </button>
        }
      />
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
                  <th>Category</th>
                  <th>Slug</th>
                  <th className="num">Products</th>
                  <th className="num">Position</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(data?.items || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="table-empty">
                      No categories yet.
                    </td>
                  </tr>
                ) : (
                  data.items.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <div className="cell-main">
                          <img className="table-thumb" src={c.image_url || '/images/hero.jpg'} alt="" />
                          <div>
                            <span className="cell-title">{c.name}</span>
                            <span className="cell-sub">{c.description}</span>
                          </div>
                        </div>
                      </td>
                      <td className="mono">{c.slug}</td>
                      <td className="num">{c.product_count}</td>
                      <td className="num">{c.position}</td>
                      <td>
                        <StatusBadge status={c.is_active ? 'active' : 'inactive'} />
                      </td>
                      <td className="actions">
                        <button type="button" className="btn btn-sm btn-outline" onClick={() => openEdit(c)}>
                          Edit
                        </button>{' '}
                        <DangerButton confirmText={`Delete category "${c.name}"?`} onConfirm={() => remove(c)}>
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
        title={editing ? 'Edit category' : 'New category'}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="category-form" className="btn" disabled={busy}>
              {busy ? 'Saving…' : 'Save category'}
            </button>
          </>
        }
      >
        <form id="category-form" onSubmit={save} className="stack-sm" noValidate>
          {formError && <ErrorNote error={formError} />}
          <div className="form-grid">
            <Field label="Name">
              <input className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
            </Field>
            <Field label="Slug" hint="Leave empty to create from the name.">
              <input className="input" value={form.slug} onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))} />
            </Field>
            <Field label="Image URL" hint="/images/..., /uploads/... or https://" className="span-2">
              <input className="input" value={form.image_url} onChange={(e) => setForm((f) => ({ ...f, image_url: e.target.value }))} />
            </Field>
            <Field label="Description" className="span-2">
              <textarea className="textarea" rows={3} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
            </Field>
            <Field label="Position" hint="Lower numbers appear first.">
              <input className="input" type="number" min="0" value={form.position} onChange={(e) => setForm((f) => ({ ...f, position: e.target.value }))} />
            </Field>
            <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 10 }}>
              <label className="checkbox">
                <input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} />
                <span>Active (visible in shop)</span>
              </label>
            </div>
            <Field label="SEO title">
              <input className="input" maxLength={70} value={form.seo_title} onChange={(e) => setForm((f) => ({ ...f, seo_title: e.target.value }))} />
            </Field>
            <Field label="SEO description">
              <input className="input" maxLength={160} value={form.seo_description} onChange={(e) => setForm((f) => ({ ...f, seo_description: e.target.value }))} />
            </Field>
          </div>
        </form>
      </Modal>
    </>
  );
}

/* ----------------------------- collections ----------------------------- */

const EMPTY_COLLECTION = { name: '', slug: '', description: '', image_url: '', position: 0, is_active: true };

export function Collections() {
  useDocumentTitle('Collections');
  const { toast } = useStore();
  const { data, loading, error, reload } = useApi('/api/admin/collections');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_COLLECTION);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);
  const [productsFor, setProductsFor] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [allProducts, setAllProducts] = useState([]);
  const [productsBusy, setProductsBusy] = useState(false);

  function openNew() {
    setEditing(null);
    setForm(EMPTY_COLLECTION);
    setFormError(null);
    setOpen(true);
  }
  function openEdit(c) {
    setEditing(c);
    setForm({ ...EMPTY_COLLECTION, ...c, is_active: !!c.is_active });
    setFormError(null);
    setOpen(true);
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const payload = { ...form, position: Number(form.position) || 0 };
      if (editing) await api.put(`/api/admin/collections/${editing.id}`, payload);
      else await api.post('/api/admin/collections', payload);
      toast(editing ? 'Collection saved.' : 'Collection created.', 'success');
      setOpen(false);
      reload();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }
  async function remove(c) {
    try {
      await api.del(`/api/admin/collections/${c.id}`);
      toast('Collection deleted.', 'info');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    }
  }
  async function openProducts(c) {
    setProductsFor(c);
    setSelectedIds([]);
    try {
      const [detail, products] = await Promise.all([api.get(`/api/admin/collections/${c.id}`), api.get('/api/admin/products?limit=100')]);
      setSelectedIds((detail.products || []).map((p) => p.id));
      setAllProducts(products.items || []);
    } catch (err) {
      toast(errorMessage(err), 'danger');
      setProductsFor(null);
    }
  }
  async function saveProducts() {
    setProductsBusy(true);
    try {
      await api.put(`/api/admin/collections/${productsFor.id}/products`, { product_ids: selectedIds });
      toast('Collection products updated.', 'success');
      setProductsFor(null);
      reload();
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setProductsBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Collections"
        subtitle="Curated edits that group products across categories (for example, Everyday Carry or Slow Home)."
        actions={
          <button type="button" className="btn btn-sm" onClick={openNew}>
            <Icon name="plus" size={15} /> New collection
          </button>
        }
      />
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
                  <th>Collection</th>
                  <th>Slug</th>
                  <th className="num">Products</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(data?.items || []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="table-empty">
                      No collections yet.
                    </td>
                  </tr>
                ) : (
                  data.items.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <div className="cell-main">
                          <img className="table-thumb" src={c.image_url || '/images/editorial.jpg'} alt="" />
                          <div>
                            <span className="cell-title">{c.name}</span>
                            <span className="cell-sub">{c.description}</span>
                          </div>
                        </div>
                      </td>
                      <td className="mono">{c.slug}</td>
                      <td className="num">{c.product_count}</td>
                      <td>
                        <StatusBadge status={c.is_active ? 'active' : 'inactive'} />
                      </td>
                      <td className="actions">
                        <button type="button" className="btn btn-sm btn-outline" onClick={() => openProducts(c)}>
                          Products
                        </button>{' '}
                        <button type="button" className="btn btn-sm btn-outline" onClick={() => openEdit(c)}>
                          Edit
                        </button>{' '}
                        <DangerButton confirmText={`Delete collection "${c.name}"?`} onConfirm={() => remove(c)}>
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
        title={editing ? 'Edit collection' : 'New collection'}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="collection-form" className="btn" disabled={busy}>
              {busy ? 'Saving…' : 'Save collection'}
            </button>
          </>
        }
      >
        <form id="collection-form" onSubmit={save} className="stack-sm" noValidate>
          {formError && <ErrorNote error={formError} />}
          <div className="form-grid">
            <Field label="Name">
              <input className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
            </Field>
            <Field label="Slug" hint="Leave empty to create from the name.">
              <input className="input" value={form.slug} onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))} />
            </Field>
            <Field label="Image URL" className="span-2" hint="/images/..., /uploads/... or https://">
              <input className="input" value={form.image_url} onChange={(e) => setForm((f) => ({ ...f, image_url: e.target.value }))} />
            </Field>
            <Field label="Description" className="span-2">
              <textarea className="textarea" rows={3} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
            </Field>
            <Field label="Position">
              <input className="input" type="number" min="0" value={form.position} onChange={(e) => setForm((f) => ({ ...f, position: e.target.value }))} />
            </Field>
            <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 10 }}>
              <label className="checkbox">
                <input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} />
                <span>Active</span>
              </label>
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!productsFor}
        title={productsFor ? `Products in “${productsFor.name}”` : ''}
        wide
        onClose={() => setProductsFor(null)}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setProductsFor(null)}>
              Cancel
            </button>
            <button type="button" className="btn" disabled={productsBusy} onClick={saveProducts}>
              {productsBusy ? 'Saving…' : 'Save selection'}
            </button>
          </>
        }
      >
        {allProducts.length === 0 ? (
          <p className="muted small">No products exist yet. Create products first.</p>
        ) : (
          <div className="stack-sm" style={{ maxHeight: '55vh', overflowY: 'auto' }}>
            {allProducts.map((p) => (
              <label key={p.id} className="checkbox" style={{ border: '1px solid var(--line)', borderRadius: 10, padding: '9px 12px', alignItems: 'center' }}>
                <input
                  type="checkbox"
                  checked={selectedIds.includes(p.id)}
                  onChange={(e) => setSelectedIds((ids) => (e.target.checked ? [...ids, p.id] : ids.filter((x) => x !== p.id)))}
                />
                <img className="table-thumb" src={p.image_url || '/images/hero.jpg'} alt="" style={{ width: 34, height: 38 }} />
                <span style={{ flex: 1 }}>
                  {p.name} <span className="muted small mono">{p.sku}</span>
                </span>
                <StatusBadge status={p.status} />
              </label>
            ))}
          </div>
        )}
      </Modal>
    </>
  );
}
