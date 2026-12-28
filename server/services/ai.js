import { config } from '../config.js';
import { all, get, run } from '../db.js';
import { getGroup } from '../lib/settings.js';
import { nowIso } from '../lib/util.js';

/* ------------------------------------------------------------------ */
/* Provider status                                                     */
/* ------------------------------------------------------------------ */

export function getAiStatus() {
  const settings = getGroup('ai');
  const missing = [];
  if (!settings.enabled) missing.push('AI features are turned off (Admin → Settings → AI)');
  if (!settings.provider || settings.provider === 'none') missing.push('No AI provider is selected');
  if (!config.aiApiKey) missing.push('AI_API_KEY is not set in the environment');
  if (!settings.model) missing.push('No AI model is configured');
  return {
    available: missing.length === 0,
    provider: settings.provider || 'none',
    model: settings.model || '',
    base_url: config.aiBaseUrl,
    missing,
    features: settings.features,
    temperature: settings.temperature,
  };
}

function recordAi({ feature, userId = null, status, input = '', output = '', error = '', durationMs = 0, model = '', provider = '' }) {
  try {
    run(
      `INSERT INTO ai_requests (user_id, feature, provider, model, status, input_summary, output_summary, error, duration_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId,
      feature,
      provider,
      model,
      status,
      String(input).slice(0, 400),
      String(output).slice(0, 600),
      String(error).slice(0, 500),
      Math.max(0, Math.round(durationMs)),
      nowIso(),
    );
  } catch {
    /* logging must not break the feature */
  }
}

/* ------------------------------------------------------------------ */
/* OpenAI-compatible chat completion adapter                           */
/* ------------------------------------------------------------------ */

export async function chatCompletion({ feature, system, messages, userId = null, maxTokens = 900, temperature = null }) {
  const status = getAiStatus();
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
  if (!status.available) {
    const reason = status.missing.join('. ');
    recordAi({ feature, userId, status: 'unavailable', input: lastUser, error: reason, model: status.model, provider: status.provider });
    return { ok: false, available: false, reason, missing: status.missing };
  }
  const started = Date.now();
  try {
    const res = await fetch(`${config.aiBaseUrl}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.aiApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: status.model,
        temperature: temperature === null ? status.temperature : temperature,
        max_tokens: maxTokens,
        messages: [{ role: 'system', content: system }, ...messages],
      }),
      signal: AbortSignal.timeout(45_000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error?.message || `AI provider responded with HTTP ${res.status}`);
    const content = json?.choices?.[0]?.message?.content?.trim() || '';
    if (!content) throw new Error('The AI provider returned an empty response');
    recordAi({ feature, userId, status: 'ok', input: lastUser, output: content, model: status.model, provider: status.provider, durationMs: Date.now() - started });
    return { ok: true, content, model: status.model, provider: status.provider };
  } catch (err) {
    const message = String(err?.message || err).slice(0, 400);
    recordAi({ feature, userId, status: 'error', input: lastUser, error: message, model: status.model, provider: status.provider, durationMs: Date.now() - started });
    return { ok: false, available: true, error: `AI provider error: ${message}` };
  }
}

