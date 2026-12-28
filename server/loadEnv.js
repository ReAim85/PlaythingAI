import { config } from "dotenv";
import { fileURLToPath } from "url";
import path from "path";

// The dev server is often started from no-name/, which would load the frontend's .env; this always loads the server's
// own .env by absolute path. Tests never load it: they run with fake keys only (test/setup-env.js).
const __dirname = path.dirname(fileURLToPath(import.meta.url));
if (process.env.NODE_ENV !== "test") config({ path: path.join(__dirname, ".env"), quiet: true });
