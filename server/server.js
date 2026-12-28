import { config } from "./config.js";
import app from "./app.js";
import { migrate } from "./db/migrate.js";
import { closeDb } from "./db/index.js";
import { scheduleCleanup } from "./lib/maintenance.js";

// Bring the database schema up to date before taking traffic.
await migrate();
scheduleCleanup();

const server = app.listen(config.port, () => {
  console.log(`PlaythingAI server on port ${config.port} (${config.env})`);
});

// Railway sends SIGTERM on deploys: finish in-flight requests, then close the pool.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close(() => closeDb().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
