// POST /api/create-checkout-session (Cloudflare Pages Function)
// Creates a Stripe Checkout Session for the embedded payment form and returns its client secret.
// Keys come from environment variables; see STRIPE_INTEGRATION_TODO.md.
import Stripe from "stripe";

export async function onRequestPost({ request, env }) {
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_PUBLISHABLE_KEY) {
    console.error("STRIPE_SECRET_KEY or STRIPE_PUBLISHABLE_KEY is not set for this deployment.");
    return Response.json({ error: "Payments are not set up yet. Please try again later." }, { status: 503 });
  }
  const stripe = new Stripe(env.STRIPE_SECRET_KEY, {
    apiVersion: "2026-03-25.dahlia",
    httpClient: Stripe.createFetchHttpClient(),
  });

  // Product names and prices come from the site's own products.json, read here on the server.
  // The cart sends product ids and quantities only; prices are never taken from the browser.
  let db;
  try {
    const res = await env.ASSETS.fetch(new URL("/products.json", request.url));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    db = await res.json();
  } catch (err) {
    console.error("products.json could not be read:", err.message);
    return Response.json({ error: "Checkout could not be started. Please try again." }, { status: 500 });
  }
  const products = Object.fromEntries((db.products || []).filter((p) => p.available !== false).map((p) => [p.id, p]));
  const currency = String(db.currency || "GBP").toLowerCase();
  const zones = Array.isArray(db.shipping?.zones) && db.shipping.zones.length ? db.shipping.zones : [{ id: "uk", label: "United Kingdom", countries: ["GB"], rate: 0 }];
  const origin = new URL(request.url).origin;

  let body = {};
  try { body = await request.json(); } catch (e) {}
  // Every zone's countries are accepted. The session starts on the first zone's rate (UK, where the address form starts);
  // /api/shipping-options sets the right rate as soon as the customer's country is known.
  const allowedCountries = [...new Set(zones.flatMap((z) => z.countries))];
  const zone = zones[0];
  const shippingPence = Math.round(Number(zone.rate || 0) * 100);
  const quantities = {};
  for (const item of Array.isArray(body.items) ? body.items : []) {
    if (!item || !products[item.id]) continue;
    const q = Math.max(1, Math.min(20, parseInt(item.quantity, 10) || 1));
    quantities[item.id] = Math.min(20, (quantities[item.id] || 0) + q);
  }
  const line_items = Object.entries(quantities).map(([id, quantity]) => {
    const p = products[id];
    const product_data = { name: p.name };
    if (p.subtitle) product_data.description = p.subtitle;
    if (origin.startsWith("https://") && p.image) product_data.images = [new URL(p.image, origin + "/").href];
    return { price_data: { currency, unit_amount: Math.round(Number(p.price) * 100), product_data }, quantity };
  });
  if (!line_items.length) return Response.json({ error: "Your cart is empty." }, { status: 400 });

  // TODO: Set mode to "subscription" if selling recurring products.
  const mode = "payment";

  // Our own order number, stored on the session and the payment so it can be searched in the Stripe Dashboard.
  const orderNumber = newOrderNumber();

  const sessionParams = {
    ui_mode: "form",
    mode,
    line_items,
    client_reference_id: orderNumber,
    metadata: { order_number: orderNumber, delivery_zone: zone.id },
    billing_address_collection: "auto",
    phone_number_collection: { enabled: false },
    automatic_tax: { enabled: false },
    submit_type: "auto",
    integration_identifier: "custom_embedded_web_0001",
    // Delivery: address collected in the form; countries and rates come from shipping.zones in products.json.
    shipping_address_collection: { allowed_countries: allowedCountries },
    shipping_options: [{
      shipping_rate_data: {
        type: "fixed_amount",
        display_name: `Shipping & Delivery (${zone.short || zone.label})`,
        fixed_amount: { amount: shippingPence, currency },
      },
    }],
    // Where Stripe sends the customer back after a payment method that needs a redirect.
    return_url: `${origin}/?checkout=complete&session_id={CHECKOUT_SESSION_ID}`,
  };
  if (mode === "subscription") {
    sessionParams.payment_method_collection = "always";
  } else {
    sessionParams.payment_intent_data = {
      description: `Amanah order ${orderNumber}`,
      metadata: { order_number: orderNumber },
    };
  }

  try {
    const session = await stripe.checkout.sessions.create(sessionParams);
    return Response.json({
      client_secret: session.client_secret,
      publishable_key: env.STRIPE_PUBLISHABLE_KEY,
    });
  } catch (err) {
    console.error("Checkout Session creation failed:", err.type, err.code, err.message);
    const body = { error: "Checkout could not be started. Please try again." };
    // Test keys only: include Stripe's reason so setup problems can be diagnosed. Never shown with live keys.
    if (/^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY)) body.detail = `${err.type || ""} ${err.code || ""}: ${err.message}`.trim();
    return Response.json(body, { status: 500 });
  }
}

// "AMN-" and 8 random characters, leaving out ones that are easy to misread (0, O, 1, I, L).
function newOrderNumber() {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return "AMN-" + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}
