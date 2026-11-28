// POST /api/webhook (Cloudflare Pages Function)
// Receives Stripe events. Point a webhook endpoint in the Stripe Dashboard at https://<your-domain>/api/webhook
// and subscribe it to checkout.session.completed and checkout.session.async_payment_succeeded.
import Stripe from "stripe";
import { orderSummary, customerEmail, shopEmail, sendEmail } from "./_order-email.js";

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
        // A non-2xx response makes Stripe retry the event later; the idempotency keys prevent duplicate emails.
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
  if (!env.RESEND_API_KEY) {
    console.warn("RESEND_API_KEY is not set: no order emails sent for", session.id);
    return;
  }
  const items = await stripe.checkout.sessions.listLineItems(session.id, { limit: 100 });
  const order = orderSummary(session, items.data);
  const site = env.SITE_URL || origin;
  const shopTo = env.ORDER_NOTIFY_EMAIL || "info@amanahealth.uk";

  if (order.email) {
    const mail = customerEmail(order, site);
    await sendEmail(env, { to: order.email, replyTo: shopTo, ...mail, idempotencyKey: `${session.id}-customer` });
  }
  const mail = shopEmail(order, site);
  await sendEmail(env, { to: shopTo, replyTo: order.email || undefined, ...mail, idempotencyKey: `${session.id}-shop` });
  console.log("Order emails sent:", order.number, session.id);
  // TODO: store the order (Cloudflare D1) and create the Sendcloud label here.
}
