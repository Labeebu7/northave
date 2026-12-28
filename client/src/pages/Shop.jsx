import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { qs } from '../lib/api.js';
import { useApi, useDocumentTitle } from '../lib/store.jsx';
import { Empty, ErrorNote, Loader, Pagination } from '../components/UI.jsx';
import { ProductGrid } from '../components/ProductCard.jsx';
import { Icon } from '../components/Icons.jsx';

export function Shop() {
  const { slug: categorySlug } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const q = searchParams.get('q') || '';
  const collection = searchParams.get('collection') || '';
  const category = searchParams.get('category') || categorySlug || '';
  const sort = searchParams.get('sort') || 'newest';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
  const [qInput, setQInput] = useState(q);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => setQInput(q), [q]);

  const cats = useApi('/api/categories');
  const cols = useApi('/api/collections');
  const path = useMemo(() => `/api/products${qs({ q, category, collection, sort, page, limit: 12 })}`, [q, category, collection, sort, page]);
  const { data, loading, error, reload } = useApi(path);

  const categoryList = cats.data?.items || [];
  const collectionList = cols.data?.items || [];
  const activeCategory = categoryList.find((c) => c.slug === category);
  const activeCollection = collectionList.find((c) => c.slug === collection);
  useDocumentTitle(activeCategory ? activeCategory.name : activeCollection ? activeCollection.name : q ? `Search: ${q}` : 'Shop all');

  function update(patch) {
    const next = { q, category, collection, sort, page: 1, ...patch };
    const params = {};
    if (next.q) params.q = next.q;
    if (next.category && next.category !== categorySlug) params.category = next.category;
    if (next.collection) params.collection = next.collection;
    if (next.sort && next.sort !== 'newest') params.sort = next.sort;
    if (next.page && next.page > 1) params.page = next.page;
    const onCategoryRoute = categorySlug && next.category === categorySlug;
    navigate(`${onCategoryRoute ? location.pathname : '/shop'}${qs(params)}`);
  }

  const hasFilters = !!(q || collection || (category && category !== categorySlug));
  const heading = activeCategory?.name || (q ? `Search: “${q}”` : activeCollection?.name || 'Shop all');
  const intro = activeCategory?.description || activeCollection?.description || 'A small, considered collection of goods for everyday living.';
  const items = data?.items || [];
  const total = data?.total ?? 0;
  const pages = data?.pages || Math.max(1, Math.ceil(total / (data?.limit || 12)));

  return (
    <div className="container">
      <div className="page-hero">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          <span className="sep">/</span>
          {activeCategory ? (
            <>
              <Link to="/shop">Shop</Link>
              <span className="sep">/</span>
              <span>{activeCategory.name}</span>
            </>
          ) : (
            <span>{heading}</span>
          )}
        </nav>
        <div className="eyebrow">{activeCategory ? 'Category' : activeCollection ? 'Collection' : q ? 'Search' : 'The collection'}</div>
        <h1 className="display">{heading}</h1>
        <p>{intro}</p>
      </div>

      {collectionList.length > 0 && !categorySlug && (
        <div className="chip-row" aria-label="Collections">
          <button type="button" className={`chip ${!collection ? 'is-active' : ''}`} onClick={() => update({ collection: '' })}>
            All
          </button>
          {collectionList.map((c) => (
            <button type="button" key={c.id} className={`chip ${collection === c.slug ? 'is-active' : ''}`} onClick={() => update({ collection: collection === c.slug ? '' : c.slug })}>
              {c.name}
            </button>
          ))}
        </div>
      )}

      <div className="shop-layout" style={{ paddingBottom: 30 }}>
        <aside className={`filters ${filtersOpen ? 'is-open' : ''}`} aria-label="Filters">
          <div className="filter-group">
            <h3>Category</h3>
            <div className="filter-list">
              <button type="button" className={`text-btn ${!category ? 'is-active' : ''}`} style={{ textAlign: 'left', fontWeight: !category ? 700 : 400, color: !category ? 'var(--ink)' : undefined }} onClick={() => update({ category: '' })}>
                All products
              </button>
              {categoryList.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  className="text-btn"
                  style={{ display: 'flex', justifyContent: 'space-between', textAlign: 'left', width: '100%', fontWeight: category === c.slug ? 700 : 400, color: category === c.slug ? 'var(--ink)' : undefined, padding: '7px 0', textDecoration: 'none' }}
                  onClick={() => update({ category: c.slug })}
                >
                  <span>{c.name}</span>
                  <span className="muted small">{c.product_count}</span>
                </button>
              ))}
            </div>
          </div>
          {collectionList.length > 0 && (
            <div className="filter-group">
              <h3>Collection</h3>
              <div className="filter-list">
                {collectionList.map((c) => (
                  <button
                    type="button"
                    key={c.id}
                    className="text-btn"
                    style={{ display: 'block', textAlign: 'left', width: '100%', padding: '7px 0', textDecoration: 'none', fontWeight: collection === c.slug ? 700 : 400, color: collection === c.slug ? 'var(--ink)' : undefined }}
                    onClick={() => update({ collection: collection === c.slug ? '' : c.slug })}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {hasFilters && (
            <button type="button" className="btn btn-sm btn-outline" onClick={() => navigate(categorySlug || '/shop')}>
              Clear all filters
            </button>
          )}
        </aside>

        <div>
          <div className="shop-toolbar">
            <div className="result-count" aria-live="polite">
              {loading ? 'Loading products…' : `${total} ${total === 1 ? 'product' : 'products'}`}
            </div>
            <div className="shop-tools">
              <form
                className="search-box"
                role="search"
                onSubmit={(e) => {
                  e.preventDefault();
                  update({ q: qInput.trim() });
                }}
              >
                <Icon name="search" size={17} />
                <label className="sr-only" htmlFor="shop-search">
                  Search products
                </label>
                <input id="shop-search" type="search" placeholder="Search products" value={qInput} onChange={(e) => setQInput(e.target.value)} autoFocus={location.search.includes('focus=search')} />
              </form>
              <label className="sr-only" htmlFor="shop-sort">
                Sort by
              </label>
              <select id="shop-sort" className="select" style={{ width: 'auto', borderRadius: 999, padding: '10px 14px' }} value={sort} onChange={(e) => update({ sort: e.target.value })}>
                <option value="newest">Newest</option>
                <option value="price_asc">Price: low to high</option>
                <option value="price_desc">Price: high to low</option>
                <option value="name">Name: A to Z</option>
              </select>
              <button type="button" className="btn btn-sm btn-outline filter-toggle" onClick={() => setFiltersOpen((v) => !v)} aria-expanded={filtersOpen}>
                <Icon name="filter" size={15} /> Filters
              </button>
            </div>
          </div>

          {hasFilters && (
            <div className="chip-row">
              {q && (
                <button type="button" className="chip is-active" onClick={() => update({ q: '' })}>
                  “{q}” <Icon name="close" size={13} />
                </button>
              )}
              {activeCollection && (
                <button type="button" className="chip is-active" onClick={() => update({ collection: '' })}>
                  {activeCollection.name} <Icon name="close" size={13} />
                </button>
              )}
              {category && category !== categorySlug && activeCategory && (
                <button type="button" className="chip is-active" onClick={() => update({ category: '' })}>
                  {activeCategory.name} <Icon name="close" size={13} />
                </button>
              )}
            </div>
          )}

          {error ? (
            <ErrorNote error={error} onRetry={reload} />
          ) : !loading && items.length === 0 ? (
            <Empty
              icon="search"
              title="No products found"
              action={
                <button type="button" className="btn btn-outline" onClick={() => navigate(categorySlug || '/shop')}>
                  Clear filters
                </button>
              }
            >
              Try a different search, or browse the full collection.
            </Empty>
          ) : (
            <>
              <ProductGrid products={items} loading={loading} skeletonCount={6} />
              <Pagination page={page} pages={pages} onChange={(p) => update({ page: p })} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function Collections() {
  useDocumentTitle('Collections');
  const { data, loading, error, reload } = useApi('/api/collections');
  const items = data?.items || [];
  return (
    <div className="container">
      <div className="page-hero">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          <span className="sep">/</span>
          <span>Collections</span>
        </nav>
        <div className="eyebrow">Curated edits</div>
        <h1 className="display">Collections</h1>
        <p>Small groups of pieces that belong together — for the daily commute, calmer evenings, and everything between.</p>
      </div>
      {loading ? (
        <Loader />
      ) : error ? (
        <ErrorNote error={error} onRetry={reload} />
      ) : items.length === 0 ? (
        <Empty title="No collections yet">New edits are on the way. Browse the full shop in the meantime.</Empty>
      ) : (
        <div className="category-grid" style={{ paddingBottom: 30 }}>
          {items.map((c) => (
            <Link to={`/collections/${c.slug}`} className="category-card" key={c.id}>
              <img src={c.image_url || '/images/editorial.jpg'} alt="" loading="lazy" />
              <div className="category-card-body">
                <div>
                  <h3>{c.name}</h3>
                  <p>{c.product_count} {Number(c.product_count) === 1 ? 'piece' : 'pieces'}</p>
                </div>
                <Icon name="arrow-right" size={22} />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function Collection() {
  const { slug } = useParams();
  const { data, loading, error, reload } = useApi(`/api/collections/${slug}`);
  useDocumentTitle(data?.collection?.name || 'Collection');
  if (loading) return <Loader />;
  if (error) {
    return (
      <div className="container section">
        <ErrorNote error={error} onRetry={reload} />
        <p style={{ marginTop: 16 }}>
          <Link to="/collections" className="link-arrow">
            <Icon name="arrow-left" size={16} /> All collections
          </Link>
        </p>
      </div>
    );
  }
  const { collection, products } = data;
  return (
    <div className="container">
      <div className="page-hero">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          <span className="sep">/</span>
          <Link to="/collections">Collections</Link>
          <span className="sep">/</span>
          <span>{collection.name}</span>
        </nav>
        <div className="eyebrow">Collection</div>
        <h1 className="display">{collection.name}</h1>
        {collection.description && <p>{collection.description}</p>}
      </div>
      {products.length === 0 ? (
        <Empty title="Nothing here yet">This collection is being prepared. Browse the full shop in the meantime.</Empty>
      ) : (
        <ProductGrid products={products} />
      )}
      <div style={{ marginTop: 36 }}>
        <Link to="/collections" className="link-arrow">
          <Icon name="arrow-left" size={16} /> All collections
        </Link>
      </div>
    </div>
  );
}

