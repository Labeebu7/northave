import { Link, useParams } from 'react-router-dom';
import { useApi, useDocumentTitle } from '../lib/store.jsx';
import { ErrorNote, Loader } from '../components/UI.jsx';
import { Markdown } from '../lib/markdown.jsx';
import { Icon } from '../components/Icons.jsx';
import { formatDate } from '../lib/format.js';

export default function PageView() {
  const { slug } = useParams();
  const { data, loading, error, reload } = useApi(`/api/pages/${slug}`);
  const page = data?.page;
  useDocumentTitle(page?.title || 'Page');

  if (loading) return <Loader label="Loading page…" />;
  if (error || !page) {
    return (
      <div className="container">
        <div className="center-page">
          <div className="eyebrow">Not found</div>
          <h1>We could not find that page</h1>
          <p>The page may have moved or is not published.</p>
          <Link to="/" className="btn">
            Back to home
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="container">
      <div className="page-hero">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          <span className="sep">/</span>
          <span>{page.title}</span>
        </nav>
        <div className="eyebrow">{page.template === 'policy' ? 'Policies' : 'About'}</div>
        <h1 className="display">{page.title}</h1>
        {page.excerpt && <p>{page.excerpt}</p>}
      </div>
      <div className="grid-2" style={{ alignItems: 'start', paddingBottom: 30 }}>
        <article>
          <Markdown text={page.body} />
        </article>
        <aside className="summary-card" style={{ position: 'static' }}>
          <h2>Helpful links</h2>
          <div className="stack-sm">
            <Link to="/support" className="link-arrow" style={{ alignSelf: 'flex-start' }}>
              Support centre <Icon name="arrow-right" size={15} />
            </Link>
            <Link to="/pages/shipping-policy" className="link-arrow" style={{ alignSelf: 'flex-start' }}>
              Shipping policy <Icon name="arrow-right" size={15} />
            </Link>
            <Link to="/pages/refunds-policy" className="link-arrow" style={{ alignSelf: 'flex-start' }}>
              Refunds and returns <Icon name="arrow-right" size={15} />
            </Link>
            <Link to="/pages/privacy-policy" className="link-arrow" style={{ alignSelf: 'flex-start' }}>
              Privacy policy <Icon name="arrow-right" size={15} />
            </Link>
          </div>
          {page.updated_at && <p className="summary-note">Last updated {formatDate(page.updated_at)}</p>}
        </aside>
      </div>
    </div>
  );
}
