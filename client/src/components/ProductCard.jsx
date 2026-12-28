import { Link } from 'react-router-dom';
import { useStore } from '../lib/store.jsx';
import { Icon } from './Icons.jsx';

export function ProductCard({ product }) {
  const { price } = useStore();
  const img = product.image_url || product.images?.[0] || '/images/hero.jpg';
  const onSale = product.compare_at_cents && product.compare_at_cents > product.price_cents;
  let flag = null;
  if (onSale) flag = { label: 'Sale', cls: 'flag-sale' };
  else if (!product.in_stock) flag = { label: 'Sold out', cls: '' };
  else if (product.low_stock) flag = { label: 'Low stock', cls: '' };
  return (
    <article className="product-card">
      <div className="product-media">
        <img src={img} alt={product.name} loading="lazy" />
        {flag && <span className={`product-flag ${flag.cls}`}>{flag.label}</span>}
        <Link to={`/products/${product.slug}`} className="card-link" aria-label={product.name} />
      </div>
      <div className="product-info">
        <div>
          <h3 className="product-name">
            <Link to={`/products/${product.slug}`}>{product.name}</Link>
          </h3>
          {product.subtitle && <p className="product-sub">{product.subtitle}</p>}
        </div>
        <div className="product-price">
          {onSale && <span className="price-was">{price(product.compare_at_cents)}</span>}
          <span>{price(product.price_cents)}</span>
        </div>
      </div>
    </article>
  );
}

export function ProductCardSkeleton() {
  return (
    <div className="product-card" aria-hidden="true">
      <div className="skeleton skeleton-card" />
      <div className="skeleton skeleton-line" style={{ width: '65%' }} />
      <div className="skeleton skeleton-line" style={{ width: '35%' }} />
    </div>
  );
}

export function ProductGrid({ products, loading = false, skeletonCount = 6 }) {
  if (loading) {
    return (
      <div className="product-grid product-grid-3">
        {Array.from({ length: skeletonCount }).map((_, i) => (
          <ProductCardSkeleton key={i} />
        ))}
      </div>
    );
  }
  return (
    <div className="product-grid product-grid-3">
      {products.map((p) => (
        <ProductCard key={p.id} product={p} />
      ))}
    </div>
  );
}

export function WishButton({ active, onClick, label }) {
  return (
    <button type="button" className={`wish-btn ${active ? 'is-on' : ''}`} onClick={onClick} aria-label={label || (active ? 'Remove from wishlist' : 'Save to wishlist')} aria-pressed={active} style={{ position: 'static' }}>
      <Icon name="heart" size={17} />
    </button>
  );
}
