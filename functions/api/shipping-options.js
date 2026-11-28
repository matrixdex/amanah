// POST /api/shipping-options (Cloudflare Pages Function)
// Called by the checkout when the customer picks a delivery country. Sets that country's shipping rate
// (from shipping.zones in products.json) on the open Checkout Session, so Stripe charges the right amount.
import Stripe from "stripe";

export async function onRequestPost({ request, env }) {
  if (!env.STRIPE_SECRET_KEY) return Response.json({ error: "Payments are not set up yet." }, { status: 503 });

  let body = {};
  try { body = await request.json(); } catch (e) {}
  const sessionId = String(body.session_id || "");
  const country = String(body.country || "").toUpperCase();
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId) || !/^[A-Z]{2}$/.test(country)) {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  let db;
  try {
    const res = await env.ASSETS.fetch(new URL("/products.json", request.url));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    db = await res.json();
  } catch (err) {
    console.error("products.json could not be read:", err.message);
    return Response.json({ error: "We could not work out shipping. Please try again." }, { status: 500 });
  }
  const zones = Array.isArray(db.shipping?.zones) ? db.shipping.zones : [];
  const zone = zones.find((z) => z.countries.includes(country));
  if (!zone) return Response.json({ error: "Sorry, we do not deliver to this country." }, { status: 400 });

  const stripe = new Stripe(env.STRIPE_SECRET_KEY, {
    apiVersion: "2026-03-25.dahlia",
    httpClient: Stripe.createFetchHttpClient(),
  });
  try {
    const session = await stripe.checkout.sessions.update(sessionId, {
      shipping_options: [{
        shipping_rate_data: {
          type: "fixed_amount",
          display_name: `Shipping & Delivery (${zone.short || zone.label})`,
          fixed_amount: { amount: Math.round(Number(zone.rate || 0) * 100), currency: String(db.currency || "GBP").toLowerCase() },
        },
      }],
      metadata: { delivery_zone: zone.id },
    });
    return Response.json({ zone: zone.id, shipping: zone.rate, amount_total: session.amount_total });
  } catch (err) {
    console.error("Shipping update failed:", err.type, err.code, err.message);
    return Response.json({ error: "We could not work out shipping. Please try again." }, { status: 500 });
  }
}
