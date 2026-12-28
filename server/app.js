import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { ApiError } from './lib/http.js';
import { attachAuth, requireAdmin } from './lib/auth.js';
import { rateLimit } from './lib/rateLimit.js';
import { logger, logError } from './lib/logger.js';
import { getGroup, isMaintenanceOn } from './lib/settings.js';
import { randomToken } from './lib/util.js';
import { publicRouter } from './routes/public.js';
import { authRouter, accountRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { sitemapXml, robotsTxt, injectSeo } from './services/seo.js';
import { ensureJobHandlers } from './services/jobHandlers.js';

export function createApp() {
  ensureJobHandlers();
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

  // Request id + baseline security headers.
  app.use((req, res, next) => {
    req.id = randomToken(8);
    res.setHeader('X-Request-Id', req.id);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self "https://js.stripe.com")');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    if (config.isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' https://js.stripe.com; frame-src https://js.stripe.com https://hooks.stripe.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https://api.stripe.com; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
      );
    }
    next();
  });

  // Structured access log (disabled in tests to keep output clean).
  if (!config.isTest) {
    app.use((req, res, next) => {
      const started = Date.now();
      res.on('finish', () => {
        if (req.path.startsWith('/api') && req.path !== '/api/health') {
          logger.info('http', { method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - started, id: req.id });
        }
      });
      next();
    });
  }

  app.use(cookieParser());

  // Webhooks need the exact raw body for signature verification.
  app.use(
    '/api/webhooks',
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  // Lightweight CSRF protection: reject cross-origin state-changing API calls.
  app.use('/api', (req, _res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    if (req.path.startsWith('/webhooks') || req.path.startsWith('/cron')) return next();
    const origin = req.headers.origin;
    if (!origin) return next();
    try {
      if (new URL(origin).host === req.headers.host) return next();
    } catch {
      /* fall through */
    }
    return next(new ApiError(403, 'origin_mismatch', 'Cross-origin requests are not allowed.'));
  });

  app.use(attachAuth);

  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain').send(robotsTxt());
  });
  app.get('/sitemap.xml', (_req, res) => {
    res.type('application/xml').send(sitemapXml());
  });

  app.use('/uploads', express.static(config.uploadsDir, { fallthrough: false, index: false, maxAge: '7d' }));

  const api = express.Router();
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  api.use(rateLimit({ windowMs: 5 * 60_000, max: 1500, prefix: 'api', message: 'Too many requests. Please slow down.' }));

  // Maintenance gate for storefront APIs. Admin, webhooks and health stay available.
  api.use((req, _res, next) => {
    if (!isMaintenanceOn()) return next();
    const p = req.path;
    if (p === '/store' || p === '/health' || p.startsWith('/admin') || p.startsWith('/webhooks') || p.startsWith('/cron')) return next();
    if (req.admin) return next();
    const message = getGroup('maintenance').message || 'The store is under maintenance. Please check back soon.';
    return next(new ApiError(503, 'maintenance', message));
  });

  api.use('/auth', authRouter);
  api.use('/account', accountRouter);
  api.use('/admin', adminRouter);
  api.use(publicRouter);
  api.use((_req, _res, next) => next(new ApiError(404, 'not_found', 'Endpoint not found.')));
  app.use('/api', api);

  // Production frontend: static assets + SPA shell with server-injected SEO tags.
  const indexFile = path.join(config.clientDist, 'index.html');
  if (fs.existsSync(indexFile)) {
    app.use(
      express.static(config.clientDist, {
        index: false,
        setHeaders: (res, filePath) => {
          if (/\.(js|css|woff2?|jpg|jpeg|png|webp|svg|ico)$/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=604800');
        },
      }),
    );
    app.get(/^\/(?!api(?:\/|$)|uploads\/|sitemap\.xml|robots\.txt).*/, (req, res, next) => {
      try {
        const html = fs.readFileSync(indexFile, 'utf8');
        res.type('html').send(injectSeo(html, req.path));
      } catch (err) {
        next(err);
      }
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .type('text/plain')
        .send('NORTHAVE API is running.\n\nRun the frontend with "npm run dev" (http://127.0.0.1:5173) or build it with "npm run build".\n');
    });
  }

  // Central error handler.
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof ApiError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err)) {
      return res.status(400).json({ error: { code: 'invalid_json', message: 'Request body is not valid JSON.' } });
    }
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: { code: 'file_too_large', message: 'File is too large.' } });
    }
    const status = err?.status || err?.statusCode;
    if (status && status >= 400 && status < 500) {
      return res.status(status).json({ error: { code: 'not_found', message: 'Not found.' } });
    }
    logError('error', 'unhandled_error', err, { method: req.method, path: req.path }, req.id);
    return res.status(500).json({ error: { code: 'server_error', message: 'Something went wrong. Please try again.', request_id: req.id } });
  });

  return app;
}
