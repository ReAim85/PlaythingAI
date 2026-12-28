// The user object every endpoint returns (docs/product/API.md): never includes the password hash or the key itself.
import { query } from "../db/index.js";

export function publicUser(row, key = null) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    emailVerified: Boolean(row.email_verified_at),
    credits: row.credits,
    hasGeminiKey: Boolean(key),
    geminiKeyLast4: key ? key.last4 : null,
    isAdmin: row.is_admin,
    createdAt: row.created_at,
  };
}

// Loads the user and their saved key info. `db` can be a transaction client (anything with .query).
export async function loadPublicUser(userId, db = { query }) {
  const { rows } = await db.query(
    `SELECT u.*, k.last4 AS key_last4
       FROM users u
       LEFT JOIN user_api_keys k ON k.user_id = u.id AND k.provider = 'gemini'
      WHERE u.id = $1`,
    [userId],
  );
  if (!rows[0]) return null;
  return publicUser(rows[0], rows[0].key_last4 ? { last4: rows[0].key_last4 } : null);
}
