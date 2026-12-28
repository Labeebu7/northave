import { all, get } from '../db.js';
import { config } from '../config.js';
import { getGroup } from '../lib/settings.js';
import { escapeHtml } from '../lib/util.js';

const NOINDEX_PREFIXES = ['/admin', '/account', '/checkout', '/cart', '/order', '/track', '/support/new', '/api'];

function xmlEscape(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

export function sitemapXml() {
  const base = config.appUrl;
  const urls = [];
  const add = (loc, lastmod = null, changefreq = 'weekly', priority = '0.5') => {
    urls.push({ loc: `${base}${loc}`, lastmod: lastmod ? String(lastmod).slice(0, 10) : null, changefreq, priority });
  };
  add('/', null, 'daily', '1.0');
  add('/shop', null, 'daily', '0.9');
  add('/collections', null, 'weekly', '0.7');
  add('/support', null, 'monthly', '0.4');
  for (const c of all('SELECT slug, updated_at FROM categories WHERE is_active = 1')) add(`/category/${c.slug}`, c.updated_at, 'weekly', '0.7');
  for (const c of all('SELECT slug, updated_at FROM collections WHERE is_active = 1')) add(`/collections/${c.slug}`, c.updated_at, 'weekly', '0.7');
  for (const p of all("SELECT slug, updated_at, published_at FROM products WHERE status = 'active'")) add(`/products/${p.slug}`, p.updated_at || p.published_at, 'weekly', '0.8');
  for (const pg of all("SELECT slug, updated_at FROM pages WHERE status = 'published'")) add(`/pages/${pg.slug}`, pg.updated_at, 'monthly', '0.3');
  const body = urls
    .map((u) => `  <url><loc>${xmlEscape(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}<changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export function robotsTxt() {
  const seo = getGroup('seo');
  const lines = ['User-agent: *'];
  if (!seo.index_enabled) {
    lines.push('Disallow: /');
  } else {
    lines.push('Allow: /');
    for (const p of NOINDEX_PREFIXES) lines.push(`Disallow: ${p}`);
  }
  lines.push('', `Sitemap: ${config.appUrl}/sitemap.xml`, '');
  return lines.join('\n');
}

function metaTag(attr, key, content) {
  return `<meta ${attr}="${escapeHtml(key)}" content="${escapeHtml(content)}" />`;
}

/**
 * Build SEO tags for a route. Used by the production server to inject meta tags,
 * canonical URL, Open Graph and JSON-LD into the HTML shell before it reaches crawlers.
 */
export function buildSeoTags(pathname) {
  const base = config.appUrl;
  const store = getGroup('store');
  const seo = getGroup('seo');
  const titleTemplate = seo.title_template || '{title} — {store}';
  let title = store.name;
  let description = seo.meta_description || store.tagline || '';
  let image = `${base}${seo.og_image || '/images/hero.jpg'}`;
  let type = 'website';
  let noindex = NOINDEX_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  let jsonLd = null;
  let canonical = `${base}${pathname === '/' ? '/' : pathname.replace(/\/+$/, '')}`;

  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean.startsWith('/products/')) {
    const slug = decodeURIComponent(clean.slice('/products/'.length));
    const product = get("SELECT * FROM products WHERE slug = ? AND status = 'active'", slug);
    if (product) {
      title = product.seo_title || product.name;
      description = product.seo_description || product.subtitle || String(product.description || '').slice(0, 155);
      if (product.image_url) image = product.image_url.startsWith('http') ? product.image_url : `${base}${product.image_url}`;
      type = 'product';
      jsonLd = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: product.name,
        description: description,
        sku: product.sku,
        image: [image],
        brand: { '@type': 'Brand', name: store.name },
        offers: {
          '@type': 'Offer',
          url: canonical,
          priceCurrency: store.base_currency,
          price: (product.price_cents / 100).toFixed(2),
          availability: product.stock - product.reserved > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
          itemCondition: 'https://schema.org/NewCondition',
        },
      };
    } else {
      noindex = true;
    }
  } else if (clean.startsWith('/pages/')) {
    const slug = decodeURIComponent(clean.slice('/pages/'.length));
    const page = get("SELECT * FROM pages WHERE slug = ? AND status = 'published'", slug);
    if (page) {
      title = page.seo_title || page.title;
      description = page.seo_description || page.excerpt || description;
    } else noindex = true;
  } else if (clean.startsWith('/category/')) {
    const slug = decodeURIComponent(clean.slice('/category/'.length));
    const cat = get('SELECT * FROM categories WHERE slug = ? AND is_active = 1', slug);
    if (cat) {
      title = cat.seo_title || cat.name;
      description = cat.seo_description || cat.description || description;
    } else noindex = true;
  } else if (clean.startsWith('/collections/')) {
    const slug = decodeURIComponent(clean.slice('/collections/'.length));
    const col = get('SELECT * FROM collections WHERE slug = ? AND is_active = 1', slug);
    if (col) {
      title = col.name;
      description = col.description || description;
    } else noindex = true;
  } else if (clean === '/shop') title = 'Shop all';
  else if (clean === '/collections') title = 'Collections';
  else if (clean === '/support') title = 'Support';
  else if (clean === '/cart') title = 'Your bag';
  else if (clean === '/checkout') title = 'Checkout';
  else if (clean === '/track') title = 'Track your order';
  else if (clean.startsWith('/account')) title = 'Your account';
  else if (clean.startsWith('/admin')) {
    title = 'Admin';
    noindex = true;
  }

  if (title !== store.name) title = titleTemplate.replace('{title}', title).replace('{store}', store.name);

  const tags = [];
  if (!seo.index_enabled || noindex) tags.push('<meta name="robots" content="noindex, nofollow" />');
  else tags.push('<meta name="robots" content="index, follow, max-image-preview:large" />');
  tags.push(`<link rel="canonical" href="${escapeHtml(canonical)}" />`);
  tags.push(metaTag('property', 'og:site_name', store.name));
  tags.push(metaTag('property', 'og:type', type));
  tags.push(metaTag('property', 'og:title', title));
  tags.push(metaTag('property', 'og:description', description));
  tags.push(metaTag('property', 'og:url', canonical));
  tags.push(metaTag('property', 'og:image', image));
  tags.push(metaTag('name', 'twitter:card', 'summary_large_image'));
  tags.push(metaTag('name', 'twitter:title', title));
  tags.push(metaTag('name', 'twitter:description', description));
  tags.push(metaTag('name', 'twitter:image', image));
  if (seo.google_verification) tags.push(metaTag('name', 'google-site-verification', seo.google_verification));

  const org = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: store.name,
    url: base,
    logo: `${base}/favicon.svg`,
    email: store.support_email,
  };
  const scripts = [org];
  if (jsonLd) scripts.push(jsonLd);
  for (const s of scripts) tags.push(`<script type="application/ld+json">${JSON.stringify(s).replace(/</g, '\\u003c')}</script>`);

  return { title, description, tags: tags.join('\n    ') };
}

/** Replace the SEO placeholder in the built HTML shell. */
export function injectSeo(html, pathname) {
  const { title, tags } = buildSeoTags(pathname);
  return html
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${escapeHtml(buildSeoTags(pathname).description)}" />`)
    .replace('<!--SEO-->', tags);
}
