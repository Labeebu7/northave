import { get, run, tx } from '../db.js';
import { nowIso } from '../lib/util.js';
import { ensureSettingDefaults } from '../lib/settings.js';
import { RESEARCH_SOURCE_CATALOG } from './research.js';

export function seedRoles() {
  const roles = [
    {
      name: 'owner',
      description: 'Full access to every part of the admin control center.',
      permissions: ['*'],
    },
    {
      name: 'store_manager',
      description: 'Runs the store day to day: catalogue, orders, content, settings and operations. Cannot manage staff or system jobs.',
      permissions: [
        'products:read', 'products:write', 'orders:read', 'orders:write', 'customers:read', 'customers:write',
        'suppliers:read', 'suppliers:write', 'promotions:read', 'promotions:write', 'content:read', 'content:write',
        'settings:read', 'settings:write', 'staff:read', 'ops:read', 'ops:write', 'expenses:read', 'expenses:write',
        'analytics:read', 'ai:read', 'ai:write', 'system:read', 'security:read',
      ],
    },
    {
      name: 'support_agent',
      description: 'Handles customers, orders and cases. No access to settings or staff.',
      permissions: ['orders:read', 'orders:write', 'customers:read', 'customers:write', 'ops:read', 'ops:write', 'products:read', 'content:read', 'analytics:read'],
    },
    {
      name: 'content_editor',
      description: 'Maintains products, collections, pages, menus and promotions.',
      permissions: ['products:read', 'products:write', 'content:read', 'content:write', 'promotions:read', 'promotions:write', 'analytics:read'],
    },
    {
      name: 'analyst',
      description: 'Read-only access to analytics, orders, products and expenses.',
      permissions: ['analytics:read', 'orders:read', 'products:read', 'customers:read', 'expenses:read', 'ai:read', 'ops:read'],
    },
  ];
  const now = nowIso();
  for (const role of roles) {
    const existing = get('SELECT id FROM roles WHERE name = ?', role.name);
    if (!existing) {
      run('INSERT INTO roles (name, description, permissions, is_system, created_at) VALUES (?, ?, ?, 1, ?)', role.name, role.description, JSON.stringify(role.permissions), now);
    }
  }
}

export function seedCurrencies() {
  if (get('SELECT COUNT(*) AS c FROM currencies').c > 0) return;
  const rows = [
    ['USD', 'US Dollar', '$', 1, 1, 0],
    ['EUR', 'Euro', '€', 0.92, 1, 1],
    ['GBP', 'British Pound', '£', 0.79, 1, 2],
    ['CAD', 'Canadian Dollar', 'CA$', 1.38, 1, 3],
    ['AUD', 'Australian Dollar', 'A$', 1.52, 1, 4],
  ];
  for (const r of rows) run('INSERT INTO currencies (code, name, symbol, rate, is_active, position) VALUES (?, ?, ?, ?, ?, ?)', ...r);
}

export function seedTaxRates() {
  if (get('SELECT COUNT(*) AS c FROM tax_rates').c > 0) return;
  const now = nowIso();
  const rows = [
    ['United States (state tax not configured)', 'US', '', 0],
    ['United Kingdom VAT', 'GB', '', 20],
    ['Germany VAT', 'DE', '', 19],
    ['France VAT', 'FR', '', 20],
    ['Spain VAT', 'ES', '', 21],
    ['Italy VAT', 'IT', '', 22],
    ['Netherlands VAT', 'NL', '', 21],
    ['Canada GST', 'CA', '', 5],
    ['Australia GST', 'AU', '', 10],
  ];
  for (const [name, country, region, rate] of rows) {
    run('INSERT INTO tax_rates (name, country, region, rate_percent, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)', name, country, region, rate, now, now);
  }
}

