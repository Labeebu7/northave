import { config } from '../config.js';
import { get, all, run } from '../db.js';
import { getGroup } from '../lib/settings.js';
import { nowIso, escapeHtml, formatMoney } from '../lib/util.js';
import { logger, logError } from '../lib/logger.js';

function layout(storeName, heading, bodyHtml) {
  return `<!doctype html><html><body style="margin:0;background:#f6f3ee;font-family:Arial,Helvetica,sans-serif;color:#15171b">
  <div style="max-width:600px;margin:0 auto;padding:32px 20px">
    <div style="font-size:13px;letter-spacing:3px;font-weight:700;margin-bottom:24px">${escapeHtml(storeName)}</div>
    <div style="background:#ffffff;border-radius:14px;padding:32px 28px;line-height:1.6">
      <h1 style="font-size:22px;margin:0 0 16px">${escapeHtml(heading)}</h1>
      ${bodyHtml}
    </div>
    <p style="font-size:12px;color:#6b6f76;margin-top:20px">This message was sent by ${escapeHtml(storeName)}. If you did not expect it, you can ignore it.</p>
  </div></body></html>`;
}

function emailPrefs() {
  const email = getGroup('email');
  const store = getGroup('store');
  const provider = email.provider === 'resend' && config.resendApiKey ? 'resend' : 'console';
  return {
    provider,
    fromName: email.from_name || store.name,
    fromEmail: email.from_email || config.emailFrom,
    storeName: store.name,
    supportEmail: store.support_email,
    appUrl: config.appUrl,
  };
}

/**
 * Send an email through the configured adapter. Logs every attempt to email_logs.
 * Never throws: email failures must not break business operations.
 */
export async function sendEmail({ to, subject, html, text = '', template = '' }) {
  const prefs = emailPrefs();
  const status = { provider: prefs.provider, status: 'sent', error: '' };
  try {
    if (prefs.provider === 'resend') {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.resendApiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: `${prefs.fromName} <${prefs.fromEmail}>`, to: [to], subject, html, text: text || undefined }),
      });
      if (!res.ok) {
        status.status = 'failed';
        status.error = `Resend responded with ${res.status}`;
      }
    } else {
      logger.info('email_console', { to, subject, template });
    }
  } catch (err) {
    status.status = 'failed';
    status.error = String(err.message || err).slice(0, 300);
    logError('error', 'email_send_failed', err, { template, to: String(to).slice(0, 5) + '***' });
  }
  try {
    run(
      'INSERT INTO email_logs (to_email, subject, template, provider, status, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      to,
      subject,
      template,
      status.provider,
      status.status,
      status.error,
      nowIso(),
    );
  } catch {
    /* ignore log failure */
  }
  return status;
}

export async function sendWelcome(user) {
  const p = emailPrefs();
  const html = layout(
    p.storeName,
    `Welcome, ${user.name || 'friend'}`,
    `<p>Thank you for creating an account at ${escapeHtml(p.storeName)}. You can now track orders, save favourites and check out faster.</p>
     <p><a href="${p.appUrl}/account" style="color:#c0563b">Go to your account</a></p>`,
  );
  return sendEmail({ to: user.email, subject: `Welcome to ${p.storeName}`, html, template: 'welcome' });
}

export async function sendOrderConfirmation(orderId) {
  const p = emailPrefs();
  const order = get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) return { status: 'skipped', provider: p.provider, error: 'Order not found' };
  const items = all('SELECT * FROM order_items WHERE order_id = ?', orderId);
  const rows = items
    .map(
      (i) =>
        `<tr><td style="padding:8px 0">${escapeHtml(i.name)} × ${i.quantity}</td><td align="right" style="padding:8px 0">${formatMoney(i.total_cents, order.currency)}</td></tr>`,
    )
    .join('');
  const html = layout(
    p.storeName,
    `Order ${order.order_number} confirmed`,
    `<p>Thank you for your order. We are preparing it now.</p>
     <table style="width:100%;border-collapse:collapse;margin:16px 0">${rows}
       <tr><td style="padding-top:12px">Subtotal</td><td align="right">${formatMoney(order.subtotal_cents, order.currency)}</td></tr>
       ${order.discount_cents ? `<tr><td>Discount</td><td align="right">−${formatMoney(order.discount_cents, order.currency)}</td></tr>` : ''}
       <tr><td>Shipping</td><td align="right">${formatMoney(order.shipping_cents, order.currency)}</td></tr>
       <tr><td>Tax</td><td align="right">${formatMoney(order.tax_cents, order.currency)}</td></tr>
       <tr><td style="font-weight:700;padding-top:8px">Total</td><td align="right" style="font-weight:700;padding-top:8px">${formatMoney(order.total_cents, order.currency)}</td></tr>
     </table>
     <p><a href="${p.appUrl}/track?order=${encodeURIComponent(order.order_number)}&email=${encodeURIComponent(order.email)}" style="color:#c0563b">Track your order</a></p>`,
  );
  return sendEmail({ to: order.email, subject: `Order ${order.order_number} confirmed`, html, template: 'order_confirmation' });
}

