// The logged-in user's own account: profile, password, data export and deletion (docs/product/API.md).
// The saved Gemini key has its own routes (routes/geminiKey.js).
import { Router } from "express";
import { z } from "zod";
import { query, tx } from "../db/index.js";
import { badRequest, validate } from "../lib/errors.js";
import { hashPassword, verifyPassword } from "../lib/passwords.js";
import { loadPublicUser } from "../lib/users.js";
import { requireAuth } from "../middleware/auth.js";
import { limiter } from "../lib/rateLimits.js";
import { newPassword } from "./auth.js";

const router = Router();
router.use(requireAuth);

const profileSchema = z.object({
  name: z
    .string({ error: "Enter your name." })
    .trim()
    .min(1, "Enter your name.")
    .max(100, "Use at most 100 characters."),
});
// A password typed to confirm who you are. When it's wrong the answer is a 400, not a 401: the frontend logs out on
// any 401.
const typedPassword = (missing) => z.string({ error: missing }).max(128, "Use at most 128 characters.");
const changePasswordSchema = z.object({ currentPassword: typedPassword("Enter your current password."), newPassword });
const deleteSchema = z.object({ password: typedPassword("Enter your password to confirm.") });

router.patch("/", async (req, res) => {
  const body = validate(profileSchema, req.body ?? {});
  await query("UPDATE users SET name = $2, updated_at = now() WHERE id = $1", [req.user.id, body.name]);
  res.json({ success: true, user: await loadPublicUser(req.user.id) });
});

// These two check a typed password: limit wrong guesses per account.
const passwordCheckLimit = limiter({ name: "account-password", windowMs: 15 * 60_000, limit: 10, by: "user", skipSuccessful: true });

router.post("/change-password", passwordCheckLimit, async (req, res) => {
  const body = validate(changePasswordSchema, req.body ?? {});
  if (!(await verifyPassword(body.currentPassword, req.user.password_hash))) {
    throw badRequest("Your current password is wrong.");
  }
  const passwordHash = await hashPassword(body.newPassword);
  await tx(async (client) => {
    await client.query("UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1", [
      req.user.id,
      passwordHash,
    ]);
    // Every other device is logged out; this one stays in.
    await client.query("DELETE FROM sessions WHERE user_id = $1 AND id <> $2", [req.user.id, req.sessionId]);
  });
  res.status(204).end();
});

// Everything stored about the user (India's DPDP Act). Never the password hash or the saved key: the user object only
// carries the key's last 4 characters.
router.get("/export", async (req, res) => {
  const rows = (sql) => query(sql, [req.user.id]).then((r) => r.rows);
  const [user, analyses, interviews, payments, ledger] = await Promise.all([
    loadPublicUser(req.user.id),
    rows("SELECT * FROM resume_analyses WHERE user_id = $1 ORDER BY created_at"),
    rows("SELECT * FROM interviews WHERE user_id = $1 ORDER BY started_at"),
    rows("SELECT * FROM payments WHERE user_id = $1 ORDER BY created_at"),
    rows("SELECT * FROM credit_ledger WHERE user_id = $1 ORDER BY id"),
  ]);
  res.json({
    success: true,
    exportedAt: new Date().toISOString(),
    user,
    resume_analyses: analyses,
    interviews,
    payments,
    credit_ledger: ledger,
  });
});

router.delete("/", passwordCheckLimit, async (req, res) => {
  const body = validate(deleteSchema, req.body ?? {});
  if (!(await verifyPassword(body.password, req.user.password_hash))) {
    throw badRequest("That password is wrong.");
  }
  // Cascades to sessions, email links, the saved key, analyses, interviews and the ledger. Payments stay for
  // accounting, with user_id set to NULL.
  await query("DELETE FROM users WHERE id = $1", [req.user.id]);
  res.status(204).end();
});

export default router;
