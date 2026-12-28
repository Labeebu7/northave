import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../lib/store.jsx';
import { Icon } from '../components/Icons.jsx';

export function NotFound() {
  useDocumentTitle('Page not found');
  return (
    <div className="container">
      <div className="center-page">
        <div className="eyebrow" style={{ marginBottom: 0 }}>
          Error 404
        </div>
        <h1>This page has wandered off</h1>
        <p>The page you were looking for does not exist, or it has moved. Let us get you back on track.</p>
        <div className="row" style={{ justifyContent: 'center' }}>
          <Link to="/" className="btn">
            Back to home
          </Link>
          <Link to="/shop" className="btn btn-outline">
            Shop the collection <Icon name="arrow-right" size={16} />
          </Link>
        </div>
      </div>
    </div>
  );
}
