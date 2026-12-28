// requireAuth: a valid `Authorization: Bearer <token>` or 401. Sets req.user (the users row) and req.sessionId.
// requireVerified: after requireAuth, 403 email_not_verified until the email is verified.
import { query } from "../db/index.js";
import { hashToken } from "../lib/tokens.js";
import { forbidden, unauthorized } from "../lib/errors.js";

export async function requireAuth(req, _res, next) {
  try {
    const header = req.get("authorization") || "";
    const match = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(header);
    if (!match) throw unauthorized();
    const { rows } = await query(
      `SELECT s.id AS session_id, s.last_seen_at, u.*
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [hashToken(match[1])],
    );
    if (!rows[0]) throw unauthorized();
    const { session_id: sessionId, last_seen_at: lastSeen, ...user } = rows[0];
    req.user = user;
    req.sessionId = sessionId;
    // Touch the session at most once an hour (no write on every request).
    if (Date.now() - new Date(lastSeen).getTime() > 60 * 60 * 1000) {
      query("UPDATE sessions SET last_seen_at = now() WHERE id = $1", [sessionId]).catch(() => {});
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function requireVerified(req, _res, next) {
  if (!req.user?.email_verified_at) {
    return next(forbidden("Please verify your email address first.", "email_not_verified"));
  }
  next();
}
