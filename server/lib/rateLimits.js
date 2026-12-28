// Rate limits for routes that touch passwords or cost money. In-memory counters: right for one server instance
// (switch to a shared store if the API ever runs on several instances).
//
//   router.post("/login", limiter({ name: "login", windowMs: 15 * 60_000, limit: 10 }), handler)
//   router.post("/", requireAuth, limiter({ name: "interview-start", windowMs: 24 * 3600_000, limit: 15, by: "user" }), handler)
//
// by: "ip" (default) counts per client IP; "user" counts per logged-in user (use after requireAuth);
// "body-email" counts per email address in the body (forgot-password and the like).
// skipSuccessful: only failed requests (4xx/5xx) count: right for logins, so people sharing one IP (a college
// network, a mobile carrier) aren't locked out by each other's successful logins.
// Off in tests unless a test turns it on with setRateLimitsInTests(true).
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { config } from "../config.js";

let enabledInTests = false;
export function setRateLimitsInTests(on) {
  enabledInTests = on;
}

export function limiter({
  name, windowMs, limit, by = "ip", skipSuccessful = false,
  message = "Too many attempts. Please wait a bit and try again.",
}) {
  return rateLimit({
    windowMs,
    limit,
    skipSuccessfulRequests: skipSuccessful,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => config.isTest && !enabledInTests,
    keyGenerator: (req) => {
      if (by === "user" && req.user?.id) return `${name}:user:${req.user.id}`;
      if (by === "body-email" && typeof req.body?.email === "string") {
        return `${name}:email:${req.body.email.trim().toLowerCase()}`;
      }
      return `${name}:ip:${ipKeyGenerator(req.ip || "")}`;
    },
    handler: (_req, res) => res.status(429).json({ success: false, error: message, code: "rate_limited" }),
  });
}
