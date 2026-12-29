import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHmac } from "node:crypto";
import request from "supertest";
import app from "../app.js";
import { config } from "../config.js";
import { query } from "../db/index.js";
import { createOrder } from "../lib/razorpay.js";
import { resetDb } from "./db-helpers.js";
import { createUser } from "./auth-helpers.js";

// Only the network call is mocked: the signature checks are the real ones.
vi.mock("../lib/razorpay.js", async (importOriginal) => ({ ...(await importOriginal()), createOrder: vi.fn() }));

const paymentSignature = (orderId, paymentId) =>
  createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(`${orderId}|${paymentId}`).digest("hex");
const webhookSignature = (raw) => createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(raw).digest("hex");

const credits = async (userId) => (await query("SELECT credits FROM users WHERE id = $1", [userId])).rows[0].credits;
const paymentRow = async (orderId) => (await query("SELECT * FROM payments WHERE order_id = $1", [orderId])).rows[0];
const purchases = async () => (await query("SELECT * FROM credit_ledger WHERE reason = 'purchase'")).rows;

let orderCounter = 0;
// Buys through POST /orders with Razorpay mocked; returns the response body (orderId, amountPaise, ...).
async function placeOrder(auth, packId = "pack5") {
  orderCounter += 1;
  const id = `order_Test${orderCounter}`;
  vi.mocked(createOrder).mockImplementationOnce(async ({ amountPaise, currency, receipt }) => ({
    id, entity: "order", amount: amountPaise, currency, receipt, status: "created",
  }));
  const res = await request(app).post("/api/billing/orders").set(auth).send({ packId });
  expect(res.status).toBe(200);
  return res.body;
}

const verify = (auth, orderId, paymentId = "pay_Test1", signature = paymentSignature(orderId, paymentId)) =>
  request(app)
    .post("/api/billing/verify")
    .set(auth)
    .send({ razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature });

function sendWebhook(event, signature) {
  const raw = typeof event === "string" ? event : JSON.stringify(event);
  const req = request(app).post("/api/billing/webhook").set("Content-Type", "application/json");
  if (signature !== null) req.set("X-Razorpay-Signature", signature ?? webhookSignature(raw));
  return req.send(raw);
}

const paymentCaptured = (orderId, { paymentId = "pay_Test1", amount = 4500, currency = "INR" } = {}) => ({
  entity: "event",
  event: "payment.captured",
  contains: ["payment"],
  payload: { payment: { entity: { id: paymentId, entity: "payment", amount, currency, status: "captured", order_id: orderId } } },
});

const orderPaid = (orderId, { paymentId = "pay_Test1", amount = 4500 } = {}) => ({
  entity: "event",
  event: "order.paid",
  contains: ["payment", "order"],
  payload: {
    payment: { entity: { id: paymentId, entity: "payment", amount, currency: "INR", status: "captured", order_id: orderId } },
    order: { entity: { id: orderId, entity: "order", amount, amount_paid: amount, amount_due: 0, currency: "INR", status: "paid" } },
  },
});

