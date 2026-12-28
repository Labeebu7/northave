import { config } from './config.js';
import { closeDb } from './db.js';
import { createApp } from './app.js';
import { logger, logError } from './lib/logger.js';
import { seedAll } from './services/seed.js';
import { provisionInitialAdmin } from './services/bootstrap.js';
import { ensureJobHandlers, ensureRecurringJobs } from './services/jobHandlers.js';
import { runDueJobs } from './services/jobs.js';

seedAll();
ensureJobHandlers();

const bootstrap = provisionInitialAdmin();
if (bootstrap.created) {
  if (bootstrap.generated) {
    console.warn('==============================================================');
    console.warn(` Initial administrator created: ${bootstrap.email}`);
    console.warn(` One-time password: ${bootstrap.password}`);
    console.warn(' Sign in at /account/login with the admin email and change this password immediately.');
    console.warn(' This password is shown once and is not stored anywhere.');
    console.warn('==============================================================');
  } else {
    logger.info('admin_bootstrapped', { email: bootstrap.email });
  }
} else if (bootstrap.reason && bootstrap.reason !== 'An administrator already exists.') {
  logger.warn('admin_bootstrap_skipped', { reason: bootstrap.reason });
}

const app = createApp();
const host = process.env.HOST || '127.0.0.1';
const server = app.listen(config.port, host, () => {
  logger.info('server_started', { host, port: config.port, env: config.env, appUrl: config.appUrl });
});

let timer = null;
if (config.jobsEnabled) {
  const tick = async () => {
    try {
      ensureRecurringJobs();
      await runDueJobs(10);
    } catch (err) {
      logError('error', 'worker_tick_failed', err);
    }
  };
  tick();
  timer = setInterval(tick, config.jobsIntervalMs);
  logger.info('job_worker_started', { intervalMs: config.jobsIntervalMs });
}

function shutdown(signal) {
  logger.info('server_stopping', { signal });
  if (timer) clearInterval(timer);
  server.close(() => {
    closeDb();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
