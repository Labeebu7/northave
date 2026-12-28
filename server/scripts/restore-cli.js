// Restore a backup file over the live database.
// Usage: npm run restore -- data/backups/<file>.db
// Stop the server before restoring.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

const source = process.argv[2];
if (!source) {
  console.error('Usage: node server/scripts/restore-cli.js <path-to-backup.db>');
  console.error('Stop the server before restoring. The current database is saved as a safety copy.');
  process.exit(1);
}
const src = path.resolve(process.cwd(), source);
if (!fs.existsSync(src)) {
  console.error(`Backup file not found: ${src}`);
  process.exit(1);
}
// Quick sanity check: SQLite files start with "SQLite format 3".
const header = Buffer.alloc(15);
const fd = fs.openSync(src, 'r');
fs.readSync(fd, header, 0, 15, 0);
fs.closeSync(fd);
if (header.toString('utf8') !== 'SQLite format 3') {
  console.error('This file is not a SQLite database backup.');
  process.exit(1);
}
if (fs.existsSync(config.dbPath)) {
  const safety = `${config.dbPath}.before-restore-${Date.now()}`;
  fs.copyFileSync(config.dbPath, safety);
  console.log(`Current database saved to ${safety}`);
}
for (const suffix of ['-wal', '-shm']) {
  const extra = `${config.dbPath}${suffix}`;
  if (fs.existsSync(extra)) fs.unlinkSync(extra);
}
fs.copyFileSync(src, config.dbPath);
console.log(`Restored ${src} -> ${config.dbPath}`);
console.log('Start the server and check Admin → System → Health.');
