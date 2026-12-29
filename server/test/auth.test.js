import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import app from "../app.js";
import { config } from "../config.js";
import { query } from "../db/index.js";
import { hashToken, newToken } from "../lib/tokens.js";
import { outbox, sendEmail, verifyEmail } from "../lib/email.js";
import { setRateLimitsInTests } from "../lib/rateLimits.js";
import { resetDb } from "./db-helpers.js";
import { createUser } from "./auth-helpers.js";
import { freeCreditKey } from "../routes/auth.js";

// Emails land in `outbox`, never at Resend, even if RESEND_API_KEY happens to be set in the shell.
config.email.resendApiKey = undefined;

const INVALID_LINK = { success: false, error: "This link is invalid or has expired.", code: "validation_error" };
const WRONG_LOGIN = { success: false, error: "Email or password is wrong.", code: "unauthorized" };

function post(path, body, { token, ip } = {}) {
  let req = request(app).post(path);
  if (token) req = req.set("Authorization", `Bearer ${token}`);
  if (ip) req = req.set("X-Forwarded-For", ip);
  return body === undefined ? req : req.send(body);
}
const me = (token) => request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);
const verify = (token) => post("/api/auth/verify-email", { token });
const credits = async (userId) => (await query("SELECT credits FROM users WHERE id = $1", [userId])).rows[0].credits;

// The token in an email's link, after checking the link opens the right frontend page.
function linkToken(mail, page) {
  const url = new URL(/https?:\/\/\S+/.exec(mail.text)[0]);
  expect(`${url.origin}${url.pathname}`).toBe(`${config.appUrl}/${page}`);
  return url.searchParams.get("token");
}

// A link stored straight in the database, valid for `minutes` (negative: already expired).
async function addEmailToken(userId, purpose, minutes = 60) {
  const token = newToken();
  await query(
    `INSERT INTO email_tokens (user_id, purpose, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(mins => $4::int))`,
    [userId, purpose, hashToken(token), minutes],
  );
  return token;
}

beforeEach(async () => {
  await resetDb();
  outbox.length = 0;
});

describe("signup", () => {
  it("creates the account, logs in and sends the verification email", async () => {
    const res = await request(app)
      .post("/api/auth/signup")
      .set("User-Agent", "vitest-browser")
      .send({ email: "  Asha@Example.COM ", password: "correct-horse-1", name: "  Asha  " });
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.user).toMatchObject({
      email: "asha@example.com", name: "Asha", emailVerified: false, credits: 0, hasGeminiKey: false,
      geminiKeyLast4: null, isAdmin: false,
    });
    expect(typeof res.body.token).toBe("string");
    const { id } = res.body.user;
    const current = await me(res.body.token);
    expect(current.status).toBe(200);
    expect(current.body).toEqual({ success: true, user: res.body.user });

    // Only the token's hash is stored, with the session's lifetime, user agent and IP.
    const { rows: sessions } = await query(
      `SELECT token_hash, user_agent, ip, EXTRACT(EPOCH FROM expires_at - now())::int AS ttl
         FROM sessions WHERE user_id = $1`,
      [id],
    );
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ token_hash: hashToken(res.body.token), user_agent: "vitest-browser" });
    expect(sessions[0].ip).toMatch(/127\.0\.0\.1|::1/);
    expect(sessions[0].ttl).toBeGreaterThan(config.sessionDays * 86400 - 60);
    expect(sessions[0].ttl).toBeLessThanOrEqual(config.sessionDays * 86400);

    // A 24-hour verification link went to the new address.
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ to: "asha@example.com", subject: "Confirm your email for PlaythingAI" });
    const token = linkToken(outbox[0], "verify-email");
    expect(outbox[0].html).toContain(`${config.appUrl}/verify-email?token=${token}`);
    const { rows: links } = await query(
      "SELECT user_id, purpose, EXTRACT(EPOCH FROM expires_at - now())::int AS ttl FROM email_tokens WHERE token_hash = $1",
      [hashToken(token)],
    );
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ user_id: id, purpose: "verify" });
    expect(links[0].ttl).toBeGreaterThan(24 * 3600 - 60);
    expect(links[0].ttl).toBeLessThanOrEqual(24 * 3600);
  });

  it("refuses an email that is taken, whatever its case", async () => {
    expect((await post("/api/auth/signup", { email: "ravi@example.com", password: "correct-horse-1" })).status).toBe(201);
    const res = await post("/api/auth/signup", { email: " RAVI@Example.com", password: "another-pass-2" });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ success: false, code: "conflict" });
    expect((await query("SELECT count(*)::int AS n FROM users")).rows[0].n).toBe(1);
    expect(outbox).toHaveLength(1);
  });

  it("refuses weak passwords and bad emails", async () => {
    for (const body of [
      { email: "a@example.com", password: "short12" },
      { email: "a@example.com", password: "x".repeat(129) },
      { email: "a@example.com" },
      { email: "not-an-email", password: "correct-horse-1" },
      { password: "correct-horse-1" },
      { email: "a@example.com", password: "correct-horse-1", name: "x".repeat(101) },
    ]) {
      const res = await post("/api/auth/signup", body);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ success: false, code: "validation_error" });
    }
    expect((await post("/api/auth/signup", { email: "a@example.com", password: "x".repeat(128) })).status).toBe(201);
    expect((await query("SELECT count(*)::int AS n FROM users")).rows[0].n).toBe(1);
  });
});

