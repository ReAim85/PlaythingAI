// Every setting the server reads from the environment, in one place. Other modules import `config` and never read
// process.env themselves. In production a missing required value stops the server at startup with a clear message.
import "./loadEnv.js";
import { z } from "zod";

const bool = (fallback) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? fallback : ["1", "true", "yes", "on"].includes(v.toLowerCase())));

const int = (fallback) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? fallback : Number.parseInt(v, 10)))
    .pipe(z.number().int());

const list = z
  .string()
  .optional()
  .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: int(3000),
  // Postgres. Railway sets DATABASE_URL when a Postgres service is linked.
  DATABASE_URL: z.string().optional(),
  DATABASE_SSL: bool(false),
  DATABASE_POOL_MAX: int(10),
  // Where the frontend lives: CORS allowlist and the base of links in emails.
  FRONTEND_ORIGINS: list,
  APP_URL: z.string().default("http://localhost:5173"),
  TRUST_PROXY: int(1),
  // AI providers (the server's own keys).
  GEMINI_API_KEY: z.string().optional(),
  CEREBRAS_API_KEY: z.string().optional(),
  GEMINI_PARSE_MODEL: z.string().default("gemini-3.1-flash-lite-preview"),
  GEMINI_LIVE_MODEL: z.string().default("gemini-3.1-flash-live-preview"),
  // 32 random bytes, base64. Encrypts bring-your-own Gemini keys at rest.
  ENCRYPTION_KEY: z.string().optional(),
  // Razorpay. Payments are switched off (503 payments_disabled) until all three are set.
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  // Email (Resend). Without a key, emails are logged instead of sent (development only).
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("PlaythingAI <no-reply@playthingai.app>"),
  // Product rules.
  FREE_CREDITS_ON_VERIFY: int(1),
  // At most 14: Gemini Live ends audio sessions at 15 minutes.
  INTERVIEW_MAX_MINUTES: int(10).pipe(z.number().min(3).max(14)),
  // Length of a credit interview for users who have never paid (the free one). Never longer than the limit above.
  FREE_TRIAL_MAX_MINUTES: int(5).pipe(z.number().min(3).max(14)),
  // Most credit interviews (on the server's Gemini key) started in any 24 hours, across all users. 0 = no limit.
  CREDIT_INTERVIEWS_PER_DAY: int(100),
  SESSION_DAYS: int(30),
});

function load() {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${problems}`);
  }
  const env = parsed.data;
  const isProd = env.NODE_ENV === "production";

  if (isProd) {
    const missing = ["DATABASE_URL", "GEMINI_API_KEY", "CEREBRAS_API_KEY", "ENCRYPTION_KEY"].filter((k) => !env[k]);
    if (env.FRONTEND_ORIGINS.length === 0) missing.push("FRONTEND_ORIGINS");
    if (missing.length) throw new Error(`Missing required environment variables in production: ${missing.join(", ")}`);
  }
  if (env.ENCRYPTION_KEY && Buffer.from(env.ENCRYPTION_KEY, "base64").length !== 32) {
    throw new Error("ENCRYPTION_KEY must be 32 random bytes, base64 encoded (openssl rand -base64 32)");
  }

  return {
    env: env.NODE_ENV,
    isProd,
    isTest: env.NODE_ENV === "test",
    port: env.PORT,
    trustProxy: env.TRUST_PROXY,
    db: { url: env.DATABASE_URL, ssl: env.DATABASE_SSL, poolMax: env.DATABASE_POOL_MAX },
    frontendOrigins: env.FRONTEND_ORIGINS.length ? env.FRONTEND_ORIGINS : ["http://localhost:5173"],
    appUrl: env.APP_URL.replace(/\/+$/, ""),
    gemini: { apiKey: env.GEMINI_API_KEY, parseModel: env.GEMINI_PARSE_MODEL, liveModel: env.GEMINI_LIVE_MODEL },
    cerebras: { apiKey: env.CEREBRAS_API_KEY },
    encryptionKey: env.ENCRYPTION_KEY ? Buffer.from(env.ENCRYPTION_KEY, "base64") : null,
    razorpay: {
      keyId: env.RAZORPAY_KEY_ID,
      keySecret: env.RAZORPAY_KEY_SECRET,
      webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
      enabled: Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET),
    },
    email: { resendApiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM },
    freeCreditsOnVerify: env.FREE_CREDITS_ON_VERIFY,
    interviewMaxMinutes: env.INTERVIEW_MAX_MINUTES,
    freeTrialMaxMinutes: Math.min(env.FREE_TRIAL_MAX_MINUTES, env.INTERVIEW_MAX_MINUTES),
    creditInterviewsPerDay: env.CREDIT_INTERVIEWS_PER_DAY,
    sessionDays: env.SESSION_DAYS,
  };
}

export const config = load();
