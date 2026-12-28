// The only way credits change. Call it inside db.tx(): it locks the user's row, so concurrent changes for one user
// run one after another, and it writes users.credits and the credit_ledger row together.
//
// Idempotent on (reason, ref): the same payment, refund or free grant is applied at most once, even if the request
// that triggers it (browser verify + Razorpay webhook, or a retried refund) arrives twice.
//
// Returns { applied, balance, insufficient }:
//   applied: true      -> the change was made; balance is the new balance
//   applied: false     -> already applied before (same reason + ref); balance is the current balance
//   insufficient: true -> a spend that would go below zero; nothing changed
export async function changeCredits(client, userId, delta, reason, ref = null) {
  if (!Number.isInteger(delta) || delta === 0) throw new Error("changeCredits: delta must be a non-zero integer");

  const { rows: userRows } = await client.query("SELECT credits FROM users WHERE id = $1 FOR UPDATE", [userId]);
  if (!userRows[0]) throw new Error("changeCredits: user not found");
  const current = userRows[0].credits;
  const next = current + delta;
  if (next < 0) return { applied: false, balance: current, insufficient: true };

  const { rows: ledgerRows } = await client.query(
    `INSERT INTO credit_ledger (user_id, delta, reason, ref, balance_after)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (reason, ref) WHERE ref IS NOT NULL DO NOTHING
     RETURNING id`,
    [userId, delta, reason, ref, next],
  );
  if (!ledgerRows[0]) return { applied: false, balance: current, insufficient: false };

  await client.query("UPDATE users SET credits = $2, updated_at = now() WHERE id = $1", [userId, next]);
  return { applied: true, balance: next, insufficient: false };
}
