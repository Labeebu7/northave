# Integrations

Each integration is a real adapter. Without credentials it reports an honest state and never fakes success.

## Payments

**Mock (default).** Built-in test gateway. Checkout creates an order and a payment; the order page offers "Pay now (test)" while the provider is mock and test mode is on. No money moves. Use it to test the full order lifecycle.

**Stripe.** Requires `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` on the server; the publishable key goes in Settings → Payments (or `STRIPE_PUBLISHABLE_KEY`). Choose Stripe in Settings → Payments and set test mode correctly. Checkout shows the Stripe Payment Element; webhooks confirm payments and refunds use the Stripe refund API. Register the webhook endpoint `https://your-domain/api/webhooks/payments/stripe` with these events: `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded`.

**Manual (offline).** Staff record an offline payment when they confirm an unpaid order. Use it for bank transfer or invoice customers.

Switch provider in Settings → Payments. Secrets are only environment variables. Test mode blocks real charges; turn it off only with a live key.

## Suppliers

- **mock** — built-in test supplier. Accepts orders, tracks stock locally.
- **manual** — you fulfil by hand; no external API.
- **printful** — needs `PRINTFUL_API_KEY` (and usually `PRINTFUL_STORE_ID`), and a supplier record with adapter `printful` and product variant IDs in the supplier SKU.

Suppliers live under Admin → Suppliers. Each shows whether it is configured, can be tested, and shown a sync log. Orders submit a job; supplier webhooks use `x-supplier-signature` with `SUPPLIER_WEBHOOK_SECRET`.

## Email

- **console** (default) — writes to the email log and server output. Nothing reaches customers.
- **resend** — set `EMAIL_PROVIDER=resend` and `RESEND_API_KEY`, verify your domain, and set the sender in Settings → Email.

Templates: welcome, order confirmation, shipment, refund, staff invite, password reset, ticket received, staff ticket reply, case update.

## AI drafting

OpenAI-compatible chat completions. Set `AI_API_KEY`; optionally `AI_BASE_URL` and `AI_MODEL`. Then enable AI in Settings → AI and choose a model. Tools: product content, SEO suggestions, support reply drafts, business brief. AI output is a draft a person applies. Every request is logged, including blocked ones.

Without a key, the AI studio shows "not available" with the missing variable and each request returns a clear reason.

## Product research

Live marketplace data through official provider APIs. Each source shows `ready` or `requires_credentials` with the missing variables.

| Source | What it gives | Needs |
| --- | --- | --- |
| eBay Browse API | Active listings and prices | `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` |
| SerpApi (Google Shopping) | Shopping results and prices | `SERPAPI_KEY` |
| Keepa | Historical Amazon price data | `KEEPA_API_KEY` |
| DataForSEO Labs | Search and market data | `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD` |

Research returns verified observations and statistics (count, median, min, max). Scoring uses those numbers with your asking price, unit cost and target margin — deterministic, no model guesses. With no provider configured, research says so and returns no data.

## Webhooks

- Payments: `/api/webhooks/payments/:provider` (Stripe signature or mock HMAC).
- Suppliers: `/api/webhooks/suppliers/:adapter` (HMAC).
- All events are stored with signature validity; failed valid events can be reprocessed from Admin → System → Webhooks.
- Cron: `/api/cron/run` with `x-cron-secret`.

## Search engines and analytics

SEO needs no account: sitemap, robots and injected meta tags are built in. Submit `sitemap.xml` after launch. No third-party analytics script is included; the consent banner records cookie choices, and you can add your analytics tool later. No tracking runs before consent.

## Not integrated

No SMS, chat widget, accounting software, marketplace sync, or review platform. The support tickets, expenses and analytics cover the basics; add other services only when you need them.
