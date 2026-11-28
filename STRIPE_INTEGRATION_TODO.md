# Stripe integration: remaining setup

Stripe's embedded payment form (Checkout, `ui_mode: "form"`) is wired into the shop at the repository root. (The earlier design variants are on the `designs` branch.)

## Values to Replace

The following values are placeholders and must be updated before going live.

**Files containing placeholders:**
- [functions/api/create-checkout-session.js](functions/api/create-checkout-session.js)
- [.env.example](.env.example) (copy to `.dev.vars` locally; add the real values as Cloudflare secrets in production)

| Field | Current Value | What to Set |
|-------|--------------|-------------|
| mode | payment | Keep `"payment"`: all products are one-time purchases. Use `"subscription"` only if you later sell recurring products. |
| STRIPE_PUBLISHABLE_KEY | pk_test_... | Publishable key from https://dashboard.stripe.com/test/apikeys |
| STRIPE_SECRET_KEY | sk_test_... | Secret key from the same page. Never put it in the site files. |
| STRIPE_WEBHOOK_SECRET | whsec_... | Signing secret of the webhook endpoint you create for `/api/webhook`. |

**No Stripe Price IDs are needed.** `line_items` are built on the server from the site's own `products.json` (product name, subtitle, image and price in GBP), using Stripe's inline `price_data`. The browser sends only product ids and quantities, so customers cannot change a price. To change a price, edit `products.json` and redeploy; Stripe charges the new price on the next order. Current prices in `products.json`: Overnight Breakfast Muesli £55, Joint Support Oil £25, Bowel Ease Concept £55, Detox Powder £45, TGF Powder £45.

## Configured Parameters

These parameters were configured in Checkout Studio and are already set correctly.

**Files containing these parameters:**
- [functions/api/create-checkout-session.js](functions/api/create-checkout-session.js)
- [app.js](app.js) (appearance and form layout)

| Parameter | Value |
|-----------|-------|
| ui_mode | form |
| line_items | built from `products.json` with `price_data` (currency `gbp`, amount in pence, product name, subtitle, image) |
| billing_address_collection | auto |
| phone_number_collection | { enabled: false } |
| automatic_tax | { enabled: false } |
| submit_type | auto |
| integration_identifier | custom_embedded_web_0001 |
| shipping_address_collection | `allowed_countries` from the delivery zone the customer picks in the cart (`shipping.zones` in `products.json`: United Kingdom, or the 27 EU countries) |
| shipping_options | one fixed rate for the chosen zone, "Shipping & Delivery (United Kingdom)" free or "Shipping & Delivery (European Union)" £10, from `shipping.zones` in `products.json` |
| return_url | `https://<site>/?checkout=complete&session_id={CHECKOUT_SESSION_ID}` (added in code, not in Checkout Studio: the embedded form needs it to finish payments) |
| payment_method_collection | always (only sent if `mode` is changed to `"subscription"`; Stripe allows it only in that mode) |
| Stripe API version | 2026-03-25.dahlia (server), Stripe.js `https://js.stripe.com/dahlia/stripe.js` (browser) |
| Appearance | theme `flat`, labels `auto`, inputs `condensed`, colours and spacing as configured; font changed from `default` to Geist (loaded via the `fonts` option) to match the site |
| Form layout | expanded |

## Setup

1. **Hosting (Cloudflare Pages).** Connect the repository to a Cloudflare Pages project:
   - Root directory: the repository root (where `functions/` and `package.json` are).
   - Build output directory: `/` (the repository root).
   - Build command: none. If the deploy log says `stripe` cannot be resolved, set it to `npm install`.
   The `functions/` folder becomes the `/api/...` routes on the same domain as the site.
2. **Environment variables.** In Pages, open Settings, then Variables and Secrets, and add `STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (use **Secret** type for the last two). Use test keys first.
3. **Dependencies.** `package.json` pins the `stripe` Node SDK `^23.2.0`, which supports `ui_mode: "form"` and Cloudflare Workers. Run `npm install` for local development.
4. **Local development.** Copy `.env.example` to `.dev.vars`, fill in test keys, then run `npx wrangler pages dev .` from the repository root and open the printed URL. `.dev.vars`, `.env` and `node_modules` are git-ignored.
5. **Webhook.** In the Stripe Dashboard (Workbench, then Webhooks) add an endpoint `https://<your-domain>/api/webhook` listening to `checkout.session.completed`, and put its signing secret in `STRIPE_WEBHOOK_SECRET`. For local testing: `stripe listen --forward-to localhost:8788/api/webhook`.

## Files added or changed

