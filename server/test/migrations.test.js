import { describe, it, expect } from "vitest";
import { query } from "../db/index.js";
import { migrate } from "../db/migrate.js";

describe("database migrations", () => {
  it("created every table", async () => {
    const { rows } = await query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename");
    expect(rows.map((r) => r.tablename)).toEqual([
      "credit_ledger", "email_tokens", "free_credit_claims", "interviews", "payments", "resume_analyses", "schema_migrations",
      "sessions", "user_api_keys", "users",
    ]);
  });

  it("running them again changes nothing", async () => {
    await migrate({ log: () => {} });
    const { rows } = await query("SELECT version FROM schema_migrations");
    expect(rows.map((r) => r.version).sort()).toEqual(["001_init", "002_free_credit_claims", "003_interview_limits"]);
  });

  it("refuses to start when an applied migration was edited", async () => {
    await query("UPDATE schema_migrations SET checksum = 'tampered' WHERE version = '001_init'");
    try {
      await expect(migrate({ log: () => {} })).rejects.toThrow(/was changed after it was applied/);
    } finally {
      const { createHash } = await import("node:crypto");
      const { readFile } = await import("node:fs/promises");
      const sql = await readFile(new URL("../db/migrations/001_init.sql", import.meta.url), "utf8");
      await query("UPDATE schema_migrations SET checksum = $1 WHERE version = '001_init'", [
        createHash("sha256").update(sql).digest("hex"),
      ]);
    }
  });

  it("keeps an email unique whatever its case", async () => {
    await query("INSERT INTO users (email, password_hash) VALUES ('A@x.com', 'h')");
    await expect(query("INSERT INTO users (email, password_hash) VALUES ('a@X.com', 'h')")).rejects.toThrow(/unique/);
    await query("DELETE FROM users");
  });
});
