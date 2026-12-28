import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config, ROOT } from './config.js';

const schema = fs.readFileSync(path.join(ROOT, 'server', 'schema.sql'), 'utf8');

let conn = null;

function open() {
  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  const c = new DatabaseSync(config.dbPath);
  c.exec('PRAGMA journal_mode = WAL;');
  c.exec('PRAGMA foreign_keys = ON;');
  c.exec('PRAGMA busy_timeout = 5000;');
  c.exec(schema);
  return c;
}

function current() {
  if (!conn) conn = open();
  return conn;
}

conn = open();

// Facade kept as `db` so existing code (e.g. VACUUM INTO in backup.js) keeps working after a snapshot swap.
export const db = {
  prepare: (sql) => current().prepare(sql),
  exec: (sql) => current().exec(sql),
  close: () => current().close(),
};

/** Run a SELECT that returns one row (or undefined). */
export function get(sql, ...params) {
  return current().prepare(sql).get(...params);
}

/** Run a SELECT that returns all rows. */
export function all(sql, ...params) {
  return current().prepare(sql).all(...params);
}

/** Run an INSERT/UPDATE/DELETE. Returns { changes, lastInsertRowid }. */
export function run(sql, ...params) {
  return current().prepare(sql).run(...params);
}

/** Run a function inside a transaction. Nested calls reuse the outer transaction. */
let txDepth = 0;
export function tx(fn) {
  if (txDepth > 0) return fn();
  txDepth += 1;
  const c = current();
  c.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    c.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      c.exec('ROLLBACK');
    } catch {
      /* ignore rollback failure */
    }
    throw err;
  } finally {
    txDepth -= 1;
  }
}

export function parseJson(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function closeDb() {
  try {
    conn?.close();
  } catch {
    /* already closed */
  }
  conn = null;
}

/** Close the connection and reopen from the file at config.dbPath (used after a snapshot swap). */
export function reopenDb() {
  closeDb();
  conn = open();
}

/** Number of rows changed on this connection. Used to detect writes before saving a snapshot. */
export function changeCounter() {
  return current().prepare('SELECT total_changes() AS c').get().c;
}

/** Flush the write-ahead log into the main database file so the file can be copied safely. */
export function checkpointForSnapshot() {
  current().exec('PRAGMA wal_checkpoint(TRUNCATE)');
}
