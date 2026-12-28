import { Link } from 'react-router-dom';
import { useApi, useDocumentTitle, useStore } from '../lib/store.jsx';
import { ErrorNote, Loader, SectionHeading } from '../components/UI.jsx';
import { ProductGrid } from '../components/ProductCard.jsx';
import { NewsletterBand } from '../components/Newsletter.jsx';
import { Icon } from '../components/Icons.jsx';

export default function Home() {
  const { settings } = useStore();
  const { data, loading, error, reload } = useApi('/api/home');
  useDocumentTitle('');

  if (loading) return <Loader label="Loading the collection…" />;
  if (error) {
    return (
      <div className="container section">
        <ErrorNote error={error} onRetry={reload} />
      </div>
    );
  }
  const sections = data?.sections || [];
  const store = settings?.store || {};

  return (
    <>
      {sections.map((s) => {
        if (s.type === 'hero') {
          const img = s.image_url || '/images/hero.jpg';
          return (
            <section className="hero" key={s.id}>
              <div className="hero-media">
                <img src={img} alt="" fetchPriority="high" />
              </div>
              <div className="container hero-content">
                <div className="hero-eyebrow">{s.config?.eyebrow || store.tagline}</div>
                <h1 className="hero-title">{s.title || store.tagline}</h1>
                {s.subtitle && <p className="hero-sub">{s.subtitle}</p>}
                <div className="hero-actions">
                  {s.cta_label && (
                    <Link to={s.cta_url || '/shop'} className="btn btn-primary btn-lg">
                      {s.cta_label}
                      <Icon name="arrow-right" size={18} />
                    </Link>
                  )}
                  <Link to="/collections" className="btn btn-outline-light btn-lg">
                    Explore collections
                  </Link>
                </div>
              </div>
            </section>
          );
        }
        if (s.type === 'benefits') {
          const items = s.config?.items || [];
          if (!items.length) return null;
          return (
            <section className="container" key={s.id}>
              <div className="benefits">
                {items.map((it, i) => (
                  <div className="benefit" key={i}>
                    <h3>{it.title}</h3>
                    <p>{it.text}</p>
                  </div>
                ))}
              </div>
            </section>
          );
        }
        if (s.type === 'featured_products') {
          return (
            <section className="section" key={s.id}>
              <div className="container">
                <SectionHeading
                  eyebrow="Featured"
                  title={s.title}
                  subtitle={s.subtitle}
                  action={
                    s.cta_url && (
                      <Link to={s.cta_url} className="link-arrow">
                        {s.cta_label || 'View all'} <Icon name="arrow-right" size={16} />
                      </Link>
                    )
                  }
                />
                <ProductGrid products={s.products || []} />
              </div>
            </section>
          );
        }
        if (s.type === 'category_grid') {
          const cats = s.categories || [];
          return (
            <section className="section section-alt" key={s.id}>
              <div className="container">
                <SectionHeading eyebrow="Browse" title={s.title} subtitle={s.subtitle} />
                <div className="category-grid">
                  {cats.map((c) => (
                    <Link to={`/category/${c.slug}`} className="category-card" key={c.id}>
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
              </div>
            </section>
          );
        }
        if (s.type === 'editorial') {
          return (
            <section className="section" key={s.id}>
              <div className="container">
                <div className="editorial">
                  <div className="editorial-media">
                    <img src={s.image_url || '/images/editorial.jpg'} alt={s.title || 'Studio'} loading="lazy" />
                  </div>
                  <div className="editorial-body">
                    {s.subtitle && <div className="eyebrow">{s.subtitle}</div>}
                    <h2 className="display">{s.title}</h2>
                    {String(s.body || '')
                      .split(/\n{2,}/)
                      .filter(Boolean)
                      .map((p, i) => (
                        <p className="lead" key={i}>
                          {p}
                        </p>
                      ))}
                    {s.cta_label && (
                      <Link to={s.cta_url || '/pages/about'} className="btn btn-outline">
                        {s.cta_label}
                        <Icon name="arrow-right" size={16} />
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            </section>
          );
        }
        if (s.type === 'newsletter') {
          return (
            <section className="section" key={s.id}>
              <div className="container">
                <NewsletterBand title={s.title} subtitle={s.subtitle} buttonLabel={s.cta_label || 'Subscribe'} />
              </div>
            </section>
          );
        }
        if (s.title || s.body) {
          return (
            <section className="section" key={s.id}>
              <div className="container">
                <SectionHeading title={s.title} subtitle={s.subtitle} />
                {s.body && <p className="lead">{s.body}</p>}
              </div>
            </section>
          );
        }
        return null;
      })}
    </>
  );
}
