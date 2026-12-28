import { describe, it, expect, beforeEach } from "vitest";
import { query, tx } from "../db/index.js";
import { changeCredits } from "../lib/credits.js";
import { resetDb } from "./db-helpers.js";
import { createUser } from "./auth-helpers.js";

const balance = async (id) => (await query("SELECT credits FROM users WHERE id = $1", [id])).rows[0].credits;

describe("changeCredits", () => {
  beforeEach(resetDb);

  it("adds and spends, writing the ledger with the balance after each change", async () => {
    const { user } = await createUser();
    expect(await tx((c) => changeCredits(c, user.id, 5, "purchase", "order_1"))).toEqual({
      applied: true, balance: 5, insufficient: false,
    });
    expect(await tx((c) => changeCredits(c, user.id, -1, "interview", "iv_1"))).toMatchObject({ applied: true, balance: 4 });
    const { rows } = await query("SELECT delta, reason, balance_after FROM credit_ledger ORDER BY id");
    expect(rows).toEqual([
      { delta: 5, reason: "purchase", balance_after: 5 },
      { delta: -1, reason: "interview", balance_after: 4 },
    ]);
    expect(await balance(user.id)).toBe(4);
  });

  it("applies the same payment only once", async () => {
    const { user } = await createUser();
    await tx((c) => changeCredits(c, user.id, 5, "purchase", "order_1"));
    expect(await tx((c) => changeCredits(c, user.id, 5, "purchase", "order_1"))).toMatchObject({ applied: false, balance: 5 });
    expect(await balance(user.id)).toBe(5);
  });

  it("applies one of two concurrent identical payments", async () => {
    const { user } = await createUser();
    const results = await Promise.all([
      tx((c) => changeCredits(c, user.id, 5, "purchase", "order_x")),
      tx((c) => changeCredits(c, user.id, 5, "purchase", "order_x")),
    ]);
    expect(results.filter((r) => r.applied)).toHaveLength(1);
    expect(await balance(user.id)).toBe(5);
  });

  it("never goes below zero", async () => {
    const { user } = await createUser({ credits: 0 });
    expect(await tx((c) => changeCredits(c, user.id, -1, "interview", "iv_1"))).toMatchObject({
      applied: false, insufficient: true, balance: 0,
    });
    expect((await query("SELECT count(*)::int AS n FROM credit_ledger")).rows[0].n).toBe(0);
  });
});
