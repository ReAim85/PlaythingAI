// Billing (docs/product/API.md, "Billing"): credit packs, Razorpay orders, payment verification, history and the
// Razorpay webhook. A payment is credited at most once, whichever path arrives first (the browser's /verify or the
// webhook): both lock the payment row, and changeCredits is idempotent on ("purchase", order_id).
import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { config } from "../config.js";
import { CURRENCY, PACKS, getPack } from "../config/pricing.js";
import { query, tx } from "../db/index.js";
import { changeCredits } from "../lib/credits.js";
import { AppError, badRequest, notFound, unavailable, validate } from "../lib/errors.js";
import { createOrder, verifyPaymentSignature, verifyWebhookSignature } from "../lib/razorpay.js";
import { loadPublicUser } from "../lib/users.js";
import { requireAuth, requireVerified } from "../middleware/auth.js";
import { limiter } from "../lib/rateLimits.js";

const router = Router();

const paymentsDisabled = () =>
  unavailable("Payments aren't available right now. Please try again later.", "payments_disabled");

// Marks a payment paid and adds its credits, once. `payment` must be locked (SELECT ... FOR UPDATE) in this transaction.
async function markPaid(client, payment, razorpayPaymentId) {
  if (payment.status === "paid") return;
  await client.query("UPDATE payments SET status = 'paid', payment_id = $2, paid_at = now() WHERE id = $1", [
    payment.id,
    razorpayPaymentId,
  ]);
  // user_id is NULL when the account was deleted: keep the payment for accounting, there is nobody to credit.
  if (payment.user_id) await changeCredits(client, payment.user_id, payment.credits, "purchase", payment.order_id);
}

const lockPayment = async (client, orderId) =>
  (await client.query("SELECT * FROM payments WHERE order_id = $1 FOR UPDATE", [orderId])).rows[0];

router.get("/packs", (_req, res) => {
  res.json({
    success: true,
    enabled: config.razorpay.enabled,
    currency: CURRENCY,
    razorpayKeyId: config.razorpay.enabled ? config.razorpay.keyId : null,
    packs: PACKS,
  });
});

const orderSchema = z.object({ packId: z.string().max(40) });

// Each order is a Razorpay API call: plenty for real buyers, not enough to hammer Razorpay through us.
const orderLimit = limiter({ name: "billing-orders", windowMs: 60 * 60_000, limit: 20, by: "user" });

router.post("/orders", requireAuth, requireVerified, orderLimit, async (req, res) => {
  if (!config.razorpay.enabled) throw paymentsDisabled();
  const pack = getPack(validate(orderSchema, req.body).packId);
  if (!pack) throw badRequest("Unknown pack.");

  // The payments row id is the Razorpay receipt. The row is written once Razorpay has given us the order id; the
  // browser only gets the order (and can only pay) after that.
  const paymentRowId = randomUUID();
  let order;
  try {
    order = await createOrder({
      amountPaise: pack.amountPaise,
      currency: CURRENCY,
      receipt: paymentRowId,
      notes: { userId: req.user.id, packId: pack.id },
    });
    if (typeof order?.id !== "string" || !order.id) throw new Error("Razorpay returned an order without an id");
  } catch (err) {
    console.error("[billing] couldn't create a Razorpay order:", err.message);
    throw new AppError(502, "server_error", "Couldn't start the payment. Please try again.");
  }
  await query(
    `INSERT INTO payments (id, user_id, order_id, pack_id, credits, amount_paise, currency, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'created')`,
    [paymentRowId, req.user.id, order.id, pack.id, pack.credits, pack.amountPaise, CURRENCY],
  );

  res.json({
    success: true,
    orderId: order.id,
    amountPaise: pack.amountPaise,
    currency: CURRENCY,
    keyId: config.razorpay.keyId,
    packId: pack.id,
    credits: pack.credits,
    name: pack.name,
    prefill: { email: req.user.email, name: req.user.name || "" },
  });
});

const verifySchema = z.object({
  razorpay_order_id: z.string().min(1).max(100),
  razorpay_payment_id: z.string().min(1).max(100),
  razorpay_signature: z.string().min(1).max(200),
});

