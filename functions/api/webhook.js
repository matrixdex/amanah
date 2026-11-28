// POST /api/webhook (Cloudflare Pages Function)
// Receives Stripe events. Point a webhook endpoint in the Stripe Dashboard at https://<your-domain>/api/webhook
// and subscribe it to checkout.session.completed and checkout.session.async_payment_succeeded.
import Stripe from "stripe";
import { orderSummary, customerEmail, shopEmail, emailConfigured, senderAddress, getMailer } from "./_order-email.js";

export async function onRequestPost({ request, env }) {
  if (!env.STRIPE_WEBHOOK_SECRET || !env.STRIPE_SECRET_KEY) return new Response("Stripe keys not configured", { status: 500 });

  const stripe = new Stripe(env.STRIPE_SECRET_KEY, {
    apiVersion: "2026-03-25.dahlia",
    httpClient: Stripe.createFetchHttpClient(),
  });

  let event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      await request.text(),
      request.headers.get("stripe-signature"),
      env.STRIPE_WEBHOOK_SECRET,
      undefined,
      Stripe.createSubtleCryptoProvider()
    );
  } catch (err) {
    console.log("Webhook signature verification failed.", err.message);
    return new Response("Invalid signature", { status: 400 });
  }

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object;
      // A session can complete before a delayed payment method has paid; that order is handled by
      // checkout.session.async_payment_succeeded once the money arrives.
      if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") {
        console.log("Checkout completed, payment pending:", session.id);
        break;
      }
      try {
        await fulfil(stripe, env, session, new URL(request.url).origin);
      } catch (err) {
        // Nothing was sent yet: a non-2xx response makes Stripe retry the event later.
        console.error("Order email failed for", session.id, err.message);
        return new Response("Order email failed", { status: 500 });
      }
      break;
    }
    default:
      console.log("Unhandled event type:", event.type);
  }

  return new Response(null, { status: 200 });
}

async function fulfil(stripe, env, session, origin) {
  if (!emailConfigured(env)) {
    console.warn("MS_TENANT_ID, MS_CLIENT_ID or MS_CLIENT_SECRET is not set: no order emails sent for", session.id);
    return;
  }
  const items = await stripe.checkout.sessions.listLineItems(session.id, { limit: 100 });
  const order = orderSummary(session, items.data);
  order.shippingWarning = await shippingCheck(env, session, origin);
  const site = env.SITE_URL || origin;
  const shopTo = env.ORDER_NOTIFY_EMAIL || senderAddress(env);
  const send = await getMailer(env);

  // 1. The customer's confirmation. If this fails, the error reaches Stripe, which retries the event.
  if (order.email) await send({ to: order.email, replyTo: shopTo, ...customerEmail(order, site) });

  // 2. The shop's notification. A failure here is only logged: retrying would send the customer a second
  //    confirmation, and the order is in the Stripe Dashboard either way.
  try {
    await send({ to: shopTo, replyTo: order.email || undefined, saveToSent: false, ...shopEmail(order, site) });
  } catch (err) {
    console.error("Shop notification failed for", order.number, session.id, err.message);
  }
  console.log("Order emails sent:", order.number, session.id);
  // TODO: store the order (Cloudflare D1) and create the Sendcloud label here.
}

// The rate is set in the browser's checkout flow, so double-check it against the address actually entered.
// Returns a note for the shop email if the charge does not match the address's zone, otherwise "".
async function shippingCheck(env, session, origin) {
  try {
    const country = session.collected_information?.shipping_details?.address?.country || session.shipping_details?.address?.country;
    if (!country) return "";
    const res = await env.ASSETS.fetch(new URL("/products.json", origin));
    const db = await res.json();
    const zone = (db.shipping?.zones || []).find((z) => z.countries.includes(country));
    const charged = session.total_details?.amount_shipping ?? 0;
    const expected = zone ? Math.round(Number(zone.rate || 0) * 100) : null;
    if (expected === null) return `The delivery address is in ${country}, which is not in any delivery zone.`;
    if (charged !== expected) return `Shipping charged was ${(charged / 100).toFixed(2)} but an address in ${country} should be charged ${(expected / 100).toFixed(2)}.`;
  } catch (e) {
    console.error("Shipping check failed:", e.message);
  }
  return "";
}
