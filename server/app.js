// The Express app: security middleware, routes, and one error handler (see docs/product/API.md).
// server.js runs the migrations and starts it; tests import it directly.
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { config } from "./config.js";
import { AppError } from "./lib/errors.js";

import authRoutes from "./routes/auth.js";
import accountRoutes from "./routes/account.js";
import geminiKeyRoutes from "./routes/geminiKey.js";
import billingRoutes, { webhookHandler } from "./routes/billing.js";
import resumeRoutes from "./routes/resumeRoutes.js";
import interviewRoutes from "./routes/interviews.js";
import adminRoutes from "./routes/admin.js";

const app = express();

// Railway (and most hosts) put one proxy in front: trust it so rate limits see the real client IP.
app.set("trust proxy", config.trustProxy);
app.disable("x-powered-by");

// One line per request (no bodies, no headers, no query strings: nothing personal or secret) so the host's logs show
// traffic and slow calls, not just errors.
if (!config.isTest) {
  app.use((req, res, next) => {
    const started = process.hrtime.bigint();
    const { path } = req; // now: inside a router, req.path loses the router's prefix
    res.on("finish", () => {
      if (path === "/health") return;
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      console.log(`[http] ${req.method} ${path} ${res.statusCode} ${ms.toFixed(0)}ms`);
    });
    next();
  });
}

app.use(helmet({ crossOriginResourcePolicy: { policy: "same-site" } }));
app.use(
  cors({
    origin(origin, cb) {
      // No Origin header: curl, server-to-server (Razorpay webhook), health checks.
      if (!origin || config.frontendOrigins.includes(origin)) return cb(null, true);
      return cb(null, false);
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
    maxAge: 600,
  }),
);

// A broad limit per IP for everything; tighter limits live on the routes that cost money or touch passwords.
// High on purpose: a whole college or mobile carrier can share one IP.
app.use(
  "/api",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 1000,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => config.isTest,
    handler: (_req, res) =>
      res.status(429).json({ success: false, error: "Too many requests. Please wait a bit.", code: "rate_limited" }),
  }),
);

// Razorpay signs the exact bytes it sends, so the webhook needs the raw body (before the JSON parser).
app.post("/api/billing/webhook", express.raw({ type: "*/*", limit: "256kb" }), webhookHandler);

// 2 MB: the largest interview transcript allowed (400 entries x 4,000 characters) plus room.
app.use(express.json({ limit: "2mb" }));

app.get("/health", (_req, res) => res.json({ status: "ok" }));

app.use("/api/auth", authRoutes);
app.use("/api/account/gemini-key", geminiKeyRoutes);
app.use("/api/account", accountRoutes);
app.use("/api/billing", billingRoutes);
app.use("/api/resume", resumeRoutes);
app.use("/api/interviews", interviewRoutes);
app.use("/api/admin", adminRoutes);

app.use((_req, res) => res.status(404).json({ success: false, error: "Not found.", code: "not_found" }));

// One place turns errors into JSON. Internal details go to the log, never to the client.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  if (err instanceof AppError) {
    return res.status(err.status).json({ success: false, error: err.message, code: err.code });
  }
  if (err instanceof multer.MulterError) {
    const message = err.code === "LIMIT_FILE_SIZE" ? "The file is too large (max 5 MB)." : "The upload was not accepted.";
    return res.status(400).json({ success: false, error: message, code: "validation_error" });
  }
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ success: false, error: "The request body is not valid JSON.", code: "validation_error" });
  }
  if (err.type === "entity.too.large") {
    return res.status(413).json({ success: false, error: "The request is too large.", code: "validation_error" });
  }
  console.error(`[error] ${req.method} ${req.originalUrl}:`, err);
  res.status(500).json({ success: false, error: "Something went wrong on our side. Please try again.", code: "server_error" });
});

export default app;
