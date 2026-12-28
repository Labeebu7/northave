import { config } from '../config.js';
import { run } from '../db.js';
import { nowIso } from './util.js';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[config.logLevel] ?? LEVELS.info;

function write(level, message, meta) {
  if (LEVELS[level] < threshold) return;
  const entry = { ts: nowIso(), level, msg: message, ...(meta || {}) };
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (msg, meta) => write('debug', msg, meta),
  info: (msg, meta) => write('info', msg, meta),
  warn: (msg, meta) => write('warn', msg, meta),
  error: (msg, meta) => write('error', msg, meta),
};

/** Persist an application error for the admin error monitor. Never throws. */
export function logError(level, message, err, context = {}, requestId = '') {
  try {
    write(level, message, { error: err?.message, requestId, ...context });
    if (config.isTest && level !== 'error') return;
    run(
      `INSERT INTO error_logs (level, message, stack, context, request_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      level,
      String(message).slice(0, 500),
      String(err?.stack || err?.message || '').slice(0, 4000),
      JSON.stringify(context || {}).slice(0, 4000),
      requestId || '',
      nowIso(),
    );
  } catch {
    /* logging must never crash the app */
  }
}