describe("billing", () => {
  beforeEach(async () => {
    await resetDb();
    vi.mocked(createOrder).mockReset();
    config.razorpay.enabled = true;
    // No test may reach the network.
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("tests must not use the network"); }));
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    config.razorpay.enabled = true;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("GET /api/billing/packs", () => {
    it("is public and lists the packs with the Razorpay key id", async () => {
      const res = await request(app).get("/api/billing/packs");
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        enabled: true,
        currency: "INR",
        razorpayKeyId: "rzp_test_key",
        packs: [
          { id: "single", name: "1 interview", credits: 1, amountPaise: 1000, perInterviewPaise: 1000, popular: false },
          { id: "pack5", name: "5 interviews", credits: 5, amountPaise: 4500, perInterviewPaise: 900, popular: true },
          { id: "pack15", name: "15 interviews", credits: 15, amountPaise: 12000, perInterviewPaise: 800, popular: false },
        ],
      });
    });

    it("says payments are off and hides the key id when Razorpay isn't configured", async () => {
      config.razorpay.enabled = false;
      const res = await request(app).get("/api/billing/packs");
      expect(res.body).toMatchObject({ success: true, enabled: false, razorpayKeyId: null });
      expect(res.body.packs).toHaveLength(3);
    });
  });

  describe("POST /api/billing/orders", () => {
    it("is 503 payments_disabled when Razorpay isn't configured", async () => {
      config.razorpay.enabled = false;
      const { auth } = await createUser();
      const res = await request(app).post("/api/billing/orders").set(auth).send({ packId: "single" });
      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({ success: false, code: "payments_disabled" });
      expect(createOrder).not.toHaveBeenCalled();
      expect((await query("SELECT * FROM payments")).rows).toHaveLength(0);
    });

    it("creates the Razorpay order and a 'created' payments row whose id is the receipt", async () => {
      const { user, auth } = await createUser({ name: "Asha" });
      const body = await placeOrder(auth, "pack5");

      expect(body).toEqual({
        success: true,
        orderId: "order_Test" + orderCounter,
        amountPaise: 4500,
        currency: "INR",
        keyId: "rzp_test_key",
        packId: "pack5",
        credits: 5,
        name: "5 interviews",
        prefill: { email: user.email, name: "Asha" },
      });
      const row = await paymentRow(body.orderId);
      expect(row).toMatchObject({ user_id: user.id, pack_id: "pack5", credits: 5, amount_paise: 4500, currency: "INR", status: "created", payment_id: null });
      expect(createOrder).toHaveBeenCalledWith({
        amountPaise: 4500,
        currency: "INR",
        receipt: row.id,
        notes: { userId: user.id, packId: "pack5" },
      });
    });

    it("rejects an unknown pack", async () => {
      const { auth } = await createUser();
      const res = await request(app).post("/api/billing/orders").set(auth).send({ packId: "pack1000" });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("validation_error");
      expect(createOrder).not.toHaveBeenCalled();
    });

    it("needs a login and a verified email", async () => {
      expect((await request(app).post("/api/billing/orders").send({ packId: "single" })).status).toBe(401);
      const { auth } = await createUser({ verified: false });
      const res = await request(app).post("/api/billing/orders").set(auth).send({ packId: "single" });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("email_not_verified");
    });

    it("is 502 without details when Razorpay fails, and leaves no payments row", async () => {
      const { auth } = await createUser();
      vi.mocked(createOrder).mockRejectedValueOnce(new Error("Razorpay order creation failed with status 401"));
      const res = await request(app).post("/api/billing/orders").set(auth).send({ packId: "single" });
      expect(res.status).toBe(502);
      expect(res.body.error).toBe("Couldn't start the payment. Please try again.");
      expect((await query("SELECT * FROM payments")).rows).toHaveLength(0);
    });
  });

  describe("POST /api/billing/verify", () => {
    it("credits the pack once with a correct signature; calling it again changes nothing", async () => {
      const { user, auth } = await createUser();
      const { orderId } = await placeOrder(auth, "pack5");

      const first = await verify(auth, orderId, "pay_A");
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ success: true, credits: 5, user: { id: user.id, credits: 5 } });

      const again = await verify(auth, orderId, "pay_A");
      expect(again.status).toBe(200);
      expect(again.body).toMatchObject({ success: true, credits: 5, user: { credits: 5 } });

      expect(await credits(user.id)).toBe(5);
      expect(await purchases()).toHaveLength(1);
      expect(await paymentRow(orderId)).toMatchObject({ status: "paid", payment_id: "pay_A" });
      expect((await paymentRow(orderId)).paid_at).not.toBeNull();
    });

    it("is 400 on a wrong signature and credits nothing", async () => {
      const { user, auth } = await createUser();
      const { orderId } = await placeOrder(auth);
      const res = await verify(auth, orderId, "pay_A", paymentSignature(orderId, "pay_OTHER"));
      expect(res.status).toBe(400);
      expect((await verify(auth, orderId, "pay_A", "abc")).status).toBe(400);
      expect(await credits(user.id)).toBe(0);
      expect((await paymentRow(orderId)).status).toBe("created");
    });

    it("is 404 for someone else's order, even with a valid signature", async () => {
      const owner = await createUser();
      const other = await createUser();
      const { orderId } = await placeOrder(owner.auth);
      const res = await verify(other.auth, orderId, "pay_A");
      expect(res.status).toBe(404);
      expect(await credits(other.user.id)).toBe(0);
      expect(await credits(owner.user.id)).toBe(0);
      expect((await paymentRow(orderId)).status).toBe("created");
    });

    it("needs a login", async () => {
      const res = await request(app).post("/api/billing/verify").send({});
      expect(res.status).toBe(401);
    });
  });

  describe("POST /api/billing/webhook", () => {
    it("credits once on payment.captured; a replay of the same event changes nothing", async () => {
      const { user, auth } = await createUser();
      const { orderId } = await placeOrder(auth);

      const first = await sendWebhook(paymentCaptured(orderId));
      expect(first.status).toBe(200);
      expect(first.body).toEqual({ ok: true });
      const replay = await sendWebhook(paymentCaptured(orderId));
      expect(replay.status).toBe(200);

      expect(await credits(user.id)).toBe(5);
      expect(await purchases()).toHaveLength(1);
      expect(await paymentRow(orderId)).toMatchObject({ status: "paid", payment_id: "pay_Test1" });
    });

    it("credits on order.paid too", async () => {
      const { user, auth } = await createUser();
      const { orderId } = await placeOrder(auth, "pack15");
      const res = await sendWebhook(orderPaid(orderId, { amount: 12000 }));
      expect(res.status).toBe(200);
      expect(await credits(user.id)).toBe(15);
    });

    it("doesn't credit when the amount paid isn't the stored amount", async () => {
      const { user, auth } = await createUser();
      const { orderId } = await placeOrder(auth, "pack5");
      expect((await sendWebhook(paymentCaptured(orderId, { amount: 1000 }))).status).toBe(200);
      expect((await sendWebhook(orderPaid(orderId, { amount: 100 }))).status).toBe(200);
      expect((await sendWebhook(paymentCaptured(orderId, { currency: "USD" }))).status).toBe(200);
      expect(await credits(user.id)).toBe(0);
      expect((await paymentRow(orderId)).status).toBe("created");
    });

    it("is 400 on a bad or missing signature", async () => {
      const { user, auth } = await createUser();
      const { orderId } = await placeOrder(auth);
      expect((await sendWebhook(paymentCaptured(orderId), "0".repeat(64))).status).toBe(400);
      expect((await sendWebhook(paymentCaptured(orderId), "short")).status).toBe(400);
      expect((await sendWebhook(paymentCaptured(orderId), null)).status).toBe(400);
      // Signed for different bytes than the ones sent.
      expect((await sendWebhook(paymentCaptured(orderId), webhookSignature("{}"))).status).toBe(400);
      expect(await credits(user.id)).toBe(0);
    });

    it("is 400 for a signed body that isn't a Razorpay event, never a 500", async () => {
      expect((await sendWebhook("not json")).status).toBe(400);
      expect((await sendWebhook("[1,2]")).status).toBe(400);
      const { auth } = await createUser();
      const { orderId } = await placeOrder(auth);
      const broken = paymentCaptured(orderId);
      delete broken.payload.payment.entity.amount;
      expect((await sendWebhook(broken)).status).toBe(400);
    });

    it("answers 200 and does nothing for unknown orders and other events", async () => {
      const { user, auth } = await createUser();
      const { orderId } = await placeOrder(auth);
      expect((await sendWebhook(paymentCaptured("order_Unknown"))).body).toEqual({ ok: true });
      expect((await sendWebhook({ ...paymentCaptured(orderId), event: "payment.failed" })).body).toEqual({ ok: true });
      const noOrder = paymentCaptured(orderId);
      delete noOrder.payload.payment.entity.order_id;
      expect((await sendWebhook(noOrder)).status).toBe(200);
      expect(await credits(user.id)).toBe(0);
    });

    it("credits once when both /verify and the webhook arrive for the same order", async () => {
      const { user, auth } = await createUser();
      const first = await placeOrder(auth, "pack5");
      expect((await verify(auth, first.orderId, "pay_V")).status).toBe(200);
      expect((await sendWebhook(paymentCaptured(first.orderId, { paymentId: "pay_V" }))).status).toBe(200);
      expect(await credits(user.id)).toBe(5);

      const second = await placeOrder(auth, "single");
      expect((await sendWebhook(orderPaid(second.orderId, { paymentId: "pay_W", amount: 1000 }))).status).toBe(200);
      const late = await verify(auth, second.orderId, "pay_W");
      expect(late.status).toBe(200);
      expect(late.body.user.credits).toBe(6);

      // And when they race.
      const third = await placeOrder(auth, "single");
      await Promise.all([
        verify(auth, third.orderId, "pay_X"),
        sendWebhook(paymentCaptured(third.orderId, { paymentId: "pay_X", amount: 1000 })),
      ]);
      expect(await credits(user.id)).toBe(7);
      expect(await purchases()).toHaveLength(3);
    });
  });

  describe("GET /api/billing/history", () => {
    it("lists the user's own payments and ledger, newest first", async () => {
      const { user, auth } = await createUser();
      const paid = await placeOrder(auth, "pack5");
      await verify(auth, paid.orderId, "pay_H");
      const open = await placeOrder(auth, "single");
      const other = await createUser();
      await placeOrder(other.auth, "pack15");

      const res = await request(app).get("/api/billing/history").set(auth);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const rows = (await query("SELECT id, order_id FROM payments WHERE user_id = $1", [user.id])).rows;
      const idOf = (orderId) => rows.find((r) => r.order_id === orderId).id;
      expect(res.body.payments).toEqual([
        { id: idOf(open.orderId), packId: "single", credits: 1, amountPaise: 1000, status: "created", createdAt: expect.any(String), paidAt: null },
        { id: idOf(paid.orderId), packId: "pack5", credits: 5, amountPaise: 4500, status: "paid", createdAt: expect.any(String), paidAt: expect.any(String) },
      ]);
      expect(res.body.ledger).toEqual([{ delta: 5, reason: "purchase", balanceAfter: 5, createdAt: expect.any(String) }]);
    });

    it("needs a login", async () => {
      expect((await request(app).get("/api/billing/history")).status).toBe(401);
    });
  });
});

describe("lib/razorpay.js createOrder", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("POSTs the order to Razorpay with Basic auth", async () => {
    const { createOrder: realCreateOrder } = await vi.importActual("../lib/razorpay.js");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "order_Real" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const order = await realCreateOrder({ amountPaise: 1000, currency: "INR", receipt: "r-1", notes: { packId: "single" } });
    expect(order).toEqual({ id: "order_Real" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.razorpay.com/v1/orders");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from("rzp_test_key:rzp_test_secret").toString("base64")}`);
    expect(JSON.parse(init.body)).toEqual({ amount: 1000, currency: "INR", receipt: "r-1", notes: { packId: "single" } });
  });

  it("throws without Razorpay's error text in the message", async () => {
    const { createOrder: realCreateOrder } = await vi.importActual("../lib/razorpay.js");
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"error":{"description":"internal detail"}}', { status: 400 })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const err = await realCreateOrder({ amountPaise: 1000, currency: "INR", receipt: "r", notes: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).not.toMatch(/internal detail/);
  });
});
