import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { db, get, all, run } from '../db.js';
import { nowIso, randomCode } from '../lib/util.js';
import { logError } from '../lib/logger.js';

/** Create a consistent SQLite backup using VACUUM INTO. */
export function createBackup({ kind = 'manual', actorId = null } = {}) {
  fs.mkdirSync(config.backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
  const filename = `northave-${stamp}-${kind}-${randomCode(3).toLowerCase()}.db`;
  const target = path.join(config.backupDir, filename);
  const escaped = target.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  const size = fs.statSync(target).size;
  const res = run(
    "INSERT INTO backups (filename, size_bytes, kind, status, created_by, created_at) VALUES (?, ?, ?, 'completed', ?, ?)",
    filename,
    size,
    kind,
    actorId,
    nowIso(),
  );
  pruneBackups();
  return get('SELECT * FROM backups WHERE id = ?', Number(res.lastInsertRowid));
}

/** Remove backups older than the retention window (files and rows). */
export function pruneBackups() {
  try {
    const cutoff = new Date(Date.now() - config.backupRetentionDays * 86400_000).toISOString();
    const old = all('SELECT * FROM backups WHERE created_at < ?', cutoff);
    for (const b of old) {
      const file = path.join(config.backupDir, path.basename(b.filename));
      try {
        if (fs.existsSync(file)) fs.unlinkSync(file);
      } catch (err) {
        logError('warn', 'backup_prune_file_failed', err, { filename: b.filename });
      }
      run('DELETE FROM backups WHERE id = ?', b.id);
    }
    return old.length;
  } catch (err) {
    logError('warn', 'backup_prune_failed', err);
    return 0;
  }
}

export function backupFilePath(backup) {
  const file = path.join(config.backupDir, path.basename(backup.filename));
  return fs.existsSync(file) ? file : null;
}

export function listBackups() {
  return all('SELECT * FROM backups ORDER BY id DESC LIMIT 100').map((b) => ({
    ...b,
    exists: !!backupFilePath(b),
  }));
}

export function lastBackup() {
  return get("SELECT * FROM backups WHERE status = 'completed' ORDER BY id DESC LIMIT 1");
}
