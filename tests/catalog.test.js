import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupEnv, startTestApp, loginAdmin, makeClient } from './helpers.js';

const dir = setupEnv('catalog');
let ctx;
let admin;

before(async () => {
  const { config } = await import('../server/config.js');
  ctx = await startTestApp(dir, config);
  admin = makeClient(ctx.base);
  await loginAdmin(admin);
});

after(async () => {
  await ctx.stop();
});

test('public storefront catalogue, search, categories and collections', async () => {
  const api = makeClient(ctx.base);
  const store = await api.get('/api/store');
  assert.equal(store.status, 200);
  assert.equal(store.body.store.name, 'NORTHAVE');
  assert.ok(store.body.currencies.length >= 4);
  assert.ok(!JSON.stringify(store.body).includes('sessionSecret'));

  const list = await api.get('/api/products?limit=3');
  assert.equal(list.status, 200);
  assert.equal(list.body.items.length, 3);
  assert.ok(list.body.total >= 5);
  assert.equal(list.body.items[0].cost_cents, undefined, 'cost must never be exposed publicly');
  assert.equal(list.body.items[0].supplier_id, undefined);

  const sorted = await api.get('/api/products?sort=price_desc&limit=20');
  const prices = sorted.body.items.map((p) => p.price_cents);
  assert.deepEqual(prices, [...prices].sort((a, b) => b - a));

  const search = await api.get('/api/products?q=stoneware');
  assert.ok(search.body.items.some((p) => p.slug === 'kiln-stoneware-mug'));

  const cats = await api.get('/api/categories');
  assert.ok(cats.body.items.some((c) => c.slug === 'carry' && c.product_count >= 2));

  const byCat = await api.get('/api/products?category=home');
  assert.ok(byCat.body.items.every((p) => p.category.slug === 'home'));

  const col = await api.get('/api/collections/everyday-carry');
  assert.equal(col.status, 200);
  assert.ok(col.body.products.length >= 2);

  const detail = await api.get('/api/products/ardent-weekender-bag');
  assert.equal(detail.status, 200);
  assert.equal(detail.body.product.sku, 'NH-CAR-WKND');
  assert.ok(Array.isArray(detail.body.related));

  const missing = await api.get('/api/products/does-not-exist');
  assert.equal(missing.status, 404);

  const pages = await api.get('/api/pages');
  assert.ok(pages.body.items.some((p) => p.slug === 'privacy-policy'));
  const privacy = await api.get('/api/pages/privacy-policy');
  assert.equal(privacy.status, 200);
  assert.ok(!privacy.body.page.body.includes('{{legal_name}}'), 'placeholders are filled');

  const nav = await api.get('/api/navigation');
  assert.ok(nav.body.header.length >= 3);
  assert.ok(nav.body.footer_legal.length >= 3);

  const home = await api.get('/api/home');
  assert.ok(home.body.sections.length >= 5);
  const featured = home.body.sections.find((s) => s.type === 'featured_products');
  assert.ok(featured.products.length >= 1);
});

