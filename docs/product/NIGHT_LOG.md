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
| 5 | Plan review with /autoplan (REVIEW.md; ordered changes at the end of PLAN.md) | done |
| 6 | Server: auth, account, sessions, email, security (agent A) + rate-limit fixes for shared IPs + cleanup job: 52 tests (dc310d2) | done |
| 7 | Server: billing (Razorpay), credits, BYOK, interviews, resume hardening (agent B) + refund loophole closed (90 s window, max 3/day), 2 MB body limit, key-check limit: 143 server tests | done |
| 8 | Frontend: router, auth pages, dashboard, pricing/checkout, settings, history, legal pages (agent C): 40 frontend tests, lint and build pass, committed | done |
| 8b | Apply the review's MUST code items (server: 1, 4, 14; frontend: 6, 7, 10-13, 16, 17, 20; docs: 18, 19): 153 server tests, 47 frontend tests | done |
| 9 | Integration: full test suites, lint, build, `server.js` started in production mode, npm audit clean | done |
| 10 | Docs: README (01:46), deploy guide (DEPLOY.md written 01:30), env reference, MORNING_REPORT.md | done |
| 10b | Running it: admin stats endpoint, one log line per request, daily cap on interviews on the server's key, one free credit per inbox, 10-minute default (148 server tests) | done |
| 11 | Commit + push `product`, open a draft PR | done |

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
- **Measure the real cost of one interview before taking payments** (staging checklist in DEPLOY.md). Google's docs
  say the Live API bills every turn for the whole conversation so far; my rough estimate is Rs 50-100 for 20 minutes,
  far above Rs 10. Then set prices, `INTERVIEW_MAX_MINUTES` and `CREDIT_INTERVIEWS_PER_DAY` (default 100).

## Timeline
- 01:08 started. 01:09 a message "what are you doing rn?" arrived; not answered (owner's rule: no replies before 07:00).
- 01:21 foundation committed; agents A (server auth), B (server billing/interviews/BYOK/resume), C (frontend), R (autoplan review) started.
- 01:41 accounts done and committed (52 server tests). Login limits count only failures (shared college/mobile IPs).
- 01:45 payments, BYOK, interviews and resume done and committed (143 server tests). Fixed: a refund loophole (talk 5 min, call /fail, get the credit back), the JSON body limit below the max transcript, unlimited key checks.
- 01:46 README rebuilt. 01:49 admin stats (`GET /api/admin/stats`) and request logging. 01:52 found that Gemini Live
  re-bills the whole conversation each turn: Rs 10 per 20-minute interview likely loses money. Kept the price (owner's
  call), added `CREDIT_INTERVIEWS_PER_DAY` so the daily bill on the server's key has a ceiling, and a staging step to
  measure the real cost.
- 01:54 free credit limited to one per inbox (a hash of the normalized email that outlives the account): deleting the
  account and signing up again, or name+1@gmail.com, no longer gets another free interview.
- 01:57 Gemini Live closes every connection after about 10 minutes (it sends `goAway` first), and audio sessions
  without compression stop at 15, so 20-minute interviews would have been cut off mid-way after the credit was spent.
  Default is now 10 minutes (`INTERVIEW_MAX_MINUTES`), which also cuts the cost a lot; asked agent C to end and score
  the interview on `goAway` or an unexpected close, and to show the new 503 `daily_limit_reached` message.
- 02:32 and 02:59 the failsafe restarted Claude, but the 5-hour usage limit was hit (reset 03:10), so nothing ran until 03:27.
- 03:27 restarted. Frontend checked (40 tests, lint, build) and committed; `useGeminiLive1.js` restored (unused, but not ours to delete).
- 03:28-03:35 review items applied (server, interview page, payments, sign-up, landing page, docs). Also fixed on the way: an interview cut
  off by a reload could not be scored later; request logs showed half the path; 300 requests/15 min was too few for a
  college on one IP (now 1000).
- 03:36 pushed `product` and opened draft PR #7.
