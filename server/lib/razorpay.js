// Razorpay: creates orders (Orders API) and checks the signatures Razorpay puts on payments and webhooks.
// createOrder is the only network call (tests mock it); the signature checks are pure.
import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";

const API_URL = "https://api.razorpay.com/v1";

// Returns the Razorpay order ({ id, amount, currency, receipt, status, ... }). Amounts are in paise.
export async function createOrder({ amountPaise, currency, receipt, notes }) {
  const { keyId, keySecret } = config.razorpay;
  if (!keyId || !keySecret) throw new Error("Razorpay keys are not set");

  const response = await fetch(`${API_URL}/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
    },
    body: JSON.stringify({ amount: amountPaise, currency, receipt, notes }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    console.error(`[razorpay] creating an order failed with status ${response.status}: ${body.slice(0, 500)}`);
    throw new Error(`Razorpay order creation failed with status ${response.status}`);
  }
  return response.json();
}

// Constant-time comparison of two hex signatures (different lengths are simply unequal).
function sameSignature(expectedHex, given) {
  if (typeof given !== "string") return false;
  const expected = Buffer.from(expectedHex, "utf8");
  const actual = Buffer.from(given, "utf8");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// The signature Checkout hands the browser after a successful payment: HMAC-SHA256 of "order_id|payment_id".
export function verifyPaymentSignature(orderId, paymentId, signature) {
  if (!config.razorpay.keySecret) return false;
  const expected = createHmac("sha256", config.razorpay.keySecret).update(`${orderId}|${paymentId}`).digest("hex");
  return sameSignature(expected, signature);
}

// X-Razorpay-Signature on a webhook: HMAC-SHA256 of the exact raw body bytes with the webhook secret.
export function verifyWebhookSignature(rawBody, signature) {
  if (!config.razorpay.webhookSecret || !Buffer.isBuffer(rawBody)) return false;
  const expected = createHmac("sha256", config.razorpay.webhookSecret).update(rawBody).digest("hex");
  return sameSignature(expected, signature);
}
