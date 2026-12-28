import { closeDb } from '../db.js';
import { createBackup, backupFilePath } from '../services/backup.js';
import { config } from '../config.js';

const backup = createBackup({ kind: 'manual' });
console.log(`Backup created: ${backup.filename} (${backup.size_bytes} bytes) at ${backupFilePath(backup)}`);
console.log(`Retention: ${config.backupRetentionDays} days.`);
closeDb();