test('admin product CRUD, validation and inventory adjustments', async () => {
  const anon = makeClient(ctx.base);
  const forbidden = await anon.post('/api/admin/products', { name: 'Hack', sku: 'HACK-1', price_cents: 100 });
  assert.equal(forbidden.status, 401);

  const created = await admin.post('/api/admin/products', {
    name: 'Test Linen Throw',
    subtitle: 'A soft throw for testing',
    description: 'Woven throw used for automated tests.',
    price_cents: 9900,
    compare_at_cents: 12900,
    cost_cents: 4000,
    sku: 'test-throw-1',
    stock: 12,
    status: 'active',
    is_featured: true,
    image_url: '/images/editorial.jpg',
    tags: ['throw', 'linen'],
  });
  assert.equal(created.status, 201, created.text);
  const product = created.body.product;
  assert.equal(product.sku, 'TEST-THROW-1');
  assert.equal(product.slug, 'test-linen-throw');
  assert.equal(product.available, 12);

  // public visibility
  const pub = await makeClient(ctx.base).get(`/api/products/${product.slug}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.body.product.price_cents, 9900);

  // duplicate SKU rejected
  const dup = await admin.post('/api/admin/products', { name: 'Another', sku: 'TEST-THROW-1', price_cents: 500 });
  assert.equal(dup.status, 409);

  // validation: compare-at lower than price
  const badCompare = await admin.put(`/api/admin/products/${product.id}`, { price_cents: 15000 });
  assert.equal(badCompare.status, 400);

  // update
  const updated = await admin.put(`/api/admin/products/${product.id}`, { price_cents: 8900, subtitle: 'Updated subtitle' });
  assert.equal(updated.status, 200, updated.text);
  assert.equal(updated.body.product.price_cents, 8900);
  assert.equal(updated.body.product.subtitle, 'Updated subtitle');
  assert.equal(updated.body.product.stock, 12, 'stock cannot be changed through product update');

  // stock adjustment
  const adj = await admin.post(`/api/admin/products/${product.id}/adjust-stock`, { delta: -4, note: 'Damaged in storage' });
  assert.equal(adj.status, 200);
  assert.equal(adj.body.stock, 8);
  const negative = await admin.post(`/api/admin/products/${product.id}/adjust-stock`, { delta: -100, note: 'Too many' });
  assert.equal(negative.status, 409);

  const detail = await admin.get(`/api/admin/products/${product.id}`);
  assert.ok(detail.body.movements.length >= 2, 'stock movements recorded (initial, adjustment)');

  // delete (unreferenced)
  const del = await admin.del(`/api/admin/products/${product.id}`);
  assert.equal(del.status, 200);
  assert.equal(del.body.deleted, true);
  const gone = await admin.get(`/api/admin/products/${product.id}`);
  assert.equal(gone.status, 404);
});

test('categories, collections and product assignment', async () => {
  const cat = await admin.post('/api/admin/categories', { name: 'Test Category', description: 'For tests' });
  assert.equal(cat.status, 201);
  const col = await admin.post('/api/admin/collections', { name: 'Test Collection', description: 'For tests' });
  assert.equal(col.status, 201);

  const products = await admin.get('/api/admin/products?limit=5');
  const ids = products.body.items.slice(0, 2).map((p) => p.id);
  const assign = await admin.put(`/api/admin/collections/${col.body.collection.id}/products`, { product_ids: ids });
  assert.equal(assign.status, 200);

  const pub = await makeClient(ctx.base).get('/api/collections/test-collection');
  assert.equal(pub.status, 200);
  assert.equal(pub.body.products.length, 2);

  // move a product into the new category
  const moved = await admin.put(`/api/admin/products/${ids[0]}`, { category_id: cat.body.category.id });
  assert.equal(moved.status, 200);
  const byCat = await makeClient(ctx.base).get('/api/products?category=test-category');
  assert.equal(byCat.body.items.length, 1);

  // delete category leaves product without category
  const delCat = await admin.del(`/api/admin/categories/${cat.body.category.id}`);
  assert.equal(delCat.status, 200);
  const after = await admin.get(`/api/admin/products/${ids[0]}`);
  assert.equal(after.body.product.category_id, null);
});

test('content management: pages, menus and homepage sections drive the storefront', async () => {
  const page = await admin.post('/api/admin/pages', { title: 'Test Landing Page', body: '## Hello\n\nThis is **test** content.', status: 'published', template: 'page', show_in_footer: true });
  assert.equal(page.status, 201);
  const pubPage = await makeClient(ctx.base).get(`/api/pages/${page.body.page.slug}`);
  assert.equal(pubPage.status, 200);
  assert.ok(pubPage.body.page.body.includes('Hello'));

  const draft = await admin.post('/api/admin/pages', { title: 'Draft Only', body: 'secret', status: 'draft' });
  const hidden = await makeClient(ctx.base).get(`/api/pages/${draft.body.page.slug}`);
  assert.equal(hidden.status, 404);

  const menu = await admin.post('/api/admin/menu-items', { location: 'header', label: 'Test Link', url: '/pages/test-landing-page' });
  assert.equal(menu.status, 201);
  const nav = await makeClient(ctx.base).get('/api/navigation');
  assert.ok(nav.body.header.some((m) => m.label === 'Test Link'));

  const section = await admin.post('/api/admin/homepage-sections', { type: 'editorial', title: 'Test Editorial', body: 'Body text', image_url: '/images/editorial.jpg', cta_label: 'Read', cta_url: '/pages/test-landing-page' });
  assert.equal(section.status, 201);
  let home = await makeClient(ctx.base).get('/api/home');
  assert.ok(home.body.sections.some((s) => s.title === 'Test Editorial'));
  const upd = await admin.put(`/api/admin/homepage-sections/${section.body.section.id}`, { is_active: false });
  assert.equal(upd.status, 200);
  home = await makeClient(ctx.base).get('/api/home');
  assert.ok(!home.body.sections.some((s) => s.title === 'Test Editorial'));

  // SEO tags are injected by the server for product pages
  const { buildSeoTags } = await import('../server/services/seo.js');
  const tags = buildSeoTags('/products/ardent-weekender-bag');
  assert.ok(tags.tags.includes('application/ld+json'));
  assert.ok(tags.title.includes('Ardent Weekender Bag'));
  const adminTags = buildSeoTags('/admin/products');
  assert.ok(adminTags.tags.includes('noindex'));
  const catTags = buildSeoTags('/category/carry');
  assert.ok(catTags.tags.includes('canonical'));
});

test('settings are validated, secrets are rejected and changes reach the storefront', async () => {
  const ok = await admin.put('/api/admin/settings/appearance', { accent: '#1155aa', display_font: 'sans' });
  assert.equal(ok.status, 200, ok.text);
  const store = await makeClient(ctx.base).get('/api/store');
  assert.equal(store.body.appearance.accent, '#1155aa');

  const badColor = await admin.put('/api/admin/settings/appearance', { accent: 'red' });
  assert.equal(badColor.status, 422);

  const secretAttempt = await admin.put('/api/admin/settings/payments', { stripe_secret_key: 'sk_live_123' });
  assert.equal(secretAttempt.status, 422);

  const unknownKey = await admin.put('/api/admin/settings/store', { unknown_key: 'x' });
  assert.equal(unknownKey.status, 422);

  const badEmail = await admin.put('/api/admin/settings/email', { from_email: 'not-an-email' });
  assert.equal(badEmail.status, 422);

  const unknownGroup = await admin.put('/api/admin/settings/nonsense', { a: 1 });
  assert.equal(unknownGroup.status, 404);

  const full = await admin.get('/api/admin/settings');
  assert.equal(full.status, 200);
  assert.ok(full.body.groups.store);
  assert.ok(full.body.meta.providers.payments.stripe_key_present === false);
});

test('promotions CRUD and validation', async () => {
  const created = await admin.post('/api/admin/promotions', { code: 'welcome10', name: 'Welcome 10%', type: 'percent', value: 10, min_subtotal_cents: 0 });
  assert.equal(created.status, 201, created.text);
  assert.equal(created.body.promotion.code, 'WELCOME10');
  const dup = await admin.post('/api/admin/promotions', { code: 'WELCOME10', type: 'fixed', value: 500 });
  assert.equal(dup.status, 409);
  const invalid = await admin.post('/api/admin/promotions', { code: 'BADPCT', type: 'percent', value: 150 });
  assert.equal(invalid.status, 422);
  const list = await admin.get('/api/admin/promotions');
  assert.ok(list.body.items.some((p) => p.code === 'WELCOME10'));
  const upd = await admin.put(`/api/admin/promotions/${created.body.promotion.id}`, { status: 'inactive' });
  assert.equal(upd.status, 200);
  const del = await admin.del(`/api/admin/promotions/${created.body.promotion.id}`);
  assert.equal(del.status, 200);
});

test('shipping zones, methods, tax rates and currencies are managed in admin', async () => {
  const zones = await admin.get('/api/admin/shipping/zones');
  assert.equal(zones.status, 200);
  assert.ok(zones.body.items.length >= 5);
  const us = zones.body.items.find((z) => z.name === 'United States');
  assert.ok(us.methods.length >= 2);

  const method = await admin.post('/api/admin/shipping/methods', { zone_id: us.id, name: 'Overnight', code: 'overnight', rate_cents: 4500, min_days: 1, max_days: 1 });
  assert.equal(method.status, 201, method.text);
  const badMethod = await admin.post('/api/admin/shipping/methods', { zone_id: us.id, name: 'Broken', code: 'broken', rate_cents: 100, min_days: 5, max_days: 2 });
  assert.equal(badMethod.status, 422);
  await admin.del(`/api/admin/shipping/methods/${method.body.method.id}`);

  const tax = await admin.post('/api/admin/tax/rates', { name: 'Test Tax', country: 'ZZ', rate_percent: 7.5 });
  assert.equal(tax.status, 201);
  await admin.del(`/api/admin/tax/rates/${tax.body.rate.id}`);

  const currencies = await admin.get('/api/admin/currencies');
  const eur = currencies.body.items.find((c) => c.code === 'EUR');
  const upd = await admin.put('/api/admin/currencies/EUR', { rate: 0.95 });
  assert.equal(upd.status, 200);
  assert.equal(upd.body.currency.rate, 0.95);
  const baseChange = await admin.put('/api/admin/currencies/USD', { rate: 2 });
  assert.equal(baseChange.status, 409);
  const delBase = await admin.del('/api/admin/currencies/USD');
  assert.equal(delBase.status, 409);
  void eur;
});
