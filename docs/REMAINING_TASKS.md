# Remaining tasks

The build is complete. These tasks are yours because they need accounts, money, decisions or legal review. Nothing here is code work you must do yourself; most items are settings or keys.

## Before you take real orders

1. **Hosting and domain.** Done: the shop is live at https://northave.vercel.app on Vercel with MongoDB (free tiers). Two dashboard steps remain for you: in Vercel → project `northave` → Settings → Git, connect `Labeebu7/northave` so each GitHub push deploys; in Vercel → Storage, create a Blob store and connect it to the project so admin image uploads work (`BLOB_READ_WRITE_TOKEN`). Then redeploy. A custom domain can be added later in Vercel → Domains; update `APP_URL` after.
2. **Secrets.** Set long random values for `SESSION_SECRET`, `ADMIN_INVITE_PEPPER`, `CRON_SECRET`, `PAYMENT_WEBHOOK_SECRET` and `SUPPLIER_WEBHOOK_SECRET`. Change the admin password printed at first start.
3. **Real payments.** Create a Stripe account, add `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` on the server, enter the publishable key in Settings → Payments, choose Stripe, and set test mode off only with a live key. Place one real low-value order to confirm.
4. **Email delivery.** Create a Resend account, verify your sending domain, set `EMAIL_PROVIDER=resend` and `RESEND_API_KEY`, and update the sender in Settings → Email. Send a test order email.
5. **Products and photos.** Replace the 5 demo products with your real catalogue (name, description, price, cost, stock, weight, supplier, images). Upload images from the product editor.
6. **Tax and shipping rules.** Review the seeded tax rates and shipping zones. Correct rates for your countries and set your free-shipping threshold.
7. **Legal pages.** Have a professional review the privacy, terms, refunds, shipping and cookie pages. Fill in the legal business name, address and registration number in Settings → Business details.
8. **Currencies.** Update exchange rates (Settings → Currencies) and keep USD as the base unless you change the base intentionally.
9. **Staff.** Invite team members and give each the right role. Do not share the owner account.
10. **Backups.** Download a backup after your first real data, and copy backups off the server regularly (object storage or your host's snapshot tool). Test `npm run restore` on a copy first.
11. **Search engines.** After launch, confirm indexing is on, then submit `https://your-domain/sitemap.xml` in Google Search Console and Bing Webmaster Tools.
12. **Scheduled jobs.** Local and Docker hosting run the worker every 15 seconds. On Vercel, `vercel.json` calls `GET /api/cron/run` once a day (Hobby plan limit); extra runs need Vercel Pro or an external scheduler that sends `x-cron-secret`.

## Optional integrations

- **Suppliers:** add a supplier with the Printful adapter and `PRINTFUL_API_KEY` if you use print-on-demand.
- **AI drafting:** add `AI_API_KEY` (optionally `AI_BASE_URL`, `AI_MODEL`) and enable AI in Settings → AI. Set the model you want to pay for.
- **Product research:** add eBay, SerpApi, Keepa or DataForSEO credentials to get live market data.
- **SMS or chat support:** not included; use the support tickets or integrate your own tool.

## Optional future development

- Automated frontend tests (component or end-to-end).
- Server-side rendering or prerendering for product pages if SEO needs it at very large scale.
- Object-storage backups and image storage.
- Multi-warehouse stock and partial shipments.
- US state sales-tax calculation service and VAT OSS reporting.
- More currencies with automatic rate updates.
- Webhook subscriptions for your own downstream systems.

## Known limitations

- Single-server SQLite; no horizontal write scaling.
- Stripe is the only real payment adapter. Adding another provider means writing one adapter module.
- Taxes use the rate table only.
- No guest review or rating system was built (no fake reviews either).
