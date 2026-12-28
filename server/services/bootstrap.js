import { get, run, tx } from '../db.js';
import { config } from '../config.js';
import { hashPassword } from '../lib/auth.js';
import { nowIso, randomToken } from '../lib/util.js';
import { auditSystem } from '../lib/audit.js';

function generateStrongPassword() {
  // 18 random hex characters plus a mixed-case suffix: avoids ambiguous characters and meets policy.
  return `${randomToken(9)}-Aa1`;
}

/**
 * Provision the first administrator from ADMIN_EMAIL when no administrator exists.
 * The password comes from ADMIN_BOOTSTRAP_PASSWORD, or is generated and returned once
 * so it can be printed to the server log / terminal. Never exposed through any API.
 */
export function provisionInitialAdmin() {
  const adminCount = get("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").c;
  if (adminCount > 0) return { created: false, reason: 'An administrator already exists.' };
  if (!config.adminEmail) return { created: false, reason: 'ADMIN_EMAIL is not set.' };
  const email = config.adminEmail;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { created: false, reason: 'ADMIN_EMAIL is not a valid email address.' };
  const ownerRole = get("SELECT id FROM roles WHERE name = 'owner'");
  const password = config.adminBootstrapPassword || generateStrongPassword();
  const generated = !config.adminBootstrapPassword;
  const now = nowIso();
  const existing = get('SELECT * FROM users WHERE email = ?', email);
  tx(() => {
    if (existing) {
      run("UPDATE users SET role = 'admin', role_id = ?, status = 'active', password_hash = ?, updated_at = ? WHERE id = ?", ownerRole?.id || null, hashPassword(password), now, existing.id);
    } else {
      run(
        "INSERT INTO users (email, password_hash, name, role, role_id, status, created_at, updated_at) VALUES (?, ?, 'Administrator', 'admin', ?, 'active', ?, ?)",
        email, hashPassword(password), ownerRole?.id || null, now, now,
      );
    }
  });
  auditSystem('admin.bootstrap', 'user', email, `Initial administrator provisioned for ${email}`);
  return { created: true, email, password: generated ? password : null, generated };
}
