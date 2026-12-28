const STD_TONES = {
  success: ['paid', 'captured', 'active', 'done', 'delivered', 'completed', 'resolved', 'approved', 'processed', 'published', 'subscribed', 'ok', 'in_stock'],
  warn: ['pending', 'pending_payment', 'requested', 'in_review', 'open', 'queued', 'running', 'awaiting_customer', 'awaiting_supplier', 'payment_review', 'on_hold', 'partially_refunded', 'medium', 'pending_payment', 'planned', 'low'],
  danger: ['failed', 'cancelled', 'dead', 'rejected', 'disabled', 'error', 'high', 'urgent', 'out_of_stock', 'critical', 'maintenance'],
  info: ['confirmed', 'processing', 'submitted_to_supplier', 'supplier_accepted', 'fulfilled', 'shipped', 'in_transit', 'published', 'important'],
  neutral: ['draft', 'archived', 'inactive', 'closed', 'void', 'low_risk'],
};

export function toneForStatus(status) {
  const s = String(status || '').toLowerCase();
  for (const [tone, values] of Object.entries(STD_TONES)) {
    if (values.includes(s)) return tone;
  }
  return 'neutral';
}

export function humanize(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatDate(iso, withTime = false) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const opts = withTime ? { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' } : { year: 'numeric', month: 'short', day: 'numeric' };
  return d.toLocaleDateString('en-GB', opts);
}

export function formatDateTime(iso) {
  return formatDate(iso, true);
}

export function formatShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { month: 'short', day: 'numeric' });
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/** Convert a dollar input string to integer cents. */
export function dollarsToCents(value) {
  const cleaned = String(value ?? '').replace(/[^0-9.]/g, '');
  const n = Number.parseFloat(cleaned);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

/** Convert integer cents to a dollar input string. */
export function centsToDollars(cents) {
  if (cents === null || cents === undefined || cents === '') return '';
  return (Number(cents) / 100).toFixed(2);
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

/** Fetch wrapper hook: loading / data / error with reload. */
export function useApiData(fetcher, deps = []) {
  // Kept in store.jsx; re-exported here for convenience.
  throw new Error('Use useApi from lib/store.jsx');
}