describe("login", () => {
  it("logs in with the right password, whatever the email's case", async () => {
    const { user, password } = await createUser({ email: "meera@example.com" });
    const res = await post("/api/auth/login", { email: " Meera@EXAMPLE.com ", password });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: user.id, email: "meera@example.com", emailVerified: true });
    expect((await me(res.body.token)).body.user.id).toBe(user.id);
  });

  it("gives the same 401 for a wrong password and an unknown email", async () => {
    await createUser({ email: "meera@example.com" });
    const wrong = await post("/api/auth/login", { email: "meera@example.com", password: "not-the-password" });
    const unknown = await post("/api/auth/login", { email: "nobody@example.com", password: "not-the-password" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(WRONG_LOGIN);
    expect(unknown.body).toEqual(WRONG_LOGIN);
    expect((await query("SELECT count(*)::int AS n FROM sessions")).rows[0].n).toBe(1); // only createUser's
  });
});

describe("logout and me", () => {
  it("logout revokes only the session it's called with", async () => {
    const { user, token, password } = await createUser();
    const other = (await post("/api/auth/login", { email: user.email, password })).body.token;
    expect((await post("/api/auth/logout", undefined, { token })).status).toBe(204);
    expect((await me(token)).status).toBe(401);
    expect((await me(other)).status).toBe(200);
  });

  it("me needs a valid session", async () => {
    expect((await request(app).get("/api/auth/me")).status).toBe(401);
    expect((await me(newToken())).status).toBe(401);
    const { user, token } = await createUser();
    await query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1", [user.id]);
    expect((await me(token)).status).toBe(401);
  });
});