export async function sendShipmentNotification(orderId) {
  const p = emailPrefs();
  const order = get('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) return { status: 'skipped', provider: p.provider, error: 'Order not found' };
  const tracking = order.tracking_number
    ? `<p>Carrier: ${escapeHtml(order.carrier || 'Standard')}<br/>Tracking number: ${escapeHtml(order.tracking_number)}</p>
       ${order.tracking_url ? `<p><a href="${escapeHtml(order.tracking_url)}" style="color:#c0563b">Track the parcel</a></p>` : ''}`
    : '';
  const html = layout(
    p.storeName,
    `Order ${order.order_number} has shipped`,
    `<p>Your order is on its way.</p>${tracking}
     <p><a href="${p.appUrl}/track?order=${encodeURIComponent(order.order_number)}&email=${encodeURIComponent(order.email)}" style="color:#c0563b">View order status</a></p>`,
  );
  return sendEmail({ to: order.email, subject: `Order ${order.order_number} has shipped`, html, template: 'order_shipped' });
}

export async function sendRefundNotification(refundId) {
  const p = emailPrefs();
  const refund = get('SELECT * FROM refunds WHERE id = ?', refundId);
  if (!refund) return { status: 'skipped', provider: p.provider, error: 'Refund not found' };
  const order = get('SELECT * FROM orders WHERE id = ?', refund.order_id);
  if (!order) return { status: 'skipped', provider: p.provider, error: 'Order not found' };
  const html = layout(
    p.storeName,
    `Refund processed for ${order.order_number}`,
    `<p>We processed a refund of <strong>${formatMoney(refund.amount_cents, order.currency)}</strong> to your original payment method.</p>
     <p>Banks usually take 5–10 business days to show the credit.</p>`,
  );
  return sendEmail({ to: order.email, subject: `Refund processed for ${order.order_number}`, html, template: 'refund_processed' });
}

export async function sendInviteEmail(email, link, roleName, inviterName) {
  const p = emailPrefs();
  const html = layout(
    p.storeName,
    'You have been invited to the admin portal',
    `<p>${escapeHtml(inviterName || 'An administrator')} invited you to join the ${escapeHtml(p.storeName)} admin team with the role <strong>${escapeHtml(roleName)}</strong>.</p>
     <p><a href="${escapeHtml(link)}" style="color:#c0563b">Accept the invitation</a></p>
     <p>This link expires in 72 hours. If you were not expecting this invitation, ignore this email.</p>`,
  );
  return sendEmail({ to: email, subject: `Invitation to ${p.storeName} admin`, html, template: 'staff_invite' });
}

export async function sendPasswordResetEmail(email, link) {
  const p = emailPrefs();
  const html = layout(
    p.storeName,
    'Reset your password',
    `<p>Use the link below to choose a new password. The link expires in 30 minutes.</p>
     <p><a href="${escapeHtml(link)}" style="color:#c0563b">Reset password</a></p>`,
  );
  return sendEmail({ to: email, subject: `Reset your ${p.storeName} password`, html, template: 'password_reset' });
}

export async function sendTicketReply(ticket, body, byStaff) {
  const p = emailPrefs();
  const html = layout(
    p.storeName,
    `Update on ticket ${ticket.ticket_number}`,
    `<p>${escapeHtml(body)}</p>
     <p><a href="${p.appUrl}/support/${encodeURIComponent(ticket.ticket_number)}" style="color:#c0563b">View the conversation</a></p>`,
  );
  return sendEmail({
    to: ticket.email,
    subject: `Re: ${ticket.subject} [${ticket.ticket_number}]`,
    html,
    template: byStaff ? 'ticket_staff_reply' : 'ticket_received',
  });
}

export async function sendCaseUpdate(caseRow, message) {
  if (!caseRow.customer_email) return { status: 'skipped', provider: emailPrefs().provider, error: 'No customer email' };
  const p = emailPrefs();
  const html = layout(
    p.storeName,
    `Update on case ${caseRow.case_number}`,
    `<p>${escapeHtml(message)}</p><p>Reference: ${escapeHtml(caseRow.case_number)}</p>`,
  );
  return sendEmail({ to: caseRow.customer_email, subject: `Update on your request ${caseRow.case_number}`, html, template: 'case_update' });
}
