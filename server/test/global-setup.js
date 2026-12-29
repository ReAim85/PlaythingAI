// Starts a throwaway Postgres (the system's initdb/pg_ctl) for one test run, applies the migrations, and removes it
// afterwards. Tests never touch a real database. Needs PostgreSQL's server binaries on PATH.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

export default async function setup({ provide }) {
  const dir = mkdtempSync(path.join(tmpdir(), "playthingai-pg-"));
  const data = path.join(dir, "data");
  const port = await freePort();
  const quiet = { stdio: "ignore" };
  execFileSync("initdb", ["-D", data, "-U", "postgres", "--auth=trust", "-E", "UTF8", "--no-sync"], quiet);
  execFileSync("pg_ctl", ["-D", data, "-l", path.join(dir, "pg.log"), "-w", "-o",
    `-p ${port} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c shared_buffers=16MB -c max_connections=40`,
    "start"], quiet);
  execFileSync("psql", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "-qc", "CREATE DATABASE playthingai_test"], quiet);

  const url = `postgresql://postgres@127.0.0.1:${port}/playthingai_test`;
  process.env.DATABASE_URL = url;
  process.env.NODE_ENV = "test";
  const { migrate } = await import("../db/migrate.js");
  const { closeDb } = await import("../db/index.js");
  await migrate({ log: () => {} });
  await closeDb();
  provide("databaseUrl", url);

  return () => {
    try {
      execFileSync("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], quiet);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}
