import { validationError } from './http.js';
import { slugify } from './util.js';

/** Parse input with a Zod schema; throws a 422 ApiError with field details. */
export function parse(schema, data) {
  const result = schema.safeParse(data ?? {});
  if (!result.success) {
    const details = {};
    for (const issue of result.error.issues) {
      const path = issue.path.join('.') || '_';
      if (!details[path]) details[path] = issue.message;
    }
    throw validationError('Please correct the highlighted fields.', details);
  }
  return result.data;
}

export function isEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim()) && value.length <= 254;
}

export function isIsoCountry(value) {
  return typeof value === 'string' && /^[A-Z]{2}$/.test(value);
}

export function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < 10) return 'Use at least 10 characters.';
  if (password.length > 200) return 'Use 200 characters or fewer.';
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return 'Include at least one letter and one number.';
  return null;
}

/** Make a unique slug within a table, appending -2, -3 ... when needed. */
export function uniqueSlug(table, desired, excludeId = null) {
  const base = slugify(desired) || 'item';
  let candidate = base;
  let i = 1;
  // table name comes from internal code, never from user input.
  const sql = excludeId ? `SELECT id FROM ${table} WHERE slug = ? AND id != ?` : `SELECT id FROM ${table} WHERE slug = ?`;
  const { get } = dbRef;
  while (excludeId ? get(sql, candidate, excludeId) : get(sql, candidate)) {
    i += 1;
    candidate = `${base}-${i}`;
  }
  return candidate;
}

// Late-bound db reference to avoid an import cycle at module init.
import * as dbRef from '../db.js';
