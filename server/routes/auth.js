// Accounts: signup, login, logout, the current user, email verification and password reset (docs/product/API.md).
import { createHash } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { config } from "../config.js";
import { query, tx } from "../db/index.js";
import { badRequest, conflict, unauthorized, validate } from "../lib/errors.js";
import { newToken, hashToken } from "../lib/tokens.js";
import { DUMMY_HASH, hashPassword, verifyPassword } from "../lib/passwords.js";
import { loadPublicUser } from "../lib/users.js";
import { changeCredits } from "../lib/credits.js";
import { limiter } from "../lib/rateLimits.js";
import { resetEmail, sendEmail, verifyEmail } from "../lib/email.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

const HOUR = 60 * 60_000;
const INVALID_LINK = "This link is invalid or has expired.";
const WRONG_LOGIN = "Email or password is wrong.";

const email = z
  .string({ error: "Enter your email address." })
  .trim()
  .toLowerCase()
  .max(254, "Use at most 254 characters.")
  .email("Enter a valid email address.");
// The rule for every new password (signup, reset, change password).
export const newPassword = z
  .string({ error: "Enter a password." })
  .min(8, "Use 8 to 128 characters.")
  .max(128, "Use 8 to 128 characters.");
const linkToken = z.string({ error: INVALID_LINK });

const signupSchema = z.object({
  email,
  password: newPassword,
  name: z.string().trim().max(100, "Use at most 100 characters.").nullish(),
});
const loginSchema = z.object({
  email,
  password: z
    .string({ error: "Enter your password." })
    .min(1, "Enter your password.")
    .max(128, "Use at most 128 characters."),
});

// Starts a session: the client gets the token, the database keeps only its hash.
async function createSession(db, userId, req) {
  const token = newToken();
  await db.query(
    `INSERT INTO sessions (user_id, token_hash, expires_at, user_agent, ip)
     VALUES ($1, $2, now() + make_interval(days => $3::int), $4, $5)`,
    [userId, hashToken(token), config.sessionDays, req.get("user-agent")?.slice(0, 500) || null, req.ip || null],
  );
  return token;
}

// A one-time link for an email: the inbox gets the token, the database keeps only its hash.
async function createEmailToken(db, userId, purpose, hours) {
  const token = newToken();
  await db.query(
    `INSERT INTO email_tokens (user_id, purpose, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(hours => $4::int))`,
    [userId, purpose, hashToken(token), hours],
  );
  return token;
}

// Uses up a valid link and returns its user id, or 400. `used_at IS NULL` in the UPDATE keeps a link single-use even
// when it's opened twice at the same moment.
async function useEmailToken(client, token, purpose) {
  const { rows } = await client.query(
    `UPDATE email_tokens SET used_at = now()
      WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
      RETURNING user_id`,
    [hashToken(token), purpose],
  );
  if (!rows[0]) throw badRequest(INVALID_LINK);
  return rows[0].user_id;
}

// The key that allows one free credit per inbox (free_credit_claims): "A.Rao+promo@Gmail.com" and
// "arao@googlemail.com" are the same inbox, so they get the same key. Only its hash is stored.
export function freeCreditKey(address) {
  const at = address.lastIndexOf("@");
  let local = address.slice(0, at).trim().toLowerCase().split("+")[0];
  let domain = address.slice(at + 1).trim().toLowerCase();
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") local = local.replaceAll(".", "");
  return createHash("sha256").update(`${local}@${domain}`).digest("hex");
}

// The email address works: mark it verified and grant the free credit, once per account and once per inbox (so
// deleting the account and signing up again, or a +tag, gets nothing). The UPDATE locks the user's row, so two links
// used at the same moment can't both grant it (and the ledger's unique ref is a second guard).
async function confirmEmail(client, userId) {
  const { rows } = await client.query(
    `UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()), updated_at = now()
      WHERE id = $1 RETURNING free_credit_granted, email`,
    [userId],
  );
  if (config.freeCreditsOnVerify > 0 && !rows[0].free_credit_granted) {
    const claim = await client.query(
      "INSERT INTO free_credit_claims (email_hash) VALUES ($1) ON CONFLICT DO NOTHING",
      [freeCreditKey(rows[0].email)],
    );
    if (claim.rowCount) await changeCredits(client, userId, config.freeCreditsOnVerify, "free_credit", `free:${userId}`);
    await client.query("UPDATE users SET free_credit_granted = true WHERE id = $1", [userId]);
  }
}

// Email goes out in the background: a slow or failing provider never slows or fails the request, and
// forgot-password answers just as fast whether or not the account exists.
function send(message) {
  sendEmail(message).catch((err) => console.error(`[email] "${message.subject}" not sent: ${err.message}`));
}