export function seedShipping() {
  if (get('SELECT COUNT(*) AS c FROM shipping_zones').c > 0) return;
  const now = nowIso();
  const zones = [
    { name: 'United States', countries: ['US'], position: 0, methods: [
      { name: 'Standard delivery', code: 'standard', description: '3–5 business days, tracked', rate_cents: 800, free_over_cents: 15000, min_days: 3, max_days: 5 },
      { name: 'Express delivery', code: 'express', description: '1–2 business days, tracked', rate_cents: 2200, free_over_cents: null, min_days: 1, max_days: 2 },
    ] },
    { name: 'Canada', countries: ['CA'], position: 1, methods: [
      { name: 'International standard', code: 'intl-standard', description: '5–9 business days, tracked', rate_cents: 1600, free_over_cents: 20000, min_days: 5, max_days: 9 },
    ] },
    { name: 'United Kingdom', countries: ['GB'], position: 2, methods: [
      { name: 'International standard', code: 'intl-standard', description: '5–8 business days, tracked', rate_cents: 1800, free_over_cents: 20000, min_days: 5, max_days: 8 },
      { name: 'International express', code: 'intl-express', description: '2–3 business days, tracked', rate_cents: 3600, free_over_cents: null, min_days: 2, max_days: 3 },
    ] },
    { name: 'European Union', countries: ['DE', 'FR', 'ES', 'IT', 'NL', 'BE', 'AT', 'IE', 'PT', 'FI', 'SE', 'DK', 'PL'], position: 3, methods: [
      { name: 'International standard', code: 'intl-standard', description: '5–9 business days, tracked', rate_cents: 1900, free_over_cents: 20000, min_days: 5, max_days: 9 },
      { name: 'International express', code: 'intl-express', description: '2–4 business days, tracked', rate_cents: 3800, free_over_cents: null, min_days: 2, max_days: 4 },
    ] },
    { name: 'Australia & New Zealand', countries: ['AU', 'NZ'], position: 4, methods: [
      { name: 'International standard', code: 'intl-standard', description: '7–12 business days, tracked', rate_cents: 2200, free_over_cents: 25000, min_days: 7, max_days: 12 },
    ] },
    { name: 'Rest of world', countries: ['*'], position: 99, methods: [
      { name: 'International standard', code: 'intl-standard', description: '8–15 business days, tracked', rate_cents: 2800, free_over_cents: 30000, min_days: 8, max_days: 15 },
    ] },
  ];
  for (const z of zones) {
    const res = run('INSERT INTO shipping_zones (name, countries, is_active, position, created_at, updated_at) VALUES (?, ?, 1, ?, ?, ?)', z.name, JSON.stringify(z.countries), z.position, now, now);
    const zoneId = Number(res.lastInsertRowid);
    for (const m of z.methods) {
      run(
        'INSERT INTO shipping_methods (zone_id, name, code, description, rate_cents, free_over_cents, min_days, max_days, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
        zoneId, m.name, m.code, m.description, m.rate_cents, m.free_over_cents, m.min_days, m.max_days, now, now,
      );
    }
  }
}

function seedSuppliers() {
  if (get('SELECT COUNT(*) AS c FROM suppliers').c > 0) return;
  const now = nowIso();
  run(
    "INSERT INTO suppliers (name, slug, adapter, status, config, lead_time_days, ships_from, contact_email, created_at, updated_at) VALUES (?, ?, 'mock', 'active', ?, 2, 'Portland, USA', 'studio@supplier.example', ?, ?)",
    'Northave Studio (simulated supplier)', 'northave-studio', '{}', now, now,
  );
  run(
    "INSERT INTO suppliers (name, slug, adapter, status, config, lead_time_days, ships_from, contact_email, created_at, updated_at) VALUES (?, ?, 'manual', 'active', ?, 3, 'Portland, USA', 'atelier@supplier.example', ?, ?)",
    'Atelier Direct (manual fulfilment)', 'atelier-direct', '{}', now, now,
  );
}

