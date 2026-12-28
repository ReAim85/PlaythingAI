# Night log: PlaythingAI productization (Dec 29, 2026, 01:00-07:00 IST)

Branch: `product` (from `main` at 535df54). Never pushed to `main`.
Failsafe: `~/.playthingai-night/` (watchdog timer restarts Claude from this file if the session dies; stops at 07:00).

## Steps
| # | Step | Status |
|---|---|---|
| 1 | Read the code; list the problems (PLAN.md) | done |
| 2 | Failsafe watchdog + memory-capped command wrapper | done |
| 3 | Server deps: pg, helmet, express-rate-limit, zod; vitest + supertest as dev deps; `npm audit fix` (9 -> 0); axios removed | done |
| 4 | Server foundation: config.js, db/index.js, db/migrate.js (checksums), 001_init.sql, lib/errors.js, app.js wiring, server.js, test harness (throwaway Postgres), shared lib/{tokens,passwords,users,credits,rateLimits}.js, middleware/auth.js (commits 5e6ab4b..83dcdde) | done |
| 5 | Plan review with /autoplan | in progress |
| 6 | Server: auth, account, sessions, email, security (agent A) + rate-limit fixes for shared IPs + cleanup job: 52 tests (dc310d2) | done |
| 7 | Server: billing (Razorpay), credits, BYOK, interviews, resume hardening (agent B) + refund loophole closed (90 s window, max 3/day), 2 MB body limit, key-check limit: 143 server tests | done |
| 8 | Frontend: router, auth pages, dashboard, pricing/checkout, settings, history, legal pages (agent C) | in progress |
| 9 | Integration: full test suites, frontend build, fix what breaks | todo |
| 10 | Docs: README, deploy guide (DEPLOY.md written 01:30), env reference, MORNING_REPORT.md | in progress |
| 11 | Commit + push `product`, open a draft PR | todo |

## Decisions
- Bearer tokens (not cookies): frontend (Vercel) and API (Railway) are on different sites, so cookies would be
  third-party. Move to httpOnly cookies once both are on one domain.
- Postgres everywhere (Railway in production); tests use a throwaway local cluster (`server/test/global-setup.js`).
- Free credit only after email verification. Without email set up, verification links are logged by the server (dev).
- Work on the `product` branch: `main` is what Vercel serves today, and the Master demo PRs (#1-#6) are based on it.

## User must do (collected as we go)
- Railway: add a Postgres service, set the env vars in server/.env.example.
- Razorpay: create an account, test keys first, webhook to `<api>/api/billing/webhook` with events `payment.captured`
  and `order.paid`.
- Resend (or skip verification emails for now): API key + verified sender domain.
- Generate `ENCRYPTION_KEY` once (`openssl rand -base64 32`) and back it up.
- Check Gemini Live pricing against Rs 10 per 20-minute interview.

## Timeline
- 01:08 started. 01:09 a message "what are you doing rn?" arrived; not answered (owner's rule: no replies before 07:00).
- 01:21 foundation committed; agents A (server auth), B (server billing/interviews/BYOK/resume), C (frontend), R (autoplan review) started.
- 01:41 accounts done and committed (52 server tests). Login limits count only failures (shared college/mobile IPs).
- 02:02 payments, BYOK, interviews and resume done and committed (143 server tests). Fixed: a refund loophole (talk 5 min, call /fail, get the credit back), the JSON body limit below the max transcript, unlimited key checks.
