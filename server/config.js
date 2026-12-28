import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Load .env when present (never overrides variables already set by the shell).
try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  /* no .env file - fine */
}

function bool(v, fallback) {
  if (v === undefined || v === null || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
}

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function resolvePath(p, fallback) {
  const value = p && String(p).trim() ? String(p).trim() : fallback;
  return path.isAbsolute(value) ? value : path.resolve(ROOT, value);
}

const env = process.env.NODE_ENV || 'development';
// Vercel (and similar serverless hosts) give a read-only project folder and a writable /tmp only.
const onVercel = Boolean(process.env.VERCEL);

const dbPath =
  process.env.DATABASE_PATH && String(process.env.DATABASE_PATH).trim()
    ? resolvePath(process.env.DATABASE_PATH, './data/northave.db')
    : path.join(onVercel ? '/tmp/northave' : path.resolve(ROOT, 'data'), 'northave.db');
const dataDir = path.dirname(dbPath);
const uploadsDir = onVercel ? path.join(dataDir, 'uploads') : path.resolve(ROOT, 'uploads');
const backupDir = onVercel ? path.join(dataDir, 'backups') : path.resolve(ROOT, 'data/backups');

export const config = {
  root: ROOT,
  env,
  isProd: env === 'production',
  isTest: env === 'test',
  onVercel,
  version: '1.0.0',
  port: num(process.env.PORT, 4000),
  appUrl: (process.env.APP_URL || 'http://127.0.0.1:4000').replace(/\/+$/, ''),
  dbPath,
  dataDir,
  uploadsDir,
  backupDir,
  clientDist: path.resolve(ROOT, 'client/dist'),
  // Serverless data store: MongoDB holds the database snapshots (see lib/cloudStore.js).
  mongoUri: process.env.MONGODB_URI || '',
  mongoDb: process.env.MONGODB_DB || 'northave',
  // Vercel Blob stores uploaded product images on serverless hosting (optional locally).
  blobToken: process.env.BLOB_READ_WRITE_TOKEN || '',
  sessionSecret: process.env.SESSION_SECRET || 'dev-session-secret-change-me',
  invitePepper: process.env.ADMIN_INVITE_PEPPER || 'dev-invite-pepper-change-me',
  cronSecret: process.env.CRON_SECRET || 'dev-cron-secret-change-me',
  adminEmail: (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  adminBootstrapPassword: process.env.ADMIN_BOOTSTRAP_PASSWORD || '',
  paymentProvider: process.env.PAYMENT_PROVIDER || 'mock',
  paymentTestMode: bool(process.env.PAYMENT_TEST_MODE, true),
  paymentWebhookSecret: process.env.PAYMENT_WEBHOOK_SECRET || 'dev-payment-webhook-secret',
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY || '',
  supplierWebhookSecret: process.env.SUPPLIER_WEBHOOK_SECRET || 'dev-supplier-webhook-secret',
  printfulApiKey: process.env.PRINTFUL_API_KEY || '',
  printfulStoreId: process.env.PRINTFUL_STORE_ID || '',
  aiApiKey: process.env.AI_API_KEY || '',
  aiBaseUrl: (process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
  aiModel: process.env.AI_MODEL || '',
  emailProvider: process.env.EMAIL_PROVIDER || 'console',
  emailFrom: process.env.EMAIL_FROM || 'hello@example.com',
  resendApiKey: process.env.RESEND_API_KEY || '',
  jobsEnabled: bool(process.env.JOBS_ENABLED, true),
  jobsIntervalMs: num(process.env.JOBS_INTERVAL_MS, 15000),
  logLevel: process.env.LOG_LEVEL || 'info',
  backupRetentionDays: num(process.env.BACKUP_RETENTION_DAYS, 14),
  ebayClientId: process.env.EBAY_CLIENT_ID || '',
  ebayClientSecret: process.env.EBAY_CLIENT_SECRET || '',
  keepaApiKey: process.env.KEEPA_API_KEY || '',
  serpApiKey: process.env.SERPAPI_KEY || '',
  dataForSeoLogin: process.env.DATAFORSEO_LOGIN || '',
  dataForSeoPassword: process.env.DATAFORSEO_PASSWORD || '',
  printfulCatalogToken: process.env.PRINTFUL_CATALOG_TOKEN || '',
};

for (const dir of [config.dataDir, config.backupDir, config.uploadsDir]) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* directory may already exist or the host is read-only */
  }
}
