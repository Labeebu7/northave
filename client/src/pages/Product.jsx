import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../lib/api.js';
import { useApi, useDocumentTitle, useStore } from '../lib/store.jsx';
import { ErrorNote, Loader, QtyStepper, SectionHeading } from '../components/UI.jsx';
import { ProductGrid } from '../components/ProductCard.jsx';
import { Icon } from '../components/Icons.jsx';

export default function Product() {
  const { slug } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { settings, price, setCart, toast, refreshCart } = useStore();
  const { data, loading, error, reload } = useApi(`/api/products/${slug}`);
  const me = useApi('/api/auth/me');
  const [qty, setQty] = useState(1);
  const [activeImage, setActiveImage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [wishBusy, setWishBusy] = useState(false);
  const [wished, setWished] = useState(false);

  const product = data?.product;
  useDocumentTitle(product?.name || 'Product');

  useEffect(() => {
    setQty(1);
    setActiveImage(0);
    setWished(false);
  }, [slug]);

  useEffect(() => {
    if (!me.data?.user || !product) return;
    let alive = true;
    api
      .get('/api/account/wishlist')
      .then((res) => {
        if (alive) setWished((res.items || []).some((i) => i.product_id === product.id));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [me.data?.user, product]);

  if (loading) return <Loader label="Loading product…" />;
  if (error || !product) {
    return (
      <div className="container section">
        <ErrorNote error={error || { message: 'Product not found.' }} onRetry={reload} />
        <p style={{ marginTop: 18 }}>
          <Link to="/shop" className="link-arrow">
            <Icon name="arrow-left" size={16} /> Back to the shop
          </Link>
        </p>
      </div>
    );
  }

  const images = product.images?.length ? product.images : [product.image_url || '/images/hero.jpg'];
  const image = images[Math.min(activeImage, images.length - 1)];
  const onSale = product.compare_at_cents && product.compare_at_cents > product.price_cents;
  const maxQty = Math.max(1, Math.min(10, product.available || 1));
  const threshold = settings?.shipping?.free_shipping_threshold_cents || 0;

  async function addToBag() {
    if (busy || !product.in_stock) return;
    setBusy(true);
    try {
      const res = await api.post('/api/cart/items', { product_id: product.id, quantity: qty });
      setCart(res);
      toast(`${product.name} added to your bag.`, 'success');
    } catch (err) {
      toast(errorMessage(err), 'danger');
      refreshCart();
    } finally {
      setBusy(false);
    }
  }

  async function toggleWish() {
    if (!me.data?.user) {
      navigate('/account/login', { state: { from: location.pathname } });
      return;
    }
    setWishBusy(true);
    try {
      if (wished) {
        await api.del(`/api/account/wishlist/${product.id}`);
        setWished(false);
        toast('Removed from your wishlist.', 'info');
      } else {
        await api.post('/api/account/wishlist', { product_id: product.id });
        setWished(true);
        toast('Saved to your wishlist.', 'success');
      }
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setWishBusy(false);
    }
  }

  return (
    <div className="container">
      <div className="page-hero" style={{ paddingBottom: 0 }}>
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          <span className="sep">/</span>
          <Link to="/shop">Shop</Link>
          {product.category && (
            <>
              <span className="sep">/</span>
              <Link to={`/category/${product.category.slug}`}>{product.category.name}</Link>
            </>
          )}
          <span className="sep">/</span>
          <span>{product.name}</span>
        </nav>
      </div>

      <div className="product-detail">
        <div>
          <div className="gallery-main">
            <img src={image} alt={product.name} />
          </div>
          {images.length > 1 && (
            <div className="thumbs">
              {images.map((src, i) => (
                <button type="button" key={src + i} className={i === activeImage ? 'is-active' : ''} onClick={() => setActiveImage(i)} aria-label={`View image ${i + 1}`}>
                  <img src={src} alt="" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="buybox">
          <div>
            {product.category && (
              <Link to={`/category/${product.category.slug}`} className="eyebrow" style={{ display: 'inline-block' }}>
                {product.category.name}
              </Link>
            )}
            <h1>{product.name}</h1>
            {product.subtitle && <p className="subtitle">{product.subtitle}</p>}
          </div>

          <div className="price-row">
            <span className="price-now">{price(product.price_cents)}</span>
            {onSale && <span className="price-was-lg">{price(product.compare_at_cents)}</span>}
          </div>

          <div className={`stock-note ${!product.in_stock ? 'out' : product.low_stock ? 'low' : ''}`}>
            <span className="stock-dot" />
            {product.in_stock ? (product.low_stock ? `Only ${product.available} left — order soon` : 'In stock, ready to ship') : 'Sold out'}
          </div>

          <div className="buy-row">
            <QtyStepper value={qty} onChange={setQty} min={1} max={maxQty} disabled={!product.in_stock || busy} />
            <button type="button" className="btn btn-primary btn-lg" onClick={addToBag} disabled={!product.in_stock || busy}>
              {busy ? 'Adding…' : product.in_stock ? 'Add to bag' : 'Sold out'}
            </button>
            <button type="button" className={`btn btn-outline ${wished ? 'is-on' : ''}`} onClick={toggleWish} disabled={wishBusy} aria-label={wished ? 'Remove from wishlist' : 'Save to wishlist'} title={wished ? 'Saved to wishlist' : 'Save to wishlist'} style={wished ? { color: 'var(--accent)', borderColor: 'var(--accent)' } : undefined}>
              <Icon name="heart" size={19} />
            </button>
          </div>

          <div className="buy-meta">
            <div>
              <Icon name="truck" size={18} />
              <span>{threshold > 0 ? `Complimentary standard shipping on orders over ${price(threshold)}. ` : ''}Tracked worldwide delivery.</span>
            </div>
            <div>
              <Icon name="undo" size={18} />
              <span>
                30-day returns. Read our <Link to="/pages/refunds-policy" style={{ textDecoration: 'underline' }}>returns policy</Link>.
              </span>
            </div>
            <div>
              <Icon name="shield" size={18} />
              <span>Secure checkout. Orders are charged in {settings?.store?.base_currency || 'USD'}.</span>
            </div>
          </div>

          {product.description && <div className="product-description">{product.description}</div>}

          {product.tags?.length > 0 && (
            <div className="tag-row">
              {product.tags.map((t) => (
                <span className="tag" key={t}>
                  {t}
                </span>
              ))}
            </div>
          )}

          {data.collections?.length > 0 && (
            <div className="small muted">
              Part of{' '}
              {data.collections.map((c, i) => (
                <span key={c.slug}>
                  {i > 0 && ', '}
                  <Link to={`/collections/${c.slug}`} style={{ textDecoration: 'underline' }}>
                    {c.name}
                  </Link>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {data.related?.length > 0 && (
        <section className="section">
          <SectionHeading eyebrow="You may also like" title="From the same category" />
          <ProductGrid products={data.related} />
        </section>
      )}
    </div>
  );
}
