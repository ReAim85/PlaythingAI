import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { query, tx } from "../db/index.js";
import { changeCredits } from "../lib/credits.js";
import { hashToken, newToken } from "../lib/tokens.js";
import { resetDb } from "./db-helpers.js";
import { createUser } from "./auth-helpers.js";

const me = (token) => request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);
const login = (email, password) => request(app).post("/api/auth/login").send({ email, password });
const count = async (table, userId) =>
  (await query(`SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1`, [userId])).rows[0].n;

// One of everything a user can have: an analysis, an interview, a paid order, its credits, a saved key, an email link.
async function addData(userId, tag) {
  const { rows } = await query(
    `INSERT INTO resume_analyses (user_id, job_title, jd_key, ats_score, result)
     VALUES ($1, $2, 'swe', 72, $3) RETURNING id`,
    [userId, `${tag} engineer`, JSON.stringify({ atsScore: 72, tag })],
  );
  await query(
    `INSERT INTO interviews (user_id, analysis_id, mode, status, job_title, ended_at, duration_seconds, transcript,
                             evaluation, overall_score)
     VALUES ($1, $2, 'credit', 'completed', $3, now(), 600, $4, $5, 7.5)`,
    [
      userId, rows[0].id, `${tag} engineer`,
      JSON.stringify([{ role: "interviewer", text: `Hello ${tag}` }]), JSON.stringify({ summary: `Good ${tag}` }),
    ],
  );
  await query(
    `INSERT INTO payments (user_id, order_id, payment_id, pack_id, credits, amount_paise, status, paid_at)
     VALUES ($1, $2, $3, 'pack5', 5, 4500, 'paid', now())`,
    [userId, `order_${tag}`, `pay_${tag}`],
  );
  await tx((c) => changeCredits(c, userId, 5, "purchase", `order_${tag}`));
  await query(
    "INSERT INTO user_api_keys (user_id, ciphertext, iv, auth_tag, last4) VALUES ($1, $2, $3, $4, 'WXYZ')",
    [userId, `CIPHERTEXT-${tag}`, `IV-${tag}`, `AUTHTAG-${tag}`],
  );
  await query(
    `INSERT INTO email_tokens (user_id, purpose, token_hash, expires_at)
     VALUES ($1, 'verify', $2, now() + interval '1 day')`,
    [userId, hashToken(newToken())],
  );
}

describe("account", () => {
  beforeEach(resetDb);

  it("needs a login", async () => {
    expect((await request(app).patch("/api/account").send({ name: "X" })).status).toBe(401);
    expect((await request(app).post("/api/account/change-password").send({})).status).toBe(401);
    expect((await request(app).get("/api/account/export")).status).toBe(401);
    expect((await request(app).delete("/api/account").send({ password: "whatever-1" })).status).toBe(401);
  });

  it("renames the user", async () => {
    const { auth, token } = await createUser({ name: "Old Name" });
    const res = await request(app).patch("/api/account").set(auth).send({ name: "  Asha Rao  " });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, user: { name: "Asha Rao" } });
    expect(res.text).not.toContain("password_hash");

    for (const name of ["", "   ", "x".repeat(101), 42, undefined]) {
      const bad = await request(app).patch("/api/account").set(auth).send({ name });
      expect(bad.status).toBe(400);
      expect(bad.body.code).toBe("validation_error");
    }
    expect((await me(token)).body.user.name).toBe("Asha Rao");
  });

  it("changes the password, keeps this session and logs out the others", async () => {
    const { user, auth, token, password } = await createUser();
    const other = (await login(user.email, password)).body.token;
    const change = (body) => request(app).post("/api/account/change-password").set(auth).send(body);

    const wrong = await change({ currentPassword: "not-my-password", newPassword: "brand-new-pass-2" });
    expect(wrong.status).toBe(400);
    expect(wrong.body).toEqual({ success: false, error: "Your current password is wrong.", code: "validation_error" });
    expect((await change({ currentPassword: password, newPassword: "short" })).status).toBe(400);
    expect((await me(other)).status).toBe(200);
    expect((await login(user.email, password)).status).toBe(200);

    const res = await change({ currentPassword: password, newPassword: "brand-new-pass-2" });
    expect(res.status).toBe(204);
    expect((await me(token)).status).toBe(200);
    expect((await me(other)).status).toBe(401);
    expect((await login(user.email, password)).status).toBe(401);
    expect((await login(user.email, "brand-new-pass-2")).status).toBe(200);
  });

  it("exports the user's own data and no secrets", async () => {
    const { user, auth } = await createUser({ email: "owner@example.com" });
    const other = await createUser({ email: "other@example.com" });
    await addData(user.id, "mine");
    await addData(other.user.id, "theirs");

    const res = await request(app).get("/api/account/export").set(auth);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.user).toEqual({
      id: user.id, email: "owner@example.com", name: "Test User", emailVerified: true, credits: 5, hasGeminiKey: true,
      geminiKeyLast4: "WXYZ", isAdmin: false, interviewMinutes: { credit: 10, byok: 10 }, createdAt: user.created_at.toISOString(),
    });
    expect(res.body.resume_analyses).toEqual([
      expect.objectContaining({ job_title: "mine engineer", ats_score: 72, result: { atsScore: 72, tag: "mine" } }),
    ]);
    expect(res.body.interviews).toEqual([
      expect.objectContaining({
        mode: "credit", status: "completed", duration_seconds: 600, overall_score: 7.5,
        transcript: [{ role: "interviewer", text: "Hello mine" }], evaluation: { summary: "Good mine" },
      }),
    ]);
    expect(res.body.payments).toEqual([
      expect.objectContaining({ order_id: "order_mine", payment_id: "pay_mine", amount_paise: 4500, status: "paid" }),
    ]);
    expect(res.body.credit_ledger).toEqual([
      expect.objectContaining({ delta: 5, reason: "purchase", ref: "order_mine", balance_after: 5 }),
    ]);

    for (const secret of [
      user.password_hash, "password_hash", "scrypt", "ciphertext", "CIPHERTEXT-mine", "IV-mine", "AUTHTAG-mine",
      "token_hash", "theirs", "other@example.com", other.user.id,
    ]) {
      expect(res.text).not.toContain(secret);
    }
  });

  it("deletes the account only with the right password; the payment stays, unlinked", async () => {
    const { user, auth, token, password } = await createUser();
    await addData(user.id, "gone");
    const tables = ["sessions", "email_tokens", "credit_ledger", "user_api_keys", "resume_analyses", "interviews"];
    for (const table of tables) expect(await count(table, user.id)).toBe(1);

    const wrong = await request(app).delete("/api/account").set(auth).send({ password: "not-my-password" });
    expect(wrong.status).toBe(400);
    expect(wrong.body).toMatchObject({ success: false, code: "validation_error" });
    expect((await request(app).delete("/api/account").set(auth).send({})).status).toBe(400);
    expect((await me(token)).status).toBe(200);

    const res = await request(app).delete("/api/account").set(auth).send({ password });
    expect(res.status).toBe(204);
    expect((await me(token)).status).toBe(401);
    expect((await query("SELECT count(*)::int AS n FROM users WHERE id = $1", [user.id])).rows[0].n).toBe(0);
    for (const table of tables) expect(await count(table, user.id)).toBe(0);
    const { rows } = await query("SELECT user_id, order_id, status, amount_paise FROM payments");
    expect(rows).toEqual([{ user_id: null, order_id: "order_gone", status: "paid", amount_paise: 4500 }]);
  });
});