router.post("/signup", limiter({ name: "signup", windowMs: HOUR, limit: 20 }), async (req, res) => {
  const body = validate(signupSchema, req.body ?? {});
  const passwordHash = await hashPassword(body.password);
  let created;
  try {
    created = await tx(async (client) => {
      const { rows } = await client.query(
        "INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id, email",
        [body.email, body.name || null, passwordHash],
      );
      const verifyToken = await createEmailToken(client, rows[0].id, "verify", 24);
      const token = await createSession(client, rows[0].id, req);
      return { user: rows[0], verifyToken, token };
    });
  } catch (err) {
    if (err.code === "23505" && err.constraint === "users_email_key") {
      throw conflict("An account with this email already exists. Try logging in.");
    }
    throw err;
  }
  send(verifyEmail(created.user, created.verifyToken));
  res.status(201).json({ success: true, user: await loadPublicUser(created.user.id), token: created.token });
});

router.post(
  "/login",
  // Only failed logins count, so classmates behind one IP aren't locked out by each other.
  limiter({ name: "login-ip", windowMs: 15 * 60_000, limit: 30, skipSuccessful: true }),
  limiter({ name: "login-email", windowMs: 15 * 60_000, limit: 10, by: "body-email", skipSuccessful: true }),
  async (req, res) => {
    const body = validate(loginSchema, req.body ?? {});
    const { rows } = await query("SELECT id, password_hash FROM users WHERE lower(email) = $1", [body.email]);
    // Always run one hash check, so an unknown email takes as long as a wrong password.
    const ok = await verifyPassword(body.password, rows[0]?.password_hash ?? DUMMY_HASH);
    if (!rows[0] || !ok) throw unauthorized(WRONG_LOGIN);
    const token = await createSession({ query }, rows[0].id, req);
    res.json({ success: true, user: await loadPublicUser(rows[0].id), token });
  },
);

router.post("/logout", requireAuth, async (req, res) => {
  await query("DELETE FROM sessions WHERE id = $1", [req.sessionId]);
  res.status(204).end();
});

router.get("/me", requireAuth, async (req, res) => {
  res.json({ success: true, user: await loadPublicUser(req.user.id) });
});

router.post("/verify-email", async (req, res) => {
  const body = validate(z.object({ token: linkToken }), req.body ?? {});
  const userId = await tx(async (client) => {
    const id = await useEmailToken(client, body.token, "verify");
    await confirmEmail(client, id);
    return id;
  });
  res.json({ success: true, user: await loadPublicUser(userId) });
});

router.post(
  "/resend-verification",
  requireAuth,
  limiter({ name: "resend-verification", windowMs: HOUR, limit: 3, by: "user" }),
  async (req, res) => {
    if (req.user.email_verified_at) return res.status(204).end();
    const token = await tx(async (client) => {
      // Only the newest link works.
      await client.query(
        "UPDATE email_tokens SET used_at = now() WHERE user_id = $1 AND purpose = 'verify' AND used_at IS NULL",
        [req.user.id],
      );
      return createEmailToken(client, req.user.id, "verify", 24);
    });
    send(verifyEmail(req.user, token));
    res.status(204).end();
  },
);

router.post(
  "/forgot-password",
  limiter({ name: "forgot-password-ip", windowMs: HOUR, limit: 10 }),
  limiter({ name: "forgot-password", windowMs: HOUR, limit: 3, by: "body-email" }),
  async (req, res) => {
    const body = validate(z.object({ email }), req.body ?? {});
    const { rows } = await query("SELECT id, email FROM users WHERE lower(email) = $1", [body.email]);
    if (rows[0]) {
      const token = await createEmailToken({ query }, rows[0].id, "reset", 1);
      send(resetEmail(rows[0], token));
    }
    res.status(204).end();
  },
);

router.post("/reset-password", async (req, res) => {
  const body = validate(z.object({ token: linkToken, password: newPassword }), req.body ?? {});
  await tx(async (client) => {
    const userId = await useEmailToken(client, body.token, "reset");
    // Hashed only once the link is known to be good, so bad links cost no hashing.
    const passwordHash = await hashPassword(body.password);
    await client.query("UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1", [userId, passwordHash]);
    // Older reset links die with this one, and every session is logged out.
    await client.query(
      "UPDATE email_tokens SET used_at = now() WHERE user_id = $1 AND purpose = 'reset' AND used_at IS NULL",
      [userId],
    );
    await client.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
    // The link reached the inbox, so the address works: the same as verify-email.
    await confirmEmail(client, userId);
  });
  res.status(204).end();
});

export default router;