describe("verify-email", () => {
  it("grants exactly one free credit, once", async () => {
    const signup = await post("/api/auth/signup", { email: "kiran@example.com", password: "correct-horse-1" });
    const { id } = signup.body.user;
    const token = linkToken(outbox[0], "verify-email");

    const first = await verify(token);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ success: true, user: { id, emailVerified: true, credits: 1 } });

    const again = await verify(token);
    expect(again.status).toBe(400);
    expect(again.body).toEqual(INVALID_LINK);

    // A second valid link for the same account still works, but grants nothing more.
    const later = await verify(await addEmailToken(id, "verify"));
    expect(later.status).toBe(200);
    expect(later.body.user).toMatchObject({ emailVerified: true, credits: 1 });

    const { rows } = await query("SELECT delta, reason, ref, balance_after FROM credit_ledger WHERE user_id = $1", [id]);
    expect(rows).toEqual([{ delta: 1, reason: "free_credit", ref: `free:${id}`, balance_after: 1 }]);
    expect((await query("SELECT free_credit_granted FROM users WHERE id = $1", [id])).rows[0].free_credit_granted).toBe(true);
  });

  it("grants the free credit once per inbox: +tags, Gmail dots and a re-created account get nothing more", async () => {
    const signUpAndVerify = async (address) => {
      const res = await post("/api/auth/signup", { email: address, password: "correct-horse-1" });
      expect(res.status).toBe(201);
      const verified = await verify(linkToken(outbox.at(-1), "verify-email"));
      expect(verified.body.user.emailVerified).toBe(true);
      return verified.body.user;
    };
    const first = await signUpAndVerify("Asha.Rao+jobs@gmail.com");
    expect(first.credits).toBe(1);
    expect((await signUpAndVerify("asharao@googlemail.com")).credits).toBe(0);
    await query("DELETE FROM users WHERE id = $1", [first.id]);
    expect((await signUpAndVerify("asha.rao+jobs@gmail.com")).credits).toBe(0);
    // Dots matter outside Gmail, and other addresses are untouched.
    expect((await signUpAndVerify("asha.rao@example.com")).credits).toBe(1);
    expect((await signUpAndVerify("asharao@example.com")).credits).toBe(1);
    // Only hashes are kept.
    const { rows } = await query("SELECT email_hash FROM free_credit_claims ORDER BY email_hash");
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.email_hash))).toBe(true);
  });

  it("normalizes addresses for the free-credit key", () => {
    expect(freeCreditKey("A.B+x@Gmail.com")).toBe(freeCreditKey("ab@gmail.com"));
    expect(freeCreditKey("ab@googlemail.com")).toBe(freeCreditKey("ab@gmail.com"));
    expect(freeCreditKey("a.b+x@outlook.com")).toBe(freeCreditKey("a.b@outlook.com"));
    expect(freeCreditKey("a.b@outlook.com")).not.toBe(freeCreditKey("ab@outlook.com"));
  });

  it("grants one credit when two links are used at the same moment", async () => {
    const { user } = await createUser({ verified: false });
    const [a, b] = [await addEmailToken(user.id, "verify"), await addEmailToken(user.id, "verify")];
    const results = await Promise.all([verify(a), verify(b)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await credits(user.id)).toBe(1);
  });

  it("accepts the same link only once, even twice at the same moment", async () => {
    const { user } = await createUser({ verified: false });
    const token = await addEmailToken(user.id, "verify");
    const results = await Promise.all([verify(token), verify(token)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await credits(user.id)).toBe(1);
  });

  it("refuses expired, reset and unknown links", async () => {
    const { user } = await createUser({ verified: false });
    for (const token of [await addEmailToken(user.id, "verify", -1), await addEmailToken(user.id, "reset"), "nope", ""]) {
      const res = await verify(token);
      expect(res.status).toBe(400);
      expect(res.body).toEqual(INVALID_LINK);
    }
    expect((await post("/api/auth/verify-email", {})).status).toBe(400);
    const { rows } = await query("SELECT email_verified_at, credits FROM users WHERE id = $1", [user.id]);
    expect(rows[0]).toEqual({ email_verified_at: null, credits: 0 });
  });

  it("verifies without a credit when FREE_CREDITS_ON_VERIFY is 0", async () => {
    const before = config.freeCreditsOnVerify;
    config.freeCreditsOnVerify = 0;
    try {
      const { user } = await createUser({ verified: false });
      const res = await verify(await addEmailToken(user.id, "verify"));
      expect(res.status).toBe(200);
      expect(res.body.user).toMatchObject({ emailVerified: true, credits: 0 });
      expect((await query("SELECT count(*)::int AS n FROM credit_ledger")).rows[0].n).toBe(0);
    } finally {
      config.freeCreditsOnVerify = before;
    }
  });
});

