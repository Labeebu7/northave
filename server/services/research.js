import { all, get, run, parseJson } from '../db.js';
import { badRequest } from '../lib/http.js';
import { nowIso } from '../lib/util.js';
import { chatCompletion, getAiStatus } from './ai.js';

/**
 * Catalogue of legitimate product/market research data sources.
 * Documented in INTEGRATIONS.md. Verified data only - no model guesses.
 */
export const RESEARCH_SOURCE_CATALOG = [
  {
    name: 'eBay Browse API',
    slug: 'ebay',
    category: 'marketplace',
    description: 'Live eBay listing prices and titles for a search term. Good for resale price ranges and demand signals.',
    api_available: 'Yes - official REST API',
    auth_required: 'OAuth 2.0 client credentials (EBAY_CLIENT_ID, EBAY_CLIENT_SECRET)',
    pricing: 'Free with rate limits',
    free_tier: 'Default 5,000 calls per day per application',
    data_freshness: 'Near real-time listings',
    permitted_usage: 'Per eBay API terms: do not permanently store listing content; attribution required; no resale of data',
    reliability: 'High (official API)',
    docs_url: 'https://developer.ebay.com/api-docs/buy/browse/overview.html',
    env_vars: ['EBAY_CLIENT_ID', 'EBAY_CLIENT_SECRET'],
    adapter: 'ebay',
  },
  {
    name: 'SerpApi - Google Shopping',
    slug: 'serpapi_google_shopping',
    category: 'search',
    description: 'Google Shopping results (titles and extracted prices) for a product query.',
    api_available: 'Yes - SerpApi REST API',
    auth_required: 'SerpApi key (SERPAPI_KEY)',
    pricing: 'Free plan: 100 searches per month; paid plans from about US$75/month',
    free_tier: '100 searches/month',
    data_freshness: 'Near real-time',
    permitted_usage: 'Per SerpApi terms of service; Google Shopping results may not be stored long-term or resold',
    reliability: 'Medium-High (third-party scraper API, depends on Google markup changes)',
    docs_url: 'https://serpapi.com/google-shopping-api',
    env_vars: ['SERPAPI_KEY'],
    adapter: 'serpapi',
  },
  {
    name: 'Keepa Product Finder',
    slug: 'keepa',
    category: 'marketplace',
    description: 'Amazon price history and product data for a search term, via Keepa Product Finder and Product APIs.',
    api_available: 'Yes - Keepa REST API',
    auth_required: 'Keepa API key (KEEPA_API_KEY)',
    pricing: 'Subscription, from about EUR 19/month (tokens included)',
    free_tier: 'No general free tier',
    data_freshness: 'Daily to near real-time, depending on plan',
    permitted_usage: 'Per Keepa API terms; personal business use',
    reliability: 'High (established paid data provider)',
    docs_url: 'https://keepa.com/#!discuss/t/product-finder/1996',
    env_vars: ['KEEPA_API_KEY'],
    adapter: 'keepa',
  },
  {
    name: 'DataForSEO Labs',
    slug: 'dataforseo',
    category: 'search',
    description: 'Keyword search volume and related keywords for demand estimation.',
    api_available: 'Yes - DataForSEO REST API',
    auth_required: 'DataForSEO login and password (DATAFORSEO_LOGIN, DATAFORSEO_PASSWORD)',
    pricing: 'Pay as you go, minimal cost per request',
    free_tier: 'Trial credit only',
    data_freshness: 'Monthly search volume, refreshed monthly',
    permitted_usage: 'Per DataForSEO terms',
    reliability: 'High (official commercial API)',
    docs_url: 'https://docs.dataforseo.com/v3/dataforseo_labs/overview/',
    env_vars: ['DATAFORSEO_LOGIN', 'DATAFORSEO_PASSWORD'],
    adapter: '',
  },
];

/* --------------------------- adapters --------------------------- */

function parsePriceToCents(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100);
  const match = String(value || '').replace(/,/g, '').match(/(\d+(?:\.\d{1,2})?)/);
  return match ? Math.round(Number(match[1]) * 100) : null;
}