function seedCatalogue() {
  if (get('SELECT COUNT(*) AS c FROM categories').c > 0 || get('SELECT COUNT(*) AS c FROM products').c > 0) return;
  const now = nowIso();
  const supplier = get("SELECT id FROM suppliers WHERE slug = 'northave-studio'");
  const cat = (slug, name, description, image, position) =>
    Number(run('INSERT INTO categories (slug, name, description, image_url, position, is_active, seo_title, seo_description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)', slug, name, description, image, position, '', description.slice(0, 155), now, now).lastInsertRowid);
  const carry = cat('carry', 'Carry', 'Bags and cases built for daily movement and long weekends.', '/images/weekender.jpg', 0);
  const home = cat('home', 'Home', 'Objects that make a room feel calm and considered.', '/images/lamp.jpg', 1);
  const tech = cat('tech', 'Tech', 'Quiet technology with materials that age well.', '/images/headphones.jpg', 2);

  const products = [
    {
      slug: 'ardent-weekender-bag', name: 'Ardent Weekender Bag', subtitle: 'Waxed canvas duffel with leather handles',
      description: 'A generous weekender cut from waxed canvas, with cognac leather handles and solid brass hardware. The wide opening makes packing quick, while the structured base keeps the bag standing on its own.\n\nInside there is a zipped pocket for small essentials and a slip sleeve for a tablet or a book. The detachable shoulder strap gives a second way to carry it when the bag is full.\n\nDesigned for two to three nights away, and for years of use after that.',
      category_id: carry, supplier_id: supplier?.id, supplier_sku: 'NH-CAR-WKND', price_cents: 24800, cost_cents: 9800, sku: 'NH-CAR-WKND', stock: 24, weight_grams: 1400, image_url: '/images/weekender.jpg', images: ['/images/weekender.jpg', '/images/editorial.jpg'], tags: ['bag', 'travel', 'canvas', 'weekender'], is_featured: 1,
    },
    {
      slug: 'ridge-roll-top-backpack', name: 'Ridge Roll-Top Backpack', subtitle: 'Olive waxed canvas with leather straps',
      description: 'A roll-top backpack in olive waxed canvas with tan leather straps and brass buckles. The roll closure expands for heavier days and keeps weather out on long walks.\n\nA padded sleeve fits most 15-inch laptops, and the outer pocket keeps a water bottle or umbrella within reach. The straps are cut wide to sit comfortably on the shoulder.\n\nSimple to repair, easy to carry, and ready for commutes, day trips and carry-on travel.',
      category_id: carry, supplier_id: supplier?.id, supplier_sku: 'NH-CAR-RTBP', price_cents: 17800, cost_cents: 6900, sku: 'NH-CAR-RTBP', stock: 30, weight_grams: 950, image_url: '/images/backpack.jpg', images: ['/images/backpack.jpg'], tags: ['backpack', 'travel', 'canvas', 'commute'], is_featured: 1,
    },
    {
      slug: 'kiln-stoneware-mug', name: 'Kiln Stoneware Mug', subtitle: 'Hand-thrown stoneware, speckled glaze',
      description: 'A hand-thrown stoneware mug with a raw, speckled glaze that feels good in the hand. The thick wall keeps drinks warm for longer, and the handle fits two fingers comfortably.\n\nEach mug is finished by hand, so small differences in glaze and shape are part of the piece, not a fault. Dishwasher and microwave safe.\n\nHolds 350 ml — the right size for a proper morning coffee or an evening tea.',
      category_id: home, supplier_id: supplier?.id, supplier_sku: 'NH-HOM-MUG1', price_cents: 3200, cost_cents: 1050, sku: 'NH-HOM-MUG1', stock: 60, weight_grams: 420, image_url: '/images/mug.jpg', images: ['/images/mug.jpg'], tags: ['mug', 'ceramic', 'kitchen', 'stoneware'], is_featured: 1,
    },
    {
      slug: 'ember-portable-table-lamp', name: 'Ember Portable Table Lamp', subtitle: 'Cordless opal glass lamp with brass stem',
      description: 'A cordless table lamp with an opal glass shade and a slim brass stem. Three brightness levels give a soft glow for dinner tables, bedside shelves and balconies.\n\nThe rechargeable battery runs for up to 12 hours on the lowest setting and charges with a standard USB-C cable. A stone base keeps the lamp steady on any surface.\n\nWarm, glare-free light wherever you need it — no cable, no fuss.',
      category_id: home, supplier_id: supplier?.id, supplier_sku: 'NH-HOM-LAMP', price_cents: 14200, cost_cents: 5600, sku: 'NH-HOM-LAMP', stock: 18, weight_grams: 1100, image_url: '/images/lamp.jpg', images: ['/images/lamp.jpg'], tags: ['lamp', 'lighting', 'portable', 'home'], is_featured: 1,
    },
    {
      slug: 'studio-wireless-headphones', name: 'Studio Wireless Headphones', subtitle: 'Charcoal and brass, leather ear cushions',
      description: 'Over-ear wireless headphones tuned for long listening sessions. Matte charcoal shells, brushed brass details and cream leather cushions that stay comfortable for hours.\n\nBluetooth wireless with a 30-hour battery, plus a 3.5 mm cable for wired listening. The closed-back design keeps sound in and background noise out.\n\nA soft travel pouch is included for commuting and trips.',
      category_id: tech, supplier_id: supplier?.id, supplier_sku: 'NH-TEC-HPHN', price_cents: 28900, cost_cents: 12400, sku: 'NH-TEC-HPHN', stock: 15, weight_grams: 680, image_url: '/images/headphones.jpg', images: ['/images/headphones.jpg'], tags: ['headphones', 'audio', 'wireless', 'tech'], is_featured: 1,
    },
  ];
  for (const p of products) {
    run(
      `INSERT INTO products (slug, name, subtitle, description, category_id, supplier_id, supplier_sku, status, price_cents, compare_at_cents, cost_cents, sku, stock, reserved, low_stock_threshold,
                             weight_grams, image_url, images, tags, is_featured, requires_shipping, is_restricted, seo_title, seo_description, created_at, updated_at, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, NULL, ?, ?, ?, 0, 5, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?)`,
      p.slug, p.name, p.subtitle, p.description, p.category_id, p.supplier_id || null, p.supplier_sku, p.price_cents, p.cost_cents, p.sku, p.stock,
      p.weight_grams, p.image_url, JSON.stringify(p.images), JSON.stringify(p.tags), p.is_featured, '', p.subtitle, now, now, now,
    );
  }

  const col = (slug, name, description, image, position) =>
    Number(run('INSERT INTO collections (slug, name, description, image_url, position, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)', slug, name, description, image, position, now, now).lastInsertRowid);
  const everyday = col('everyday-carry', 'Everyday Carry', 'Bags and essentials for the daily commute and short escapes.', '/images/backpack.jpg', 0);
  const slowHome = col('slow-home', 'Slow Home', 'Lighting and tableware for calmer evenings at home.', '/images/lamp.jpg', 1);
  const link = (collectionId, slug) => {
    const p = get('SELECT id FROM products WHERE slug = ?', slug);
    if (p) run('INSERT OR IGNORE INTO collection_products (collection_id, product_id) VALUES (?, ?)', collectionId, p.id);
  };
  link(everyday, 'ardent-weekender-bag');
  link(everyday, 'ridge-roll-top-backpack');
  link(everyday, 'studio-wireless-headphones');
  link(slowHome, 'kiln-stoneware-mug');
  link(slowHome, 'ember-portable-table-lamp');
}

