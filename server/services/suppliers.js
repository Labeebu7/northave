import { config } from '../config.js';
import { get, all, run, tx, parseJson } from '../db.js';
import { notFound } from '../lib/http.js';
import { nowIso, randomCode } from '../lib/util.js';
import { logMovement } from './inventory.js';

export const SUPPLIER_ADAPTERS = [
  { id: 'mock', label: 'Simulated test supplier', description: 'Built-in test adapter. Accepts orders and returns stock from its local configuration.' },
  { id: 'manual', label: 'Manual fulfilment', description: 'Staff fulfil orders by hand. No external API.' },
  { id: 'printful', label: 'Printful', description: 'Print-on-demand API. Needs PRINTFUL_API_KEY and a Printful variant ID in the product supplier SKU.' },
];

const manualAdapter = {
  name: 'manual',
  label: 'Manual fulfilment',
  isConfigured: () => true,
  async testConnection() {
    return { ok: true, message: 'Manual fulfilment is always available.' };
  },
  async submitOrder() {
    return { mode: 'manual', message: 'Manual fulfilment — staff will pick, pack and ship this order.' };
  },
  async fetchInventory(products) {
    return products.map((p) => ({ supplier_sku: p.supplier_sku, stock: p.stock, cost_cents: p.cost_cents }));
  },
};

function mockAdapter(supplier) {
  const cfg = parseJson(supplier.config, {});
  return {
    name: 'mock',
    label: 'Simulated test supplier',
    isConfigured: () => true,
    async testConnection() {
      return { ok: true, message: 'Simulated supplier is connected and ready.' };
    },
    async submitOrder({ order }) {
      if (cfg.fail_next) {
        const next = { ...cfg };
        delete next.fail_next;
        run('UPDATE suppliers SET config = ?, updated_at = ? WHERE id = ?', JSON.stringify(next), nowIso(), supplier.id);
        throw new Error('Simulated supplier outage');
      }
      return { mode: 'accepted', reference: `MOCK-${randomCode(8)}`, message: `Accepted by simulated supplier for order ${order.order_number}` };
    },
    async fetchInventory(products) {
      const stock = cfg.stock || {};
      return products.map((p) => ({
        supplier_sku: p.supplier_sku,
        stock: Object.prototype.hasOwnProperty.call(stock, p.supplier_sku) ? Number(stock[p.supplier_sku]) : p.stock,
        cost_cents: p.cost_cents,
      }));
    },
  };
}

function printfulAdapter() {
  const key = config.printfulApiKey;
  const base = 'https://api.printful.com';
  return {
    name: 'printful',
    label: 'Printful',
    isConfigured: () => !!key,
    async testConnection() {
      if (!key) return { ok: false, message: 'PRINTFUL_API_KEY is not set.' };
      const res = await fetch(`${base}/stores`, { headers: { Authorization: `Bearer ${key}` } });
      if (!res.ok) throw new Error(`Printful responded with ${res.status}`);
      return { ok: true, message: 'Printful API key accepted.' };
    },
    async submitOrder({ order, items }) {
      if (!key) throw new Error('PRINTFUL_API_KEY is not set');
      const addr = order.shipping_address || {};
      const body = {
        external_id: order.order_number,
        recipient: {
          name: addr.full_name || '',
          address1: addr.line1 || '',
          address2: addr.line2 || '',
          city: addr.city || '',
          state_code: addr.region || '',
          country_code: addr.country || '',
          zip: addr.postal_code || '',
          email: order.email,
        },
        items: items.map((i) => ({
          variant_id: Number.parseInt(i.sku, 10) || Number.parseInt(String(i.supplier_sku || ''), 10) || 0,
          quantity: i.quantity,
          name: i.name,
        })),
      };
      const res = await fetch(`${base}/orders`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error?.message || `Printful responded with ${res.status}`);
      const ref = json?.result?.id ? `PF-${json.result.id}` : '';
      return { mode: 'accepted', reference: ref, message: 'Order accepted by Printful' };
    },
    async fetchInventory() {
      throw new Error('Printful does not expose real-time stock through its API. Adjust stock manually.');
    },
  };
}