function extractJson(text) {
  if (!text) return null;
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* AI features (all return honest "unavailable" states when not set)  */
/* ------------------------------------------------------------------ */

export async function generateProductContent({ product, tone = 'considered', userId = null }) {
  const facts = {
    name: product.name,
    subtitle: product.subtitle,
    category: product.category_name || '',
    current_description: product.description,
    price: product.price_cents / 100,
    currency: 'USD',
    tags: JSON.parse(product.tags || '[]'),
    attributes_from_record: {
      sku: product.sku,
      weight_grams: product.weight_grams,
      materials: 'not recorded unless stated in the description',
      origin: 'not recorded unless stated in the description',
    },
  };
  const result = await chatCompletion({
    feature: 'product_content',
    userId,
    system:
      'You are a careful product copywriter for a premium lifestyle brand. Use ONLY the facts provided. Never invent materials, certifications, origins, dimensions, guarantees or performance claims. If a fact is missing, write around it. Return strict JSON with keys: subtitle (max 90 chars), description (plain text, 3 short paragraphs separated by blank lines), seo_title (max 60 chars), seo_description (max 155 chars), tags (array of 5-8 lowercase tag words).',
    messages: [{ role: 'user', content: `Tone: ${tone}.\nProduct facts:\n${JSON.stringify(facts, null, 2)}` }],
  });
  if (!result.ok) return result;
  const content = extractJson(result.content);
  if (!content || typeof content.description !== 'string') {
    return { ok: false, available: true, error: 'The AI response could not be read as product content. Try again.' };
  }
  return {
    ok: true,
    available: true,
    model: result.model,
    ai_generated: true,
    content: {
      subtitle: String(content.subtitle || '').slice(0, 120),
      description: String(content.description || '').slice(0, 6000),
      seo_title: String(content.seo_title || '').slice(0, 70),
      seo_description: String(content.seo_description || '').slice(0, 160),
      tags: Array.isArray(content.tags) ? content.tags.map((t) => String(t).toLowerCase().slice(0, 30)).slice(0, 8) : [],
    },
  };
}

export async function suggestSeo({ title, text, urlPath = '', userId = null }) {
  const result = await chatCompletion({
    feature: 'seo_assistant',
    userId,
    system:
      'You are an SEO assistant. Base suggestions only on the page content provided. Do not invent facts. Return strict JSON with keys: seo_title (max 60 chars), seo_description (max 155 chars), keywords (array of up to 6 phrases actually present or directly implied by the content).',
    messages: [{ role: 'user', content: `Title: ${title}\nPath: ${urlPath}\nContent:\n${String(text || '').slice(0, 4000)}` }],
  });
  if (!result.ok) return result;
  const content = extractJson(result.content);
  if (!content) return { ok: false, available: true, error: 'The AI response could not be read. Try again.' };
  return {
    ok: true,
    available: true,
    ai_generated: true,
    model: result.model,
    content: {
      seo_title: String(content.seo_title || '').slice(0, 70),
      seo_description: String(content.seo_description || '').slice(0, 160),
      keywords: Array.isArray(content.keywords) ? content.keywords.map(String).slice(0, 6) : [],
    },
  };
}

export async function draftSupportReply({ ticket, messages, userId = null }) {
  const history = (messages || [])
    .filter((m) => !m.is_internal)
    .slice(-8)
    .map((m) => `${m.author_type}: ${m.body}`)
    .join('\n');
  const result = await chatCompletion({
    feature: 'support_draft',
    userId,
    system:
      'You draft helpful customer support replies for a store. Be polite, concise and factual. Only use the store policies and order details provided. Never promise refunds, reshipments or discounts that are not stated in the context. Do not invent order details. Return plain text (no subject line). The reply is a DRAFT that a staff member will review.',
    messages: [
      {
        role: 'user',
        content: `Ticket: ${ticket.ticket_number}\nSubject: ${ticket.subject}\nCategory: ${ticket.category}\nConversation:\n${history}\n\nPolicies summary:\n${supportPolicyContext()}`,
      },
    ],
    maxTokens: 500,
  });
  if (!result.ok) return result;
  return { ok: true, available: true, ai_generated: true, model: result.model, draft: result.content, note: 'Draft only. Review and edit before sending.' };
}

function supportPolicyContext() {
  const pages = all("SELECT title, body FROM pages WHERE status = 'published' AND slug IN ('returns-policy','shipping-policy','privacy-policy')");
  if (!pages.length) return 'No policy pages are published yet. Tell the customer a team member will follow up with specifics.';
  return pages.map((p) => `## ${p.title}\n${String(p.body).slice(0, 900)}`).join('\n\n');
}

/* ------------------------------------------------------------------ */
/* Deterministic business intelligence (real database numbers only)     */
/* ------------------------------------------------------------------ */

export function computeBiSummary({ days = 30 } = {}) {
  const since = new Date(Date.now() - days * 24 * 3600 * 1000).toISOString();
  const paidWhere = "payment_status IN ('paid','partially_refunded','refunded')";
  const totals = get(`SELECT COUNT(*) AS orders, COALESCE(SUM(total_cents), 0) AS gross, COALESCE(SUM(refunded_cents), 0) AS refunded FROM orders WHERE ${paidWhere} AND created_at >= ?`, since);
  const netRevenue = totals.gross - totals.refunded;
  const aov = totals.orders > 0 ? Math.round(totals.gross / totals.orders) : 0;
  const topProducts = all(
    `SELECT oi.name, oi.product_id, SUM(oi.quantity) AS units, SUM(oi.total_cents) AS revenue
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE ${paidWhere.replace('payment_status', 'o.payment_status')} AND o.created_at >= ?
     GROUP BY oi.product_id, oi.name ORDER BY units DESC LIMIT 5`,
    since,
  );
  const lowStock = all("SELECT name, stock, reserved FROM products WHERE status = 'active' AND (stock - reserved) <= COALESCE(low_stock_threshold, 5) ORDER BY (stock - reserved) ASC LIMIT 5");
  const openCases = get("SELECT COUNT(*) AS c FROM cases WHERE status NOT IN ('resolved','closed','rejected')").c;
  const highRisk = get("SELECT COUNT(*) AS c FROM orders WHERE risk_level = 'high' AND created_at >= ?", since).c;
  const cartStats = get("SELECT SUM(CASE WHEN status = 'converted' THEN 1 ELSE 0 END) AS converted, COUNT(*) AS total FROM carts WHERE created_at >= ?", since);
  const conversionRate = cartStats.total > 0 ? Math.round((cartStats.converted / cartStats.total) * 1000) / 10 : 0;
  const cogs = get(`SELECT COALESCE(SUM(oi.cost_cents * oi.quantity), 0) AS c FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE ${paidWhere.replace('payment_status', 'o.payment_status')} AND o.created_at >= ?`, since).c;
  return {
    period_days: days,
    orders: totals.orders,
    gross_revenue_cents: totals.gross,
    refunded_cents: totals.refunded,
    net_revenue_cents: netRevenue,
    average_order_value_cents: aov,
    estimated_cogs_cents: cogs,
    estimated_gross_margin_cents: netRevenue - cogs,
    conversion_rate_percent: conversionRate,
    high_risk_orders: highRisk,
    open_cases: openCases,
    top_products: topProducts,
    low_stock: lowStock,
    source: 'Database records only. COGS uses product cost at time of sale.',
  };
}

export async function businessBrief({ days = 30, userId = null } = {}) {
  const summary = computeBiSummary({ days });
  const result = await chatCompletion({
    feature: 'business_intelligence',
    userId,
    system:
      'You are a retail business analyst. Write a short brief for the store owner (max 180 words) using ONLY the numbers provided. State the numbers you rely on. Do not invent trends, benchmarks or forecasts. If data is too sparse, say so. Return plain text.',
    messages: [{ role: 'user', content: JSON.stringify(summary, null, 2) }],
    maxTokens: 450,
  });
  if (!result.ok) return { ...result, summary };
  return { ok: true, available: true, ai_generated: true, brief: result.content, summary, model: result.model };
}

export function listAiRequests({ limit = 50 } = {}) {
  return all('SELECT * FROM ai_requests ORDER BY id DESC LIMIT ?', Math.min(200, Math.max(1, limit)));
}