const PAGES = [
  {
    slug: 'about', title: 'Our story', template: 'page', show_in_footer: 1,
    excerpt: 'NORTHAVE makes and sources considered goods for everyday living.',
    seo_title: 'About NORTHAVE', seo_description: 'Learn how NORTHAVE designs and sources durable, considered goods for everyday living.',
    body: `## Considered goods for everyday living\n\n{{store_name}} began with a simple frustration: too many everyday objects are made to be replaced. We work with small makers and trusted suppliers to offer a tight collection of goods that are useful, durable and pleasant to use.\n\n## How we choose what we sell\n\nEvery product must earn its place. We look for honest materials, repairable construction and a design that will still feel right in five years. We keep the collection small so we can stand behind every item.\n\n## Where our products come from\n\nOur goods are made by independent studios and manufacturing partners. Product pages describe what we know about each item. If you need details before you buy, our support team is happy to help.\n\n## Get in touch\n\nQuestions, trade enquiries or feedback: {{support_email}}.`,
  },
  {
    slug: 'contact', title: 'Contact', template: 'page', show_in_footer: 1,
    excerpt: 'Reach the NORTHAVE support team.',
    seo_title: 'Contact NORTHAVE', seo_description: 'Contact the NORTHAVE support team about an order, a product or a return.',
    body: `## We are here to help\n\nFor questions about an order, a product or a return, the fastest route is our support centre. You can open a ticket and follow the conversation by email.\n\n- Support centre: [Open a support request](/support)\n- Email: {{support_email}}\n- Business details: see the legal information in the footer of this site.\n\nWe answer most requests within one business day, Monday to Friday.`,
  },
  {
    slug: 'privacy-policy', title: 'Privacy policy', template: 'policy', show_in_footer: 1,
    excerpt: 'How we collect, use and protect personal data.',
    seo_title: 'Privacy policy', seo_description: 'How NORTHAVE collects, uses, stores and protects your personal data.',
    body: `## 1. Who is responsible for your data\n\nThe data controller is {{legal_name}}, {{business_address}}. You can contact us about privacy at {{support_email}}.\n\n## 2. Data we collect\n\n- Account data: name, email address, password hash and optional phone number.\n- Order data: items purchased, delivery and billing addresses, order history and support messages.\n- Payment data: handled by our payment provider. We store only a payment reference, amount and status — never full card numbers.\n- Technical data: IP address, browser type and cookies needed for the shopping bag and sign-in.\n- Marketing data: only if you opt in, your email address and consent record.\n\n## 3. How we use your data\n\n- To process orders, payments, deliveries and returns (contract).\n- To provide customer support and handle claims (contract and legitimate interests).\n- To keep the store secure and prevent fraud (legitimate interests).\n- To send marketing emails only where you have given consent, or where the law allows it. You can unsubscribe at any time.\n- To meet tax, accounting and consumer protection duties (legal obligation).\n\n## 4. Sharing\n\nWe share data only with service providers needed to run the store: payment processors, shipping carriers, our email provider and hosting provider. We do not sell personal data.\n\n## 5. Retention\n\nOrder and tax records are kept as long as the law requires. Account data is kept while your account is open. Marketing records are kept until you unsubscribe.\n\n## 6. Your rights\n\nYou can ask for a copy of your data, correction, deletion, restriction, portability or objection. Signed-in customers can export or delete their data from the account area. You can also contact us at {{support_email}}. You have the right to complain to your local data protection authority.\n\n## 7. Cookies\n\nWe use strictly necessary cookies for the shopping bag and sign-in, and optional analytics cookies only with your consent. See the cookie policy for details.\n\n## 8. International transfers\n\nSome service providers process data outside your country. Where required, we use appropriate safeguards such as standard contractual clauses.`,
  },
  {
    slug: 'terms-of-service', title: 'Terms of service', template: 'policy', show_in_footer: 1,
    excerpt: 'The terms that apply when you shop with us.',
    seo_title: 'Terms of service', seo_description: 'Terms and conditions for shopping with NORTHAVE.',
    body: `## 1. About these terms\n\nThese terms apply to every purchase from {{legal_name}} ("we", "us"), {{business_address}}. By placing an order you agree to these terms. Nothing in these terms limits rights you have under mandatory consumer law.\n\n## 2. Products and prices\n\nWe describe products as accurately as we can. Small differences in colour can come from screen settings or natural materials. Prices are shown before you pay, together with shipping and applicable taxes. If a price is clearly wrong, we may contact you before shipping.\n\n## 3. Orders and acceptance\n\nYour order is an offer to buy. A contract is formed when we confirm the order by email after payment. We may decline or cancel an order if an item is unavailable, if payment fails or if we suspect fraud; you will receive a full refund.\n\n## 4. Payment\n\nPayments are processed by our payment provider. We never store full card details.\n\n## 5. Shipping and risk\n\nEstimated delivery times are shown at checkout. Risk passes to you on delivery. See the shipping policy for details.\n\n## 6. Returns, refunds and warranty\n\nYou have the rights described in the refunds and returns policy. These are in addition to your statutory rights.\n\n## 7. Restriction on resale\n\nProducts are sold for personal use. We may limit quantities per customer to keep stock fair.\n\n## 8. Liability\n\nWe are responsible for foreseeable loss caused by our breach of these terms. We are not liable for losses that were not foreseeable, or for business losses, except where the law says otherwise.\n\n## 9. Governing law and disputes\n\nThe laws of the country where you live apply where required by mandatory consumer protection rules. Otherwise, the law of our place of business applies. Contact us first so we can try to resolve any issue.\n\n## 10. Changes\n\nWe may update these terms. The version in force when you placed your order applies to that order.`,
  },
  {
    slug: 'refunds-policy', title: 'Refunds and returns policy', template: 'policy', show_in_footer: 1,
    excerpt: 'How to return an item and get a refund.',
    seo_title: 'Refunds and returns', seo_description: 'How to return an item, get an RMA number and receive a refund at NORTHAVE.',
    body: `## 1. Your right to change your mind\n\nYou can return most items within 30 days of delivery. Items must be unused, in their original condition and packaging, with proof of purchase.\n\n## 2. How to start a return\n\n1. Sign in and open the order in your account.\n2. Choose "Return or claim" and tell us which items you are returning and why.\n3. We review the request and, when approved, send you an RMA number and return instructions.\n4. Pack the item securely and send it to the address in our instructions.\n\n## 3. Refunds\n\nOnce the returned item is received and checked, we approve your refund. Refunds go back to the original payment method. Banks usually take 5–10 business days to show the credit.\n\n## 4. Damaged or incorrect items\n\nIf an item arrives damaged or is not what you ordered, contact us within 14 days of delivery with your order number and photos. We will arrange a replacement or a refund and may not require the item back.\n\n## 5. Exceptions\n\nFor hygiene reasons, some items cannot be returned once opened. We tell you before you buy. This policy does not affect your statutory rights.\n\n## 6. Who pays return shipping\n\nFor change-of-mind returns, the customer pays return shipping. For damaged, faulty or incorrect items, we cover it.\n\n## 7. Cancellations\n\nYou can cancel an order before it is confirmed or while it is still being prepared, from your account. If the order has already shipped, use the return process instead.`,
  },
  {
    slug: 'shipping-policy', title: 'Shipping policy', template: 'policy', show_in_footer: 1,
    excerpt: 'Delivery times, costs and tracking.',
    seo_title: 'Shipping policy', seo_description: 'Shipping zones, delivery times, tracking and duties information for NORTHAVE orders.',
    body: `## 1. Where we ship\n\nWe ship to the zones shown at checkout. If your country is not listed, contact support and we will check whether we can ship there.\n\n## 2. Costs and times\n\nShipping costs and estimated delivery times are shown at checkout before you pay. Orders over the free-shipping threshold in your zone ship free on standard delivery.\n\n## 3. Processing\n\nOrders are prepared within the lead time shown on the product page and usually dispatched within 1–2 business days after payment is confirmed.\n\n## 4. Tracking\n\nWhen your parcel ships, we send you the carrier and tracking number by email. You can also follow progress from the order tracking page.\n\n## 5. Customs, duties and import taxes\n\nOrders may be subject to import duties or taxes in your country. At launch these are not collected at checkout and are the customer's responsibility unless the law says otherwise. We show this clearly before you pay.\n\n## 6. Delays and failed delivery\n\nIf a parcel is delayed, contact us and we will chase the carrier. Please make sure your address and phone number are correct. If a parcel cannot be delivered and is returned to us, we will contact you to arrange a reshipment or refund.`,
  },
  {
    slug: 'cookie-policy', title: 'Cookie policy', template: 'policy', show_in_footer: 1,
    excerpt: 'Which cookies we use and how to control them.',
    seo_title: 'Cookie policy', seo_description: 'How NORTHAVE uses cookies and how you can control them.',
    body: `## 1. What cookies are\n\nCookies are small files stored by your browser. They help the store remember your bag, keep you signed in and understand how the site is used.\n\n## 2. Cookies we use\n\n- Strictly necessary: shopping bag (nh_cart), account sign-in (nh_sid) and admin sign-in (nh_admin_sid). These are required for the store to work.\n- Preferences: your chosen display currency.\n- Optional analytics: only enabled if you accept optional cookies. If no analytics provider is configured, no analytics cookies are set.\n\n## 3. Your choices\n\nUse the cookie banner to accept or reject optional cookies. You can change your mind at any time by clearing your browser storage for this site, or by contacting us.\n\n## 4. Third parties\n\nWhen a real payment provider is enabled, its payment page may set its own cookies to prevent fraud.`,
  },
];