export function getSupplierAdapter(supplier) {
  switch (supplier.adapter) {
    case 'mock':
      return mockAdapter(supplier);
    case 'printful':
      return printfulAdapter();
    case 'manual':
    default:
      return manualAdapter;
  }
}

const SECRET_KEY = /(secret|key|token|password)/i;
function stripSecrets(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  return Object.fromEntries(Object.entries(obj).filter(([k]) => !SECRET_KEY.test(k)));
}

export function serializeSupplier(row) {
  if (!row) return null;
  return { ...row, config: stripSecrets(parseJson(row.config, {})) };
}

export function adapterStatus(adapterId) {
  if (adapterId === 'printful') {
    return { configured: !!config.printfulApiKey, missing: config.printfulApiKey ? [] : ['PRINTFUL_API_KEY'] };
  }
  return { configured: true, missing: [] };
}

/** Pull stock levels from the supplier adapter and update linked products. */
export async function syncSupplierInventory(supplierId, { actorId = null } = {}) {
  const supplier = get('SELECT * FROM suppliers WHERE id = ?', supplierId);
  if (!supplier) throw notFound('Supplier not found');
  const adapter = getSupplierAdapter(supplier);
  const startedAt = nowIso();
  const logRes = run("INSERT INTO inventory_sync_logs (supplier_id, started_at, status) VALUES (?, ?, 'running')", supplier.id, startedAt);
  const logId = Number(logRes.lastInsertRowid);

  if (!adapter.isConfigured()) {
    const message = `${adapter.label} is awaiting configuration. Add the required environment variables, then sync again.`;
    run("UPDATE inventory_sync_logs SET finished_at = ?, status = 'awaiting_config', message = ? WHERE id = ?", nowIso(), message, logId);
    return { ok: false, awaiting_config: true, updated: 0, message };
  }

  try {
    const products = all('SELECT * FROM products WHERE supplier_id = ?', supplier.id);
    const updates = await adapter.fetchInventory(products);
    const now = nowIso();
    let updated = 0;
    tx(() => {
      for (const u of updates) {
        const p = products.find((x) => x.supplier_sku === u.supplier_sku || (u.supplier_sku === '' && x.id === u.product_id));
        if (!p) continue;
        const newStock = Math.max(p.reserved, Math.max(0, Math.trunc(Number(u.stock) || 0)));
        if (newStock !== p.stock) {
          run('UPDATE products SET stock = ?, updated_at = ? WHERE id = ?', newStock, now, p.id);
          logMovement(p.id, newStock - p.stock, 'supplier_sync', 'supplier', String(supplier.id), `Synced from ${supplier.name}`, actorId);
          updated += 1;
        }
        if (u.cost_cents !== undefined && u.cost_cents !== null && Math.max(0, Math.trunc(Number(u.cost_cents))) !== p.cost_cents) {
          run('UPDATE products SET cost_cents = ?, updated_at = ? WHERE id = ?', Math.max(0, Math.trunc(Number(u.cost_cents))), now, p.id);
        }
      }
    });
    run(
      "UPDATE inventory_sync_logs SET finished_at = ?, status = 'success', items_updated = ?, message = ? WHERE id = ?",
      nowIso(),
      updated,
      `Checked ${products.length} products and updated ${updated}.`,
      logId,
    );
    return { ok: true, updated, checked: products.length };
  } catch (err) {
    run("UPDATE inventory_sync_logs SET finished_at = ?, status = 'failed', message = ? WHERE id = ?", nowIso(), String(err.message || err).slice(0, 500), logId);
    throw err;
  }
}

/** Push local stock to a supplier (mock adapter only — test helper). */
export function setMockSupplierStock(supplierId, stockMap) {
  const supplier = get('SELECT * FROM suppliers WHERE id = ?', supplierId);
  if (!supplier) throw notFound('Supplier not found');
  const cfg = parseJson(supplier.config, {});
  cfg.stock = { ...(cfg.stock || {}), ...stockMap };
  run('UPDATE suppliers SET config = ?, updated_at = ? WHERE id = ?', JSON.stringify(cfg), nowIso(), supplier.id);
  return get('SELECT * FROM suppliers WHERE id = ?', supplier.id);
}