// Called by the browser right after Checkout succeeds. Safe to call again: the second call changes nothing.
router.post("/verify", requireAuth, async (req, res) => {
  if (!config.razorpay.enabled) throw paymentsDisabled();
  const body = validate(verifySchema, req.body);
  if (!verifyPaymentSignature(body.razorpay_order_id, body.razorpay_payment_id, body.razorpay_signature)) {
    throw badRequest("We couldn't verify this payment.");
  }
  const result = await tx(async (client) => {
    const payment = await lockPayment(client, body.razorpay_order_id);
    if (!payment || payment.user_id !== req.user.id) throw notFound("We couldn't find this order.");
    await markPaid(client, payment, body.razorpay_payment_id);
    return { credits: payment.credits, user: await loadPublicUser(req.user.id, client) };
  });
  res.json({ success: true, ...result });
});

router.get("/history", requireAuth, async (req, res) => {
  const [payments, ledger] = await Promise.all([
    query(
      `SELECT id, pack_id, credits, amount_paise, status, created_at, paid_at FROM payments
        WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200`,
      [req.user.id],
    ),
    query(
      `SELECT delta, reason, balance_after, created_at FROM credit_ledger
        WHERE user_id = $1 ORDER BY id DESC LIMIT 200`,
      [req.user.id],
    ),
  ]);
  res.json({
    success: true,
    payments: payments.rows.map((p) => ({
      id: p.id,
      packId: p.pack_id,
      credits: p.credits,
      amountPaise: p.amount_paise,
      status: p.status,
      createdAt: p.created_at,
      paidAt: p.paid_at,
    })),
    ledger: ledger.rows.map((l) => ({
      delta: l.delta,
      reason: l.reason,
      balanceAfter: l.balance_after,
      createdAt: l.created_at,
    })),
  });
});

const PAID_EVENTS = new Set(["payment.captured", "order.paid"]);

// POST /api/billing/webhook (mounted in app.js before the JSON parser): req.body is the raw Buffer Razorpay signed.
// The backup path when the browser closed before /verify. Answers 200 to every signed event it doesn't act on (an
// error would make Razorpay retry it for a day); 400 for a bad signature or an unreadable payload.
export async function webhookHandler(req, res) {
  if (!config.razorpay.webhookSecret) {
    return res.status(503).json({ success: false, error: "Payments are not set up yet.", code: "payments_disabled" });
  }
  const invalid = (error) => res.status(400).json({ success: false, error, code: "validation_error" });
  if (!verifyWebhookSignature(req.body, req.get("x-razorpay-signature"))) return invalid("Invalid signature.");

  let event;
  try {
    event = JSON.parse(req.body.toString("utf8"));
  } catch {
    return invalid("Invalid payload.");
  }
  if (!event || typeof event !== "object" || typeof event.event !== "string") return invalid("Invalid payload.");
  if (!PAID_EVENTS.has(event.event)) {
    console.info(`[billing] webhook: ignored ${event.event}`);
    return res.json({ ok: true });
  }

  const paymentEntity = event.payload?.payment?.entity;
  const orderEntity = event.payload?.order?.entity;
  const orderId = paymentEntity?.order_id ?? orderEntity?.id;
  if (typeof orderId !== "string" || !orderId) {
    console.info(`[billing] webhook: ${event.event} without an order id, ignored`);
    return res.json({ ok: true });
  }
  const razorpayPaymentId = paymentEntity?.id;
  const amount = paymentEntity?.amount ?? orderEntity?.amount_paid;
  const currency = paymentEntity?.currency ?? orderEntity?.currency;
  if (typeof razorpayPaymentId !== "string" || !razorpayPaymentId || !Number.isInteger(amount)) {
    return invalid("Invalid payload.");
  }

  const outcome = await tx(async (client) => {
    const payment = await lockPayment(client, orderId);
    if (!payment) return "unknown order";
    if (amount !== payment.amount_paise || (currency && currency !== payment.currency)) return "amount mismatch";
    await markPaid(client, payment, razorpayPaymentId);
    return "paid";
  });
  if (outcome === "unknown order") console.info(`[billing] webhook: ${event.event} for unknown order ${orderId}, ignored`);
  if (outcome === "amount mismatch") {
    console.error(`[billing] webhook: ${event.event} for ${orderId} paid ${amount} ${currency}, not the stored amount; not credited`);
  }
  res.json({ ok: true });
}

export default router;
