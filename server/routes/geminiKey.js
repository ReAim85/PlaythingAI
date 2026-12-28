// Bring your own Gemini key (docs/product/API.md, "Account"), mounted at /api/account/gemini-key. The key is checked
// against Gemini, stored encrypted (lib/crypto.js) and never sent back or logged: responses only say whether a key is
// saved and its last 4 characters.
import { Router } from "express";
import { query } from "../db/index.js";
import { encryptSecret } from "../lib/crypto.js";
import { badRequest, unavailable } from "../lib/errors.js";
import { validateGeminiKey } from "../lib/gemini.js";
import { loadPublicUser } from "../lib/users.js";
import { requireAuth } from "../middleware/auth.js";
import { limiter } from "../lib/rateLimits.js";

const router = Router();
router.use(requireAuth);

// Google API keys: "AIza" and 35 more characters, 39 in all.
const KEY_FORMAT = /^AIza[A-Za-z0-9_-]{35}$/;

// Each save asks Gemini whether the key works: limit it so nobody can use us to test keys in bulk.
router.put("/", limiter({ name: "gemini-key-save", windowMs: 60 * 60_000, limit: 10, by: "user" }), async (req, res) => {
  const apiKey = typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";
  if (!KEY_FORMAT.test(apiKey)) {
    throw badRequest('That doesn\'t look like a Gemini API key (it starts with "AIza" and is 39 characters long).', "invalid_gemini_key");
  }

  let accepted;
  try {
    accepted = await validateGeminiKey(apiKey);
  } catch (err) {
    console.warn("[gemini-key] couldn't reach Gemini to check a key:", String(err?.message ?? err).split(apiKey).join("[key]"));
    throw unavailable("We couldn't reach Gemini to check your key. Please try again in a minute.", "server_error");
  }
  if (!accepted) throw badRequest("Gemini didn't accept this key.", "invalid_gemini_key");

  const { ciphertext, iv, authTag } = encryptSecret(apiKey);
  await query(
    `INSERT INTO user_api_keys (user_id, provider, ciphertext, iv, auth_tag, last4)
     VALUES ($1, 'gemini', $2, $3, $4, $5)
     ON CONFLICT (user_id, provider) DO UPDATE
       SET ciphertext = EXCLUDED.ciphertext, iv = EXCLUDED.iv, auth_tag = EXCLUDED.auth_tag, last4 = EXCLUDED.last4,
           updated_at = now(), last_used_at = NULL`,
    [req.user.id, ciphertext, iv, authTag, apiKey.slice(-4)],
  );
  res.json({ success: true, user: await loadPublicUser(req.user.id) });
});

router.delete("/", async (req, res) => {
  await query("DELETE FROM user_api_keys WHERE user_id = $1 AND provider = 'gemini'", [req.user.id]);
  res.json({ success: true, user: await loadPublicUser(req.user.id) });
});

export default router;