```
functions/api/create-checkout-session.js   POST: builds the Checkout Session from products.json, returns { client_secret, publishable_key }
functions/api/webhook.js                    POST: verifies the Stripe signature, handles checkout.session.completed
functions/api/session-status.js             GET: tells the return page whether a session is complete (status only, no customer data)
package.json, package-lock.json             stripe SDK dependency
.env.example                                key names for local development
.gitignore                                  keeps keys and node_modules out of git
app.js                                      Checkout panel mounts Stripe's form
*.html                                      load https://js.stripe.com/dahlia/stripe.js
styles.css                                  styles for the checkout panel and cart
```

## How it works

1. The customer clicks **Checkout** in the cart drawer. The checkout panel opens with the order summary on one side.
2. `app.js` sends the cart (product ids and quantities only) to `POST /api/create-checkout-session`.
3. The function reads `products.json` from the deployed site, builds each line item from the product's name and price there, creates a Checkout Session with the configured parameters, and returns the session's client secret and the publishable key. Unknown or unavailable products are ignored.
4. The browser loads Stripe.js from Stripe (never self-hosted), calls `stripe.initCheckoutFormSdk(...)` with the configured appearance, and mounts the payment form into `#checkout-form`. Card details stay inside Stripe's iframe.
5. When the customer submits, the form's `confirm` event calls `actions.confirm({ formConfirmEvent, redirect: "if_required" })`. Card payments finish on the page: the cart is cleared and a thank-you message shows. Payment methods that need a redirect send the customer to the `return_url`; the homepage then asks `/api/session-status` whether the session is complete before clearing the cart and thanking them. Any error appears under the form.
6. Stripe sends `checkout.session.completed` to `/api/webhook`. That is the reliable signal that an order is paid; fulfil orders there, not in the browser.

If the API or Stripe.js cannot be reached, the panel shows an error instead of the form and nothing is charged.

## Testing

Use test-mode keys (`pk_test_...`, `sk_test_...`). Any future expiry date, any CVC and any postcode work.

| Card number | Result |
|-------------|--------|
| 4242 4242 4242 4242 | Payment succeeds |
| 4000 0025 0000 3155 | Requires 3D Secure authentication |
| 4000 0000 0000 9995 | Declined (insufficient funds) |
| 4000 0000 0000 0002 | Declined (generic) |

More test cards: https://docs.stripe.com/testing. Check results under Payments and Events in the test-mode Dashboard. Switch to live keys only after a full test order and webhook delivery succeed.

## Next steps

- **Shipping.** Done: the cart has a "Delivering to" choice (United Kingdom or European Union, remembered in the browser). Checkout then accepts only addresses in that zone and charges its rate: UK free, EU £10. The zone is saved on the session as `metadata.delivery_zone`. To change rates or countries, edit `shipping.zones` in `products.json` and redeploy; the cart, checkout summary and Stripe all read it. The FAQ, Shipping & Returns and Terms pages describe the rates in plain text, so update them too if the policy changes.
- **VAT.** `automatic_tax` is off. If you're VAT-registered, enable Stripe Tax, set product tax codes, and turn `automatic_tax` on.
- **Order emails.** Done: when a session is paid, `functions/api/webhook.js` sends a confirmation to the customer and a new-order notification to `info@amanahealth.uk`, from the Microsoft 365 mailbox `info@amanahealth.uk` through Microsoft Graph (templates and sending in `functions/api/_order-email.js`). Cloudflare secrets: `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`; optional `MS_SENDER`, `ORDER_NOTIFY_EMAIL`. Subscribe the Stripe webhook to `checkout.session.completed` and `checkout.session.async_payment_succeeded`.
  Microsoft 365 setup: register an app in the Microsoft Entra admin centre (single tenant, no API permissions), create a client secret, then in Exchange Online PowerShell limit it to the one mailbox:
  ```powershell
  Connect-ExchangeOnline
  New-ServicePrincipal -AppId <client-id> -ObjectId <enterprise-app-object-id> -DisplayName "Amanah website"
  New-ManagementScope -Name "Amanah website mailbox" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'info@amanahealth.uk'"
  New-ManagementRoleAssignment -App <client-id> -Role "Application Mail.Send" -CustomResourceScope "Amanah website mailbox"
  Test-ServicePrincipalAuthorization -Identity <client-id> -Resource info@amanahealth.uk
  ```
  The client secret expires (at most 24 months): renew it in Entra and update `MS_CLIENT_SECRET` before then.
- **Fulfilment.** Still to do in `functions/api/webhook.js`: create the Sendcloud label and store the order (Cloudflare D1).
- **Order tracking.** Save `session.id`, the PaymentIntent id and customer email with each order so refunds and customer questions can be traced.

## Resources

- Stripe support: https://support.stripe.com
- Stripe MCP (use Stripe from AI tools): https://docs.stripe.com/mcp
- Checkout Sessions API: https://docs.stripe.com/api/checkout/sessions/create
- Cloudflare Pages Functions: https://developers.cloudflare.com/pages/functions/
