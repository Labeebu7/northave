import { tooMany } from './http.js';

const buckets = new Map();

/** Fixed-window in-memory rate limiter (single instance). Documented in SECURITY.md. */
export function rateLimit({ windowMs = 60_000, max = 60, prefix = 'rl', keyFn, message } = {}) {
  return (req, res, next) => {
    const now = Date.now();
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const key = `${prefix}:${keyFn ? keyFn(req) : ip}`;
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.set('Retry-After', String(retryAfter));
      return next(tooMany(message || `Too many requests. Try again in ${retryAfter} seconds.`));
    }
    return next();
  };
}

export function resetRateLimits() {
  buckets.clear();
}

// Periodic cleanup so the map does not grow without bound.
const cleanup = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}, 60_000);
if (typeof cleanup.unref === 'function') cleanup.unref();
