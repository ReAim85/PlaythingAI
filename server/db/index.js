// The one Postgres pool. query() for single statements, tx() for anything that must succeed or fail together
// (credits, payments). Always pass values as parameters ($1, $2...): never build SQL from user input.
import pg from "pg";
import { config } from "../config.js";

// Return BIGINT/NUMERIC as numbers: our counts and scores are small.
pg.types.setTypeParser(20, (v) => Number.parseInt(v, 10));
pg.types.setTypeParser(1700, (v) => Number.parseFloat(v));

let pool = null;

export function getPool() {
  if (!pool) {
    if (!config.db.url) throw new Error("DATABASE_URL is not set");
    pool = new pg.Pool({
      connectionString: config.db.url,
      max: config.db.poolMax,
      ssl: config.db.ssl ? { rejectUnauthorized: false } : undefined,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
    pool.on("error", (err) => console.error("[db] idle client error:", err.message));
  }
  return pool;
}

export async function query(text, params = []) {
  return getPool().query(text, params);
}

// Runs fn(client) in one transaction. fn uses client.query(...). Rolls back on any error.
export async function tx(fn) {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function closeDb() {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}
