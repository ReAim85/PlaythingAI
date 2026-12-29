// Shared helpers for tests that use the database.
import { query } from "../db/index.js";

// Empties every table (except schema_migrations) between tests.
export async function resetDb() {
  const { rows } = await query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'",
  );
  if (rows.length) {
    await query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
  }
}
