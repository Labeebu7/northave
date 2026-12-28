// Vercel serverless entry point for the NORTHAVE API and dynamic routes.
// Local hosting uses server/index.js; Vercel uses this file (see vercel.json).
import { config } from '../server/config.js';
import { createApp } from '../server/app.js';
import { cloudEnabled, beginRequest } from '../server/lib/cloudStore.js';
import { seedAll } from '../server/services/seed.js';
import { provisionInitialAdmin } from '../server/services/bootstrap.js';

const app = createApp();

function freshInstall() {
  seedAll();
  const boot = provisionInitialAdmin();
  if (boot.created && boot.generated) {
    console.warn(`Initial administrator created once: ${boot.email}. Sign in and change the password.`);
  }
}

if (!cloudEnabled()) {
  // No MongoDB configured (local run or preview): behave like server/index.js.
  freshInstall();
}

function sendError(res, status, code, message) {
  if (res.headersSent) {
    res.end();
    return;
  }
  const body = JSON.stringify({ error: { code, message } });
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

export default async function handler(req, res) {
  if (!cloudEnabled()) {
    app(req, res);
    return;
  }
  let lease;
  try {
    lease = await beginRequest(freshInstall);
  } catch (err) {
    console.error('cloud_store_unavailable', err);
    sendError(res, 503, 'store_unavailable', 'The store is starting. Please try again in a moment.');
    return;
  }
  if (lease.busy) {
    sendError(res, 503, 'store_busy', 'The store is busy right now. Please try again.');
    return;
  }
  await new Promise((resolve) => {
    let ending = false;
    const origEnd = res.end.bind(res);
    res.end = (...args) => {
      if (ending) return origEnd(...args);
      ending = true;
      // Save the snapshot before the response leaves the server.
      lease.commit().then(
        () => {
          origEnd(...args);
          resolve();
        },
        (err) => {
          console.error('cloud_store_save_failed', err);
          lease.abort().catch(() => {});
          // Nothing was saved, so do not confirm the action to the browser.
          try {
            const body = JSON.stringify({
              error: { code: 'save_failed', message: 'Your change could not be saved. Please try again.' },
            });
            res.statusCode = 500;
            res.removeHeader('Content-Length');
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Content-Length', Buffer.byteLength(body));
            origEnd(body);
          } catch {
            origEnd();
          }
          resolve();
        },
      );
    };
    try {
      app(req, res);
    } catch (err) {
      console.error('request_failed', err);
      lease.abort().catch(() => {});
      sendError(res, 500, 'server_error', 'Something went wrong. Please try again.');
      resolve();
    }
  });
}
