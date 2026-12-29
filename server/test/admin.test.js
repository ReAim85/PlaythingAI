import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { query } from "../db/index.js";
import { resetDb } from "./db-helpers.js";
import { createUser } from "./auth-helpers.js";

describe("GET /api/admin/stats", () => {
  beforeEach(resetDb);

  it("is only for admins", async () => {
    const { auth } = await createUser();
    expect((await request(app).get("/api/admin/stats")).status).toBe(401);
    const res = await request(app).get("/api/admin/stats").set(auth);
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ success: false, code: "forbidden" });
  });

  it("counts users, interviews and paid revenue", async () => {
    const { user: admin, auth } = await createUser();
    await query("UPDATE users SET is_admin = true WHERE id = $1", [admin.id]);
    const { user } = await createUser({ verified: false, credits: 3 });
    await query("INSERT INTO interviews (user_id, mode, status) VALUES ($1, 'credit', 'completed'), ($1, 'byok', 'failed')", [user.id]);
    await query(
      `INSERT INTO payments (user_id, order_id, pack_id, credits, amount_paise, status, paid_at) VALUES
         ($1, 'order_a', 'pack5', 5, 4500, 'paid', now()),
         ($1, 'order_b', 'single', 1, 1000, 'created', NULL)`,
      [user.id],
    );
    const res = await request(app).get("/api/admin/stats").set(auth);
    expect(res.status).toBe(200);
    expect(res.body.stats).toMatchObject({
      usersTotal: 2, usersVerified: 1, signups24h: 2, interviews24h: 2, creditInterviews24h: 1, byokInterviews24h: 1,
      failedInterviews24h: 1, revenuePaise24h: 4500, revenuePaise30d: 4500, creditsOutstanding: 3,
    });
  });
});