function seedContent() {
  const now = nowIso();
  for (const p of PAGES) {
    const existing = get('SELECT id FROM pages WHERE slug = ?', p.slug);
    if (!existing) {
      run(
        'INSERT INTO pages (slug, title, excerpt, body, status, template, show_in_footer, seo_title, seo_description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        p.slug, p.title, p.excerpt, p.body, 'published', p.template, p.show_in_footer, p.seo_title, p.seo_description, now, now,
      );
    }
  }
  if (get('SELECT COUNT(*) AS c FROM menu_items').c === 0) {
    const header = [
      ['Shop all', '/shop'],
      ['Carry', '/category/carry'],
      ['Home', '/category/home'],
      ['Tech', '/category/tech'],
      ['Our story', '/pages/about'],
    ];
    header.forEach(([label, url], i) => run("INSERT INTO menu_items (location, label, url, position, is_active) VALUES ('header', ?, ?, ?, 1)", label, url, i));
    const footer = [
      ['Shop all', '/shop'],
      ['Collections', '/collections'],
      ['Our story', '/pages/about'],
      ['Contact', '/pages/contact'],
    ];
    footer.forEach(([label, url], i) => run("INSERT INTO menu_items (location, label, url, position, is_active) VALUES ('footer', ?, ?, ?, 1)", label, url, i));
    const legal = [
      ['Support', '/support'],
      ['Track your order', '/track'],
      ['Shipping policy', '/pages/shipping-policy'],
      ['Refunds and returns', '/pages/refunds-policy'],
      ['Privacy policy', '/pages/privacy-policy'],
      ['Terms of service', '/pages/terms-of-service'],
      ['Cookie policy', '/pages/cookie-policy'],
    ];
    legal.forEach(([label, url], i) => run("INSERT INTO menu_items (location, label, url, position, is_active) VALUES ('footer_legal', ?, ?, ?, 1)", label, url, i));
  }
  if (get('SELECT COUNT(*) AS c FROM homepage_sections').c === 0) {
    const sections = [
      {
        type: 'hero', title: 'Objects with a longer life', subtitle: 'Considered goods for everyday living — designed with care and made to be kept.',
        cta_label: 'Shop the collection', cta_url: '/shop', image_url: '/images/hero.jpg', config: { eyebrow: 'Volume 04 — The everyday edit' },
      },
      {
        type: 'benefits', title: '', subtitle: '', cta_label: '', cta_url: '', image_url: '',
        config: { items: [
          { title: 'Worldwide shipping', text: 'Tracked delivery to 40+ countries with clear rates before you pay.' },
          { title: '30-day returns', text: 'Changed your mind? Start a return from your account in a few clicks.' },
          { title: 'Real support', text: 'Questions answered by people, usually within one business day.' },
        ] },
      },
      {
        type: 'featured_products', title: 'The essentials', subtitle: 'Most-loved pieces from the current collection.', cta_label: 'View all products', cta_url: '/shop', image_url: '', config: { limit: 4 },
      },
      {
        type: 'category_grid', title: 'Shop by category', subtitle: 'A small collection, chosen with care.', cta_label: '', cta_url: '', image_url: '', config: {},
      },
      {
        type: 'editorial', title: 'Packed by hand, sent with care', subtitle: 'From the studio to your door',
        body: 'Every order is checked, wrapped and packed by our team before it leaves the studio. If something is not right, a real person is ready to help.',
        cta_label: 'Read our story', cta_url: '/pages/about', image_url: '/images/editorial.jpg', config: {},
      },
      {
        type: 'newsletter', title: 'Notes from the studio', subtitle: 'Occasional emails about new pieces, restocks and studio stories. No noise.', cta_label: 'Subscribe', cta_url: '', image_url: '', config: {},
      },
    ];
    sections.forEach((s, i) => {
      run(
        'INSERT INTO homepage_sections (type, title, subtitle, body, cta_label, cta_url, image_url, config, position, is_active, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)',
        s.type, s.title, s.subtitle, s.body || '', s.cta_label, s.cta_url, s.image_url, JSON.stringify(s.config || {}), i, now,
      );
    });
  }
}

