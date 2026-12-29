// Creates a user and a logged-in session straight in the database, for tests of endpoints that need auth.
import { query } from "../db/index.js";
import { hashPassword } from "../lib/passwords.js";
import { newToken, hashToken } from "../lib/tokens.js";

let counter = 0;

export async function createUser({
  email,
  password = "correct-horse-1",
  name = "Test User",
  verified = true,
  credits = 0,
} = {}) {
  counter += 1;
  const address = email || `user${counter}-${Date.now()}@example.com`;
  const { rows } = await query(
    `INSERT INTO users (email, name, password_hash, email_verified_at, credits)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [address, name, await hashPassword(password), verified ? new Date() : null, credits],
  );
  const token = newToken();
  await query(
    "INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '30 days')",
    [rows[0].id, hashToken(token)],
  );
  return { user: rows[0], token, auth: { Authorization: `Bearer ${token}` }, password };
}
