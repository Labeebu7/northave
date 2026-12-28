import { all, get, run, parseJson } from '../db.js';
import { config } from '../config.js';
import { nowIso } from './util.js';
import { validationError } from './http.js';

/**
 * Default settings per group. Stored in the `settings` table as one row per key.
 * Secrets (API keys, passwords) are NEVER stored here - they live in environment variables.
 */
export const SETTING_DEFAULTS = {
  store: {
    name: 'NORTHAVE',
    tagline: 'Considered goods for everyday living',
    announcement: 'Complimentary shipping on orders over $150',
    support_email: 'support@northave.example',
    support_phone: '',
    base_currency: 'USD',
  },
  business: {
    legal_name: '',
    registration_number: '',
    vat_number: '',
    address_line1: '',
    address_line2: '',
    city: '',
    region: '',
    postal_code: '',
    country: '',
    email: '',
    phone: '',
  },
  appearance: {
    accent: '#c0563b',
    ink: '#15171b',
    paper: '#f6f3ee',
    display_font: 'serif',
    radius: 'soft',
  },
  maintenance: {
    enabled: false,
    message: 'We are making improvements to the store. Please check back soon.',
  },
  seo: {
    title_template: '{title} — {store}',
    meta_description: 'Considered, durable goods for everyday living. Designed with care and shipped worldwide.',
    index_enabled: true,
    google_verification: '',
    og_image: '/images/hero.jpg',
  },
  payments: {
    provider: config.paymentProvider,
    test_mode: config.paymentTestMode,
    stripe_publishable_key: config.stripePublishableKey,
    enabled_methods: ['card'],
  },
  email: {
    provider: config.emailProvider,
    from_name: 'NORTHAVE',
    from_email: config.emailFrom,
  },
  ai: {
    provider: config.aiApiKey ? 'openai_compatible' : 'none',
    enabled: false,
    model: config.aiModel,
    temperature: 0.4,
    features: { content: true, seo: true, support: true, bi: true },
  },
  automation: {
    low_stock_threshold: 5,
    fraud_review_threshold: 60,
    auto_submit_suppliers: true,
    duplicate_window_hours: 24,
    abandoned_cart_hours: 24,
    job_retention_days: 30,
    auto_backup_hours: 24,
  },
  security: {
    admin_session_hours: 8,
    customer_session_days: 30,
    max_login_attempts: 10,
    login_lockout_minutes: 15,
  },
  tax: {
    prices_include_tax: false,
    default_rate_percent: 0,
  },
  shipping: {
    free_shipping_threshold_cents: 15000,
    allow_unsupported_countries: false,
  },
};

const GROUP_BY_KEY = {};
for (const [group, obj] of Object.entries(SETTING_DEFAULTS)) {
  for (const key of Object.keys(obj)) GROUP_BY_KEY[`${group}.${key}`] = { group, key };
}

const SECRET_KEY_PATTERN = /(secret|password|api_key|apikey|token|private_key)/i;

export function ensureSettingDefaults() {
  const now = nowIso();
  for (const [group, obj] of Object.entries(SETTING_DEFAULTS)) {
    for (const [key, value] of Object.entries(obj)) {
      const fullKey = `${group}.${key}`;
      const existing = get('SELECT key FROM settings WHERE key = ?', fullKey);
      if (!existing) {
        run(
          'INSERT INTO settings (key, value, group_name, updated_at, updated_by) VALUES (?, ?, ?, ?, NULL)',
          fullKey,
          JSON.stringify(value),
          group,
          now,
        );
      }
    }
  }
}

export function getGroup(group) {
  const defaults = SETTING_DEFAULTS[group];
  if (!defaults) throw validationError(`Unknown settings group: ${group}`);
  const out = { ...defaults };
  const rows = all('SELECT key, value FROM settings WHERE group_name = ?', group);
  for (const row of rows) {
    const short = row.key.startsWith(`${group}.`) ? row.key.slice(group.length + 1) : row.key;
    if (short in out) out[short] = parseJson(row.value, out[short]);
  }
  return out;
}

function coerceLike(defaultValue, value) {
  if (typeof defaultValue === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === 1 || value === '1') return true;
    if (value === 'false' || value === 0 || value === '0') return false;
    throw new Error('must be true or false');
  }
  if (typeof defaultValue === 'number') {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error('must be a number');
    return n;
  }
  if (Array.isArray(defaultValue)) {
    if (!Array.isArray(value)) throw new Error('must be a list');
    return value.map((v) => String(v));
  }
  if (defaultValue && typeof defaultValue === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('must be an object');
    const merged = { ...defaultValue };
    for (const k of Object.keys(defaultValue)) {
      if (k in value) merged[k] = coerceLike(defaultValue[k], value[k]);
    }
    return merged;
  }
  return String(value ?? '').slice(0, 5000);
}