function seedResearchSources() {
  for (const s of RESEARCH_SOURCE_CATALOG) {
    const existing = get('SELECT id FROM research_sources WHERE slug = ?', s.slug);
    const values = [s.name, s.slug, s.category, s.description, s.api_available, s.auth_required, s.pricing, s.free_tier, s.data_freshness, s.permitted_usage, s.reliability, s.docs_url, JSON.stringify(s.env_vars), s.adapter, 1];
    if (!existing) {
      run(
        `INSERT INTO research_sources (name, slug, category, description, api_available, auth_required, pricing, free_tier, data_freshness, permitted_usage, reliability, docs_url, env_vars, adapter, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ...values,
      );
    } else {
      run(
        `UPDATE research_sources SET name = ?, slug = ?, category = ?, description = ?, api_available = ?, auth_required = ?, pricing = ?, free_tier = ?, data_freshness = ?, permitted_usage = ?, reliability = ?, docs_url = ?, env_vars = ?, adapter = ?, is_active = ? WHERE id = ?`,
        ...values, existing.id,
      );
    }
  }
}

export function seedAll() {
  tx(() => {
    ensureSettingDefaults();
    seedRoles();
    seedCurrencies();
    seedTaxRates();
    seedShipping();
    seedSuppliers();
    seedCatalogue();
    seedContent();
    seedResearchSources();
  });
}