describe("resend-verification", () => {
  it("sends a new link and makes the old one useless", async () => {
    const signup = await post("/api/auth/signup", { email: "dev@example.com", password: "correct-horse-1" });
    const oldLink = linkToken(outbox[0], "verify-email");

    const res = await post("/api/auth/resend-verification", undefined, { token: signup.body.token });
    expect(res.status).toBe(204);
    expect(outbox).toHaveLength(2);
    expect(outbox[1].to).toBe("dev@example.com");
    const newLink = linkToken(outbox[1], "verify-email");
    expect(newLink).not.toBe(oldLink);

    expect((await verify(oldLink)).body).toEqual(INVALID_LINK);
    const ok = await verify(newLink);
    expect(ok.status).toBe(200);
    expect(ok.body.user).toMatchObject({ emailVerified: true, credits: 1 });
  });

  it("does nothing once the email is verified, and needs a login", async () => {
    const { token } = await createUser({ verified: true });
    expect((await post("/api/auth/resend-verification", undefined, { token })).status).toBe(204);
    expect(outbox).toHaveLength(0);
    expect((await post("/api/auth/resend-verification")).status).toBe(401);
  });
});

describe("forgot-password and reset-password", () => {
  it("answers 204 for an unknown email and sends nothing", async () => {
    const res = await post("/api/auth/forgot-password", { email: "nobody@example.com" });
    expect(res.status).toBe(204);
    expect(outbox).toHaveLength(0);
    expect((await query("SELECT count(*)::int AS n FROM email_tokens")).rows[0].n).toBe(0);
    // A malformed address is a validation error (it says nothing about any account).
    expect((await post("/api/auth/forgot-password", { email: "not-an-email" })).status).toBe(400);
  });

  it("sends a 1-hour reset link to an existing account", async () => {
    const { user } = await createUser({ email: "sam@example.com" });
    const res = await post("/api/auth/forgot-password", { email: "  SAM@example.com" });
    expect(res.status).toBe(204);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ to: "sam@example.com", subject: "Reset your PlaythingAI password" });
    const token = linkToken(outbox[0], "reset-password");
    const { rows } = await query(
      "SELECT user_id, purpose, EXTRACT(EPOCH FROM expires_at - now())::int AS ttl FROM email_tokens WHERE token_hash = $1",
      [hashToken(token)],
    );
    expect(rows[0]).toMatchObject({ user_id: user.id, purpose: "reset" });
    expect(rows[0].ttl).toBeGreaterThan(3600 - 60);
    expect(rows[0].ttl).toBeLessThanOrEqual(3600);
  });

  it("reset changes the password, logs out every session and grants the free credit once", async () => {
    const { user, token: firstSession, password } = await createUser({ verified: false });
    const secondSession = (await post("/api/auth/login", { email: user.email, password })).body.token;
    await post("/api/auth/forgot-password", { email: user.email });
    const link = linkToken(outbox[0], "reset-password");

    const res = await post("/api/auth/reset-password", { token: link, password: "brand-new-pass-2" });
    expect(res.status).toBe(204);
    expect((await me(firstSession)).status).toBe(401);
    expect((await me(secondSession)).status).toBe(401);
    expect((await post("/api/auth/login", { email: user.email, password })).body).toEqual(WRONG_LOGIN);
    const login = await post("/api/auth/login", { email: user.email, password: "brand-new-pass-2" });
    expect(login.status).toBe(200);
    expect(login.body.user).toMatchObject({ emailVerified: true, credits: 1 });

    // The link works once.
    expect((await post("/api/auth/reset-password", { token: link, password: "another-pass-3" })).body).toEqual(INVALID_LINK);

    // A later reset proves the address again, but grants nothing more.
    await post("/api/auth/forgot-password", { email: user.email });
    const again = await post("/api/auth/reset-password", {
      token: linkToken(outbox[1], "reset-password"), password: "another-pass-3",
    });
    expect(again.status).toBe(204);
    expect(await credits(user.id)).toBe(1);
  });

  it("a reset makes the account's other reset links useless", async () => {
    const { user } = await createUser();
    const older = await addEmailToken(user.id, "reset");
    const newer = await addEmailToken(user.id, "reset");
    expect((await post("/api/auth/reset-password", { token: newer, password: "brand-new-pass-2" })).status).toBe(204);
    const reuse = await post("/api/auth/reset-password", { token: older, password: "brand-new-pass-3" });
    expect(reuse.body).toEqual(INVALID_LINK);
  });

  it("refuses expired links, verify links and weak passwords", async () => {
    const { user, password } = await createUser();
    for (const token of [await addEmailToken(user.id, "reset", -1), await addEmailToken(user.id, "verify")]) {
      expect((await post("/api/auth/reset-password", { token, password: "brand-new-pass-2" })).body).toEqual(INVALID_LINK);
    }
    const good = await addEmailToken(user.id, "reset");
    const weak = await post("/api/auth/reset-password", { token: good, password: "short" });
    expect(weak.status).toBe(400);
    expect(weak.body.code).toBe("validation_error");
    // Nothing changed, and the good link still works.
    expect((await post("/api/auth/login", { email: user.email, password })).status).toBe(200);
    expect((await post("/api/auth/reset-password", { token: good, password: "brand-new-pass-2" })).status).toBe(204);
  });
});

