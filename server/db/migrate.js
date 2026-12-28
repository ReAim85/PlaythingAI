// Applies db/migrations/*.sql in file-name order, each in one transaction, and records it in schema_migrations with a
// SHA-256 checksum. If a migration that was already applied has been edited, it stops with an error instead of
// silently drifting: add a new numbered file instead. Run: `npm run migrate` (also runs on server start).
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getPool } from "./index.js";

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations");
const NAME = /^\d{3}_[a-z0-9_]+\.sql$/;

export async function migrate({ log = console.log } = {}) {
  const pool = getPool();
  const client = await pool.connect();
  try {
    // One migrator at a time, even with several server instances starting together.
    await client.query("SELECT pg_advisory_lock(727274)");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version    TEXT PRIMARY KEY,
      checksum   TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    const applied = new Map(
      (await client.query("SELECT version, checksum FROM schema_migrations")).rows.map((r) => [r.version, r.checksum]),
    );
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files) {
      if (!NAME.test(file)) throw new Error(`Migration file name must look like 001_name.sql: ${file}`);
      const sql = await readFile(path.join(MIGRATIONS_DIR, file), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const version = file.replace(/\.sql$/, "");
      if (applied.has(version)) {
        if (applied.get(version) !== checksum) {
          throw new Error(`Migration ${file} was changed after it was applied. Revert it and add a new migration.`);
        }
        continue;
      }
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)", [version, checksum]);
        await client.query("COMMIT");
        log(`[migrate] applied ${file}`);
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(727274)").catch(() => {});
    client.release();
  }
}

// `node db/migrate.js`
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const { closeDb } = await import("./index.js");
  migrate()
    .then(() => console.log("[migrate] up to date"))
    .catch((err) => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(closeDb);
}