async function fetchEbay(query, limit = 12) {
  const id = process.env.EBAY_CLIENT_ID || '';
  const secret = process.env.EBAY_CLIENT_SECRET || '';
  if (!id || !secret) throw new Error('eBay credentials are not configured');
  const tokenRes = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope',
    signal: AbortSignal.timeout(20_000),
  });
  if (!tokenRes.ok) throw new Error(`eBay OAuth failed (HTTP ${tokenRes.status})`);
  const token = (await tokenRes.json()).access_token;
  const url = `https://api.ebay.com/buy/browse/v1/item_summary/search?q=${encodeURIComponent(query)}&limit=${limit}&sort=price`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`eBay search failed (HTTP ${res.status})`);
  const json = await res.json();
  return (json.itemSummaries || [])
    .map((it) => ({
      title: String(it.title || '').slice(0, 140),
      price_cents: parsePriceToCents(it.price?.value),
      currency: String(it.price?.currency || 'USD').toUpperCase(),
      detail: it.condition || '',
      url: it.itemWebUrl || '',
      source: 'ebay',
    }))
    .filter((o) => o.title && o.price_cents);
}

async function fetchSerpApi(query, limit = 12) {
  const key = process.env.SERPAPI_KEY || '';
  if (!key) throw new Error('SerpApi key is not configured');
  const url = `https://serpapi.com/search.json?engine=google_shopping&q=${encodeURIComponent(query)}&num=${limit}&api_key=${encodeURIComponent(key)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(25_000) });
  if (!res.ok) throw new Error(`SerpApi request failed (HTTP ${res.status})`);
  const json = await res.json();
  if (json.error) throw new Error(`SerpApi error: ${json.error}`);
  return (json.shopping_results || [])
    .map((it) => ({
      title: String(it.title || '').slice(0, 140),
      price_cents: it.extracted_price ? Math.round(Number(it.extracted_price) * 100) : parsePriceToCents(it.price),
      currency: 'USD',
      detail: it.source || '',
      url: it.product_link || it.link || '',
      source: 'serpapi_google_shopping',
    }))
    .filter((o) => o.title && o.price_cents);
}

async function fetchKeepa(query, limit = 12) {
  const key = process.env.KEEPA_API_KEY || '';
  if (!key) throw new Error('Keepa API key is not configured');
  const finderUrl = `https://api.keepa.com/query?key=${encodeURIComponent(key)}&domain=1&type=product&term=${encodeURIComponent(query)}&stats=180`;
  const finderRes = await fetch(finderUrl, { signal: AbortSignal.timeout(25_000) });
  if (!finderRes.ok) throw new Error(`Keepa Product Finder failed (HTTP ${finderRes.status})`);
  const finder = await finderRes.json();
  if (finder.error) throw new Error(`Keepa error: ${finder.error.message || finder.error}`);
  const asins = (finder.asinList || []).slice(0, limit);
  if (!asins.length) return [];
  const productUrl = `https://api.keepa.com/product?key=${encodeURIComponent(key)}&domain=1&asin=${asins.join(',')}&stats=180`;
  const productRes = await fetch(productUrl, { signal: AbortSignal.timeout(25_000) });
  if (!productRes.ok) throw new Error(`Keepa product lookup failed (HTTP ${productRes.status})`);
  const products = (await productRes.json()).products || [];
  return products
    .map((p) => {
      const currentNew = Array.isArray(p.stats?.current) ? p.stats.current[1] : null; // Amazon price, in cents
      const currentBuyBox = Array.isArray(p.stats?.current) ? p.stats.current[18] : null; // Buy Box, in cents
      const cents = [currentBuyBox, currentNew].find((v) => Number.isFinite(v) && v > 0);
      return {
        title: String(p.title || '').slice(0, 140),
        price_cents: cents ? Math.round(cents) : null,
        currency: 'USD',
        detail: p.brand || '',
        url: p.asin ? `https://www.amazon.com/dp/${p.asin}` : '',
        source: 'keepa',
      };
    })
    .filter((o) => o.title && o.price_cents);
}