it("never returns the password hash", async () => {
  const texts = [];
  const keep = (res) => {
    texts.push(res.text);
    return res;
  };
  const signup = keep(await post("/api/auth/signup", { email: "leak@example.com", password: "correct-horse-1" }));
  const auth = { Authorization: `Bearer ${signup.body.token}` };
  keep(await post("/api/auth/login", { email: "leak@example.com", password: "correct-horse-1" }));
  keep(await me(signup.body.token));
  keep(await verify(linkToken(outbox[0], "verify-email")));
  keep(await request(app).patch("/api/account").set(auth).send({ name: "Leak" }));
  keep(await request(app).get("/api/account/export").set(auth));
  expect(texts.every(Boolean)).toBe(true);
  const { rows } = await query("SELECT password_hash FROM users WHERE email = 'leak@example.com'");
  for (const text of texts) {
    expect(text).not.toContain("password_hash");
    expect(text).not.toContain(rows[0].password_hash);
    expect(text).not.toContain("scrypt");
  }
});

describe("rate limits", () => {
  beforeEach(() => setRateLimitsInTests(true));
  afterEach(() => setRateLimitsInTests(false));
  // Each request names its client IP through X-Forwarded-For (the app trusts one proxy).
  const status = async (path, body, opts) => (await post(path, body, opts)).status;
  const wrongLogin = (email, ip) => status("/api/auth/login", { email, password: "wrong-pass" }, { ip });

  it("login: 30 failed tries per 15 minutes per IP", async () => {
    const ip = "203.0.113.1";
    for (let i = 0; i < 30; i += 1) expect(await wrongLogin(`u${i}@example.com`, ip)).toBe(401);
    const blocked = await post("/api/auth/login", { email: "u30@example.com", password: "wrong-pass" }, { ip });
    expect(blocked.status).toBe(429);
    expect(blocked.body).toMatchObject({ success: false, code: "rate_limited" });
    // Another IP is not affected.
    expect(await wrongLogin("u30@example.com", "203.0.113.2")).toBe(401);
  });

  it("login: successful logins don't count, so people behind one IP aren't locked out", async () => {
    const { password } = await createUser({ email: "classmate@example.com" });
    for (let i = 0; i < 35; i += 1) {
      expect(await status("/api/auth/login", { email: "classmate@example.com", password }, { ip: "203.0.113.7" })).toBe(200);
    }
  });

  it("login: 10 tries per 15 minutes per email, from any IP, even with the right password", async () => {
    const { password } = await createUser({ email: "target@example.com" });
    for (let i = 0; i < 10; i += 1) expect(await wrongLogin("Target@example.com", `198.51.100.${i + 1}`)).toBe(401);
    expect(await status("/api/auth/login", { email: "target@example.com", password }, { ip: "198.51.100.99" })).toBe(429);
  });

  it("signup: 20 per hour per IP", async () => {
    const signup = (email) => status("/api/auth/signup", { email, password: "correct-horse-1" }, { ip: "203.0.113.9" });
    for (let i = 0; i < 20; i += 1) expect(await signup(`s${i}@example.com`)).toBe(201);
    expect(await signup("s20@example.com")).toBe(429);
  });

  it("forgot-password: 10 per hour per IP, whatever the addresses", async () => {
    const forgot = (email) => status("/api/auth/forgot-password", { email }, { ip: "192.0.2.77" });
    for (let i = 0; i < 10; i += 1) expect(await forgot(`f${i}@example.com`)).toBe(204);
    expect(await forgot("f10@example.com")).toBe(429);
  });

  it("forgot-password: 3 per hour per email", async () => {
    const forgot = (email, ip) => status("/api/auth/forgot-password", { email }, { ip });
    for (let i = 0; i < 3; i += 1) expect(await forgot("someone@example.com", `192.0.2.${i + 1}`)).toBe(204);
    expect(await forgot("SOMEONE@example.com", "192.0.2.50")).toBe(429);
  });

  it("resend-verification: 3 per hour per user", async () => {
    const { token } = await createUser({ verified: false });
    const resend = (ip) => status("/api/auth/resend-verification", undefined, { token, ip });
    for (let i = 0; i < 3; i += 1) expect(await resend(`192.0.2.${100 + i}`)).toBe(204);
    expect(await resend("192.0.2.150")).toBe(429);
    expect(outbox).toHaveLength(3);
  });
});

