// Runs in every test worker before the test files: point the app at the throwaway database and give it fake keys.
// Real provider calls are always mocked in tests.
import { inject } from "vitest";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = inject("databaseUrl");
process.env.GEMINI_API_KEY ??= "test-gemini-key";
process.env.CEREBRAS_API_KEY ??= "test-cerebras-key";
process.env.ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
process.env.RAZORPAY_KEY_ID ??= "rzp_test_key";
process.env.RAZORPAY_KEY_SECRET ??= "rzp_test_secret";
process.env.RAZORPAY_WEBHOOK_SECRET ??= "rzp_test_webhook_secret";
process.env.FRONTEND_ORIGINS ??= "http://localhost:5173";