/** Validate and store a partial or full group. Only known keys are accepted. */
export function setGroup(group, patch, actorId = null) {
  const defaults = SETTING_DEFAULTS[group];
  if (!defaults) throw validationError(`Unknown settings group: ${group}`);
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw validationError('Settings must be an object');
  }
  const errors = {};
  const clean = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in defaults)) {
      errors[key] = 'Unknown setting';
      continue;
    }
    if (SECRET_KEY_PATTERN.test(key)) {
      errors[key] = 'Secrets cannot be stored in settings. Use environment variables.';
      continue;
    }
    try {
      clean[key] = coerceLike(defaults[key], value);
    } catch (e) {
      errors[key] = e.message;
    }
  }
  if (Object.keys(errors).length) throw validationError('Invalid settings', errors);
  const now = nowIso();
  const current = getGroup(group);
  const next = { ...current, ...clean };

  // Semantic validation for key groups.
  const check = (cond, key, msg) => {
    if (!cond) errors[key] = msg;
  };
  if (group === 'appearance') {
    check(/^#[0-9a-fA-F]{6}$/.test(next.accent), 'accent', 'Must be a hex color like #c0563b');
    check(/^#[0-9a-fA-F]{6}$/.test(next.ink), 'ink', 'Must be a hex color');
    check(/^#[0-9a-fA-F]{6}$/.test(next.paper), 'paper', 'Must be a hex color');
    check(['serif', 'sans'].includes(next.display_font), 'display_font', 'Use serif or sans');
  }
  if (group === 'payments') {
    check(['mock', 'stripe'].includes(next.provider), 'provider', 'Unsupported provider');
    if (next.provider === 'stripe' && next.test_mode === false && !config.stripeSecretKey) {
      check(false, 'provider', 'Stripe live mode needs STRIPE_SECRET_KEY in the environment');
    }
  }
  if (group === 'email') {
    check(['console', 'resend'].includes(next.provider), 'provider', 'Use console or resend');
    check(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(next.from_email), 'from_email', 'Enter a valid email address');
  }
  if (group === 'ai') {
    check(['none', 'openai', 'openai_compatible', 'openrouter', 'anthropic_compatible'].includes(next.provider), 'provider', 'Unsupported AI provider');
    check(next.temperature >= 0 && next.temperature <= 2, 'temperature', 'Must be between 0 and 2');
  }
  if (group === 'tax') {
    check(next.prices_include_tax === true || next.prices_include_tax === false, 'prices_include_tax', 'Must be true or false');
  }
  if (group === 'store') {
    check(next.name.trim().length > 0, 'name', 'Store name is required');
    check(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(next.support_email), 'support_email', 'Enter a valid email address');
    check(/^[A-Z]{3}$/.test(next.base_currency), 'base_currency', 'Use a 3-letter currency code like USD');
  }
  if (Object.keys(errors).length) throw validationError('Invalid settings', errors);

  for (const [key, value] of Object.entries(clean)) {
    const fullKey = `${group}.${key}`;
    const existing = get('SELECT key FROM settings WHERE key = ?', fullKey);
    if (existing) {
      run('UPDATE settings SET value = ?, updated_at = ?, updated_by = ? WHERE key = ?', JSON.stringify(value), now, actorId, fullKey);
    } else {
      run('INSERT INTO settings (key, value, group_name, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)', fullKey, JSON.stringify(value), group, now, actorId);
    }
  }
  return getGroup(group);
}

export function getAllGroups() {
  return Object.fromEntries(Object.keys(SETTING_DEFAULTS).map((g) => [g, getGroup(g)]));
}

export function getPublicSettings() {
  const store = getGroup('store');
  const appearance = getGroup('appearance');
  const maintenance = getGroup('maintenance');
  const seo = getGroup('seo');
  const payments = getGroup('payments');
  const business = getGroup('business');
  const shipping = getGroup('shipping');
  const tax = getGroup('tax');
  const currencies = all('SELECT code, name, symbol, rate FROM currencies WHERE is_active = 1 ORDER BY position, code');
  return {
    store,
    appearance,
    maintenance: { enabled: !!maintenance.enabled, message: maintenance.message },
    seo: { index_enabled: !!seo.index_enabled },
    payments: {
      provider: payments.provider,
      test_mode: !!payments.test_mode,
      publishable_key: payments.provider === 'stripe' ? payments.stripe_publishable_key || config.stripePublishableKey : '',
    },
    business: {
      legal_name: business.legal_name,
      email: business.email,
      phone: business.phone,
      address_line1: business.address_line1,
      address_line2: business.address_line2,
      city: business.city,
      region: business.region,
      postal_code: business.postal_code,
      country: business.country,
      registration_number: business.registration_number,
      vat_number: business.vat_number,
    },
    shipping: { free_shipping_threshold_cents: shipping.free_shipping_threshold_cents },
    tax: { prices_include_tax: !!tax.prices_include_tax },
    currencies,
  };
}

export function isMaintenanceOn() {
  return !!getGroup('maintenance').enabled;
}