describe("sendEmail", () => {
  afterEach(() => {
    config.email.resendApiKey = undefined;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("posts to Resend with the key, and throws when Resend refuses", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('{"id":"email_1"}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{"message":"The domain is not verified"}', { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    config.email.resendApiKey = "re_test_key";
    const mail = { to: "a@example.com", subject: "Hello", text: "Hi there", html: "<p>Hi there</p>" };

    await sendEmail(mail);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer re_test_key");
    expect(JSON.parse(init.body)).toEqual({ from: config.email.from, ...mail });

    await expect(sendEmail(mail)).rejects.toThrow(/403/);
    expect(outbox).toHaveLength(0);
  });

  it("a refused email is logged and the signup still succeeds", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("upstream error", { status: 500 })));
    config.email.resendApiKey = "re_test_key";
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post("/api/auth/signup", { email: "unlucky@example.com", password: "correct-horse-1" });
    expect(res.status).toBe(201);
    await vi.waitFor(() => expect(errors).toHaveBeenCalledWith(expect.stringContaining("not sent")));
  });

  it("without a key: production logs no link, development logs the email", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mail = verifyEmail({ email: "a@example.com" }, "tok_123");
    const { isTest, isProd } = config;
    try {
      Object.assign(config, { isTest: false, isProd: true });
      await sendEmail(mail);
      expect(warn).toHaveBeenCalledWith("email not sent: RESEND_API_KEY missing");
      expect(JSON.stringify(warn.mock.calls)).not.toContain("tok_123");
      expect(log).not.toHaveBeenCalled();

      Object.assign(config, { isTest: false, isProd: false });
      await sendEmail(mail);
      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0][0]).toContain("a@example.com");
      expect(log.mock.calls[0][0]).toContain("Confirm your email for PlaythingAI");
      expect(log.mock.calls[0][0]).toContain(`${config.appUrl}/verify-email?token=tok_123`);
    } finally {
      Object.assign(config, { isTest, isProd });
    }
    expect(outbox).toHaveLength(0);
  });
});