const ADAPTERS = {
  ebay: fetchEbay,
  serpapi: fetchSerpApi,
  keepa: fetchKeepa,
};

/* --------------------------- service --------------------------- */

export function providerStatus(source) {
  const envVars = parseJson(source.env_vars, []);
  const missing = envVars.filter((v) => !process.env[v]);
  return {
    implemented: !!source.adapter && !!ADAPTERS[source.adapter],
    configured: missing.length === 0 && !!source.adapter && !!ADAPTERS[source.adapter],
    missing_env: missing,
    status: !source.adapter || !ADAPTERS[source.adapter] ? 'catalogue_only' : missing.length ? 'requires_credentials' : 'ready',
  };
}

export function listResearchSources() {
  return all('SELECT * FROM research_sources WHERE is_active = 1 ORDER BY id').map((s) => ({
    ...s,
    env_vars: parseJson(s.env_vars, []),
    provider: providerStatus(s),
  }));
}

export function computeObservationStats(observations) {
  if (!observations.length) return null;
  const byCurrency = new Map();
  for (const o of observations) {
    const cur = o.currency || 'USD';
    if (!byCurrency.has(cur)) byCurrency.set(cur, []);
    byCurrency.get(cur).push(o.price_cents);
  }
  const dominant = [...byCurrency.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  const prices = dominant[1].slice().sort((a, b) => a - b);
  const mid = Math.floor(prices.length / 2);
  const median = prices.length % 2 === 0 ? Math.round((prices[mid - 1] + prices[mid]) / 2) : prices[mid];
  const pct = (p) => prices[Math.min(prices.length - 1, Math.floor(p * prices.length))];
  return {
    count: prices.length,
    currency: dominant[0],
    min_price_cents: prices[0],
    p25_price_cents: pct(0.25),
    median_price_cents: median,
    p75_price_cents: pct(0.75),
    max_price_cents: prices[prices.length - 1],
    other_currencies: [...byCurrency.keys()].filter((c) => c !== dominant[0]),
  };
}

/**
 * Deterministic candidate score built only from verified observations.
 * Returns insufficient_data when there are no verified market prices.
 */
export function scoreProductCandidate({ askingPriceCents, unitCostCents, stats, targetMarginPercent = 40 }) {
  if (!stats || !stats.count) {
    return { ok: false, reason: 'Verified market observations are required before scoring. Run research with a configured data source first.' };
  }
  const asking = Math.round(Number(askingPriceCents));
  const cost = Math.round(Number(unitCostCents));
  if (!Number.isFinite(asking) || asking <= 0 || !Number.isFinite(cost) || cost < 0) {
    return { ok: false, reason: 'Enter a valid asking price and unit cost.' };
  }
  const marginPercent = ((asking - cost) / asking) * 100;
  const marginScore = Math.max(0, Math.min(50, Math.round((marginPercent / Math.max(1, targetMarginPercent * 1.5)) * 50)));
  const ratio = asking / stats.median_price_cents;
  let positionScore;
  let positionLabel;
  if (ratio <= 1.15) {
    positionScore = 30;
    positionLabel = 'At or below the market median — competitive';
  } else if (ratio <= 1.4) {
    positionScore = 20;
    positionLabel = 'Above the market median — needs a clear value reason';
  } else {
    positionScore = 5;
    positionLabel = 'Well above the market median — hard to sell without strong differentiation';
  }
  const volumeScore = Math.min(20, stats.count * 2);
  const score = marginScore + positionScore + volumeScore;
  const verdict = score >= 70 ? 'strong' : score >= 45 ? 'promising' : 'weak';
  return {
    ok: true,
    score,
    verdict,
    inputs: { asking_price_cents: asking, unit_cost_cents: cost, target_margin_percent: targetMarginPercent },
    breakdown: [
      { label: 'Margin', points: marginScore, max: 50, detail: `Gross margin is ${marginPercent.toFixed(1)}%` },
      { label: 'Market price position', points: positionScore, max: 30, detail: positionLabel },
      { label: 'Evidence volume', points: volumeScore, max: 20, detail: `${stats.count} verified listings observed` },
    ],
    stats,
    disclaimer: 'Score uses verified listing data and your cost input only. It is not a demand forecast.',
  };
}

/**
 * Run verified market research. When no source is configured, returns an explicit
 * "unavailable" result. Never fabricates results.
 */
export async function runResearch({ query, sourceSlugs = [], userId = null, askingPriceCents = null, unitCostCents = null }) {
  const q = String(query || '').trim();
  if (q.length < 2) throw badRequest('Enter a product or keyword to research.');
  const sources = listResearchSources();
  const selected = sourceSlugs?.length ? sources.filter((s) => sourceSlugs.includes(s.slug)) : sources;
  const runnable = selected.filter((s) => s.provider.configured);
  const sourceReport = selected.map((s) => ({
    slug: s.slug,
    name: s.name,
    status: s.provider.status,
    missing_env: s.provider.missing_env,
  }));

  if (runnable.length === 0) {
    const reason = 'No research source is configured. Add credentials for at least one data provider (for example EBAY_CLIENT_ID and EBAY_CLIENT_SECRET) to run verified market research.';
    run('INSERT INTO ai_requests (user_id, feature, provider, model, status, input_summary, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', userId, 'product_research', 'data_providers', '', 'unavailable', q.slice(0, 300), reason.slice(0, 400), nowIso());
    return { ok: false, available: false, reason, sources: sourceReport, observations: [], stats: null };
  }

  const observations = [];
  const errors = [];
  for (const source of runnable) {
    try {
      const found = await ADAPTERS[source.adapter](q, 12);
      for (const o of found) {
        observations.push({ ...o, source: source.slug, source_name: source.name, verified: true });
      }
    } catch (err) {
      errors.push({ source: source.slug, error: String(err.message || err).slice(0, 300) });
    }
  }
  const stats = computeObservationStats(observations);
  if (!stats) {
    return {
      ok: false,
      available: true,
      reason: errors.length ? 'The configured research sources returned errors.' : 'The configured research sources returned no listings for this query.',
      errors,
      sources: sourceReport,
      observations: [],
      stats: null,
    };
  }

  let score = null;
  if (askingPriceCents !== null && unitCostCents !== null) {
    score = scoreProductCandidate({ askingPriceCents, unitCostCents, stats });
  }

  let interpretation = null;
  if (getAiStatus().available) {
    const ai = await chatCompletion({
      feature: 'research_interpretation',
      userId,
      system:
        'You interpret market research data for a store owner. Use ONLY the verified statistics and sample titles provided. Do not invent demand, sales volume or trends. Say clearly that the interpretation is AI-generated. Keep it under 100 words.',
      messages: [{ role: 'user', content: `Query: ${q}\nVerified stats: ${JSON.stringify(stats)}\nSample titles: ${observations.slice(0, 8).map((o) => o.title).join(' | ')}` }],
      maxTokens: 300,
    });
    if (ai.ok) interpretation = { text: ai.content, ai_generated: true };
  }

  run(
    'INSERT INTO ai_requests (user_id, feature, provider, model, status, input_summary, output_summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    userId,
    'product_research',
    runnable.map((s) => s.slug).join(','),
    '',
    'ok',
    q.slice(0, 300),
    `count=${stats.count} median=${stats.median_price_cents}`.slice(0, 500),
    nowIso(),
  );

  return {
    ok: true,
    available: true,
    query: q,
    generated_at: nowIso(),
    sources: sourceReport,
    observations: observations.slice(0, 60),
    stats,
    score,
    interpretation,
    errors,
    note: 'Stats are calculated only from verified listing data returned by configured providers. AI interpretations, when present, are labelled.',
  };
}
