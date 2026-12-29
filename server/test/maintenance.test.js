import { describe, it, expect, beforeEach } from "vitest";
import { query } from "../db/index.js";
import { runCleanup } from "../lib/maintenance.js";
import { resetDb } from "./db-helpers.js";
import { createUser } from "./auth-helpers.js";

describe("runCleanup", () => {
  beforeEach(resetDb);

  it("removes expired sessions and old email links, keeps live ones", async () => {
    const { user } = await createUser();
    await query("INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, 'old', now() - interval '1 day')", [user.id]);
    await query(
      `INSERT INTO email_tokens (user_id, purpose, token_hash, expires_at, used_at) VALUES
         ($1, 'verify', 'a', now() - interval '8 days', NULL),
         ($1, 'reset', 'b', now() + interval '1 hour', now() - interval '8 days'),
         ($1, 'verify', 'c', now() + interval '1 day', NULL)`,
      [user.id],
    );
    expect(await runCleanup()).toEqual({ sessions: 1, emailTokens: 2, interviews: 0 });
    expect((await query("SELECT count(*)::int AS n FROM sessions")).rows[0].n).toBe(1);
    expect((await query("SELECT token_hash FROM email_tokens")).rows).toEqual([{ token_hash: "c" }]);
  });

  it("marks long-stale started interviews as abandoned", async () => {
    const { user } = await createUser();
    await query(
      `INSERT INTO interviews (user_id, mode, status, started_at) VALUES
         ($1, 'byok', 'started', now() - interval '3 hours'),
         ($1, 'byok', 'started', now() - interval '2 minutes')`,
      [user.id],
    );
    expect((await runCleanup()).interviews).toBe(1);
    const { rows } = await query("SELECT status FROM interviews ORDER BY started_at");
    expect(rows.map((r) => r.status)).toEqual(["abandoned", "started"]);
  });
});
