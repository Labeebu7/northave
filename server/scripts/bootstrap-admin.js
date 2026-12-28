import { config } from '../config.js';
import { closeDb } from '../db.js';
import { seedAll } from '../services/seed.js';
import { provisionInitialAdmin } from '../services/bootstrap.js';

seedAll();
const result = provisionInitialAdmin();
if (result.created) {
  console.log(`Initial administrator ready: ${result.email}`);
  if (result.password) {
    console.log(`One-time password: ${result.password}`);
    console.log('Sign in at /account/login with the admin email and change this password immediately. It is shown once.');
  } else {
    console.log('Password was taken from ADMIN_BOOTSTRAP_PASSWORD.');
  }
} else {
  console.log(`No administrator created: ${result.reason}`);
  if (result.reason === 'ADMIN_EMAIL is not set.') console.log('Set ADMIN_EMAIL (and optionally ADMIN_BOOTSTRAP_PASSWORD) in .env, then run again.');
}
console.log(`Database: ${config.dbPath}`);
closeDb();
