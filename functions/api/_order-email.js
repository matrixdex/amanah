// Order emails, sent from the shop's Microsoft 365 mailbox through Microsoft Graph when a Checkout Session is paid.
// Used by webhook.js. This file exports no request handler, so it is not a public route.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// The number set when checkout started (see create-checkout-session.js); older sessions fall back to their ID.
export function orderNumber(session) {
  return session.metadata?.order_number || session.client_reference_id || "AMN-" + String(session.id).slice(-8).toUpperCase();
}

function money(pence, currency) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: (currency || "gbp").toUpperCase() }).format((pence || 0) / 100);
}

function addressLines(details) {
  const a = (details && details.address) || {};
  let country = a.country;
  try { country = new Intl.DisplayNames(["en-GB"], { type: "region" }).of(a.country) || a.country; } catch (e) {}
  return [details && details.name, a.line1, a.line2, a.city, a.state, a.postal_code, country].filter(Boolean);
}

// Everything both emails need, taken from the Checkout Session and its line items.
export function orderSummary(session, lineItems) {
  const currency = session.currency;
  const shipping = session.collected_information?.shipping_details || session.shipping_details || null;
  return {
    number: orderNumber(session),
    date: new Date((session.created || Date.now() / 1000) * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" }),
    email: session.customer_details?.email || "",
    name: session.customer_details?.name || shipping?.name || "",
    phone: session.customer_details?.phone || "",
    items: lineItems.map((li) => ({ name: li.description, quantity: li.quantity, total: money(li.amount_total, currency) })),
    subtotal: money(session.amount_subtotal, currency),
    shipping: money(session.total_details?.amount_shipping ?? session.shipping_cost?.amount_total ?? 0, currency),
    total: money(session.amount_total, currency),
    address: addressLines(shipping),
    paymentIntent: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id || "",
    livemode: !!session.livemode,
  };
}

const C = { bg: "#fbf8f5", card: "#ffffff", text: "#22362a", muted: "#66776b", line: "#e4e2da", teal: "#00626a", soft: "#eef1e4" };
const FONT = "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

function itemsTable(o) {
  const rows = o.items.map((i) => `
          <tr>
            <td style="padding:12px 0;border-bottom:1px solid ${C.line};font-size:16px;color:${C.text};">${esc(i.name)} &times; ${esc(i.quantity)}</td>
            <td style="padding:12px 0;border-bottom:1px solid ${C.line};font-size:16px;color:${C.text};text-align:right;white-space:nowrap;">${esc(i.total)}</td>
          </tr>`).join("");
  const sum = (label, value, bold) => `
          <tr>
            <td style="padding:${bold ? "14px" : "8px"} 0 0;font-size:16px;color:${bold ? C.text : C.muted};${bold ? "font-weight:600;" : ""}">${label}</td>
            <td style="padding:${bold ? "14px" : "8px"} 0 0;font-size:16px;color:${bold ? C.text : C.muted};text-align:right;white-space:nowrap;${bold ? "font-weight:600;" : ""}">${esc(value)}</td>
          </tr>`;
  return `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${rows}${sum("Subtotal", o.subtotal)}${sum("Shipping &amp; Delivery", o.shipping)}${sum("Total", o.total, true)}
        </table>`;
}

function layout({ preheader, body, site }) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>Amanah</title></head>
<body style="margin:0;padding:0;background:${C.bg};font-family:${FONT};color:${C.text};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg};">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
        <tr><td align="center" style="padding:0 0 24px;">
          <a href="${site}" style="text-decoration:none;color:${C.text};font-size:22px;font-weight:600;letter-spacing:-0.5px;">
            <img src="${site}/assets/logo.png" width="40" height="40" alt="" style="vertical-align:middle;border:0;border-radius:50%;margin-right:8px;">Amanah
          </a>
        </td></tr>
        <tr><td style="background:${C.card};border-radius:24px;padding:40px 32px;">${body}
        </td></tr>
        <tr><td align="center" style="padding:24px 8px 0;font-size:14px;line-height:1.6;color:${C.muted};">
          Amanah Health Products Limited. Registered in England and Wales. Company No. 15834639.<br>Registered office: P.O. Box No. 79414, London N12 2GU.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

const h1 = (t) => `<h1 style="margin:0 0 16px;font-size:30px;line-height:1.15;font-weight:500;letter-spacing:-0.8px;color:${C.text};">${t}</h1>`;
const p = (t, extra = "") => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:${C.muted};${extra}">${t}</p>`;
const label = (t) => `<p style="margin:32px 0 8px;font-size:14px;letter-spacing:1.5px;text-transform:uppercase;color:${C.muted};">${t}</p>`;

export function customerEmail(o, site) {
  const first = (o.name || "").trim().split(/\s+/)[0];
  const body = `
        ${h1(`Thank you${first ? `, ${esc(first)}` : ""}.`)}
        ${p(`We have received your order and are getting it ready. Orders ship within 3 working days.`)}
        ${p(`Order <strong style="color:${C.text};">${esc(o.number)}</strong> &middot; ${esc(o.date)}`, "margin-bottom:24px;")}
        ${itemsTable(o)}
        ${label("Delivering to")}
        ${p(o.address.map(esc).join("<br>"), "margin:0;")}
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:32px 0 0;"><tr><td style="background:${C.teal};border-radius:999px;">
          <a href="${site}/shipping.html" style="display:inline-block;padding:14px 28px;font-size:16px;color:#ffffff;text-decoration:none;">Shipping &amp; Returns</a>
        </td></tr></table>
        ${p(`Questions about your order? Reply to this email or write to <a href="mailto:info@amanahealth.uk" style="color:${C.teal};">info@amanahealth.uk</a>.`, "margin:32px 0 0;")}`;
  const text = [
    `Thank you${first ? `, ${first}` : ""}.`,
    "",
    "We have received your order and are getting it ready. Orders ship within 3 working days.",
    "",
    `Order ${o.number}, ${o.date}`,
    "",
    ...o.items.map((i) => `${i.name} x ${i.quantity}: ${i.total}`),
    `Subtotal: ${o.subtotal}`,
    `Shipping & Delivery: ${o.shipping}`,
    `Total: ${o.total}`,
    "",
    "Delivering to:",
    ...o.address,
    "",
    `Shipping & Returns: ${site}/shipping.html`,
    "Questions about your order? Reply to this email or write to info@amanahealth.uk.",
    "",
    "Amanah Health Products Limited. Registered in England and Wales. Company No. 15834639. Registered office: P.O. Box No. 79414, London N12 2GU.",
  ].join("\n");
  return { subject: `Your Amanah order ${o.number}`, html: layout({ preheader: `Order ${o.number} confirmed. Total ${o.total}.`, body, site }), text };
}

export function shopEmail(o, site) {
  const stripeLink = o.paymentIntent ? `https://dashboard.stripe.com/${o.livemode ? "" : "test/"}payments/${o.paymentIntent}` : "";
  const body = `
        ${h1(`New order <span style="white-space:nowrap;">${esc(o.number)}</span>`)}
        ${p(`${esc(o.date)}${o.livemode ? "" : ` &middot; <strong style="color:#b4541a;">Test order, no real payment</strong>`}`, "margin-bottom:24px;")}
        ${o.shippingWarning ? p(`<strong style="color:#b4541a;">Check shipping:</strong> ${esc(o.shippingWarning)}`, "margin-bottom:24px;") : ""}
        ${itemsTable(o)}
        ${label("Ship to")}
        ${p(o.address.map(esc).join("<br>"), "margin:0;")}
        ${label("Customer")}
        ${p([o.name, o.email && `<a href="mailto:${esc(o.email)}" style="color:${C.teal};">${esc(o.email)}</a>`, o.phone].filter(Boolean).map((x, i) => (i === 1 ? x : esc(x))).join("<br>"), "margin:0;")}
        ${stripeLink ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:32px 0 0;"><tr><td style="background:${C.teal};border-radius:999px;">
          <a href="${stripeLink}" style="display:inline-block;padding:14px 28px;font-size:16px;color:#ffffff;text-decoration:none;">View payment in Stripe</a>
        </td></tr></table>` : ""}`;
  const text = [
    `New order ${o.number}${o.livemode ? "" : " (TEST, no real payment)"}`,
    o.date,
    ...(o.shippingWarning ? ["", `CHECK SHIPPING: ${o.shippingWarning}`] : []),
    "",
    ...o.items.map((i) => `${i.name} x ${i.quantity}: ${i.total}`),
    "",
    `Subtotal: ${o.subtotal}`,
    `Shipping & Delivery: ${o.shipping}`,
    `Total: ${o.total}`,
    "",
    "Ship to:",
    ...o.address,
    "",
    "Customer:",
    ...[o.name, o.email, o.phone].filter(Boolean),
    ...(stripeLink ? ["", `Stripe: ${stripeLink}`] : []),
  ].join("\n");
  return { subject: `${o.livemode ? "" : "[TEST] "}New order ${o.number}: ${o.total}`, html: layout({ preheader: `${o.items.length} item${o.items.length === 1 ? "" : "s"}, ${o.total}`, body, site }), text };
}

export function emailConfigured(env) {
  return !!(env.MS_TENANT_ID && env.MS_CLIENT_ID && env.MS_CLIENT_SECRET);
}

export function senderAddress(env) {
  return env.MS_SENDER || "info@amanahealth.uk";
}

// App-only access token for Microsoft Graph (client credentials). The app may only send as the
// mailbox it is scoped to in Exchange Online; see STRIPE_INTEGRATION_TODO.md.
async function graphToken(env) {
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(env.MS_TENANT_ID)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.MS_CLIENT_ID,
      client_secret: env.MS_CLIENT_SECRET,
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`Microsoft sign-in ${res.status}: ${data.error || ""} ${(data.error_description || "").split("\r")[0]}`.trim());
  return data.access_token;
}

// Sends one email from the shop mailbox. Pass a token from getMailer() to reuse it for several emails.
export async function getMailer(env) {
  const token = await graphToken(env);
  const from = senderAddress(env);
  return async function send({ to, replyTo, subject, html, saveToSent = true }) {
    const message = {
      subject,
      body: { contentType: "HTML", content: html },
      toRecipients: [{ emailAddress: { address: to } }],
    };
    if (replyTo) message.replyTo = [{ emailAddress: { address: replyTo } }];
    const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(from)}/sendMail`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message, saveToSentItems: saveToSent }),
    });
    if (res.status !== 202) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Microsoft Graph ${res.status}: ${err.error?.code || ""} ${err.error?.message || ""}`.trim());
    }
  };
}
