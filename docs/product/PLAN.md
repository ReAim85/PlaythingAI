# PlaythingAI: from demo to product

## Goal
Turn PlaythingAI (upload a resume, get an ATS score against a job description, then a live AI voice interview with
"Alex", then a scored report) into a product about **200 people use every day** and pay for, without the owner
watching it. Launch market: India (students, freshers, bank PO/clerk aspirants, early-career engineers).

**Success looks like:** a stranger can sign up, get one free interview, buy more with UPI or card for about Rs 10 each
(or use their own Gemini key for free), and come back to their past reports. Nobody can run interviews on the owner's
Gemini key without paying, and a database leak exposes no passwords, sessions or API keys.

## What's wrong today (found by reading the code)
| Problem | Why it matters for a product |
|---|---|
| No accounts at all | Can't charge, can't keep history, can't stop abuse |
| `POST /api/session/gemini-token` is public | Anyone can mint Gemini Live tokens on the owner's key: unbounded bill |
| `POST /api/interview/evaluate` is public | Free Cerebras calls for anyone |
| CORS `*`, no rate limits, no security headers | Any site can call the API; easy to flood |
| Uploads written to disk under the client's own file name | Path traversal; resumes (personal data) left on disk |
| File type trusted from the browser's `mimetype` | Any file can be uploaded as "application/pdf" |
| Error handler returns `err.message` | Leaks provider and internal errors to users |
| No interview length limit | One session can run for as long as the token lives |
| 9 known vulnerabilities in server dependencies (2 critical) | Fixed with `npm audit fix` |
| `server.js` duplicates `app.js`; tests and `app.js` never committed | Fixed: `server.js` imports `app.js`, tests committed |
| Deprecated `@google/generative-ai` SDK next to `@google/genai` | One SDK (`@google/genai`), models configurable |

## v1 scope
1. **Accounts:** email + password (scrypt), email verification, password reset, sessions as opaque bearer tokens stored
   hashed, logout, change password, delete account, export my data.
2. **Credits and payments (Razorpay):** packs `single` 1 interview Rs 10, `pack5` 5 for Rs 45, `pack15` 15 for Rs 120.
   Razorpay Orders API + Checkout, signature check on `/verify`, and the `order.paid`/`payment.captured` webhook as the
   backup path. A credit ledger with a unique (reason, ref) so a payment or refund can never count twice.
   **1 free interview** after the email is verified (stops "sign up 100 times for free interviews").
3. **Bring your own Gemini key (BYOK):** paste a key in Settings; it's checked against Gemini, encrypted with
   AES-256-GCM, never sent back (only the last 4 characters). BYOK interviews cost no credits; resume parsing also uses
   the user's key when it's set.
4. **Interviews as records:** starting an interview creates a row, spends the credit, and mints a Gemini Live ephemeral
   token (1 use, 60 s to connect, model locked, expires after the 20-minute cap + 5). Ending it saves the transcript and
   the server-side evaluation. A credit comes back automatically if the session never connected. History and report
   pages.
5. **Security:** helmet headers, CORS allowlist, rate limits (per IP, and per user on anything that costs money),
   magic-byte upload checks, in-memory uploads (no resume ever touches disk), input validation (zod), generic 5xx errors,
   strict CSP on the frontend, secrets only from env, `npm audit` clean.
6. **Database:** Postgres (Railway). Plain SQL migrations in `server/db/migrations/`, applied on start inside a
   transaction under an advisory lock, with a SHA-256 checksum per migration so an edited, already-applied file stops
   the server instead of drifting. Parameterised queries only. No secrets or data in the SQL files.
7. **Legal pages** Razorpay asks for before activating payments: Terms, Privacy, Refund and cancellation, Contact.
8. **Frontend:** real URLs (react-router), landing, pricing, login, signup, verify email, forgot and reset password,
   dashboard (credits, start practice, history), the existing upload -> ATS -> interview -> report flow behind login,
   settings (profile, password, BYOK, delete account), billing (buy credits, history).

## Not in v1
Google sign-in, an admin UI (admins use SQL for now), coupons, teams or colleges, a mobile app, receipts by email,
storing the resume file itself.

## Unit economics (check before launch)
Rs 10 must cover a Gemini Live audio session plus parsing and evaluation. Live audio is billed per second in and out;
a 20-minute cap bounds the worst case. **Before going live, check current Gemini Live pricing for the model in
`GEMINI_LIVE_MODEL` and adjust `server/config/pricing.js` or `INTERVIEW_MAX_MINUTES`.** BYOK users cost only parsing and
evaluation (cheap). The free credit is one capped session per verified email.

## Architecture
```
Browser (Vercel SPA, React)  --HTTPS, Bearer token-->  Express API (Railway)  --> Postgres (Railway)
      |                                                   |--> Gemini (resume parsing; Live ephemeral tokens)
      |--WebSocket, ephemeral token--> Gemini Live        |--> Cerebras (ATS check, fixer, evaluation)
      |--Razorpay Checkout (UPI/cards)                    |--> Razorpay Orders API; webhook <-- Razorpay
                                                          |--> Resend (verification and reset emails)
```
The voice stream goes straight from the browser to Gemini with a short-lived token, so the server never relays
audio (cheap to host, nothing heavy to scale). 200 daily users is a small load for one Railway instance and one
Postgres.

## Data and privacy (India's DPDP Act in mind)
- Stored: email, name, password hash, the parsed resume and ATS result, interview transcripts and reports, payments.
- Not stored: the resume file, card or UPI details (Razorpay holds those), API keys in plain text.
- Users can export everything (`GET /api/account/export`) and delete their account (cascades; payment rows stay,
  unlinked, for accounting).

## Rollout
1. Staging: deploy the `product` branch to a separate Railway service with its own Postgres, plus a Vercel preview;
   Razorpay **test** keys; run the checklist in the morning report.
2. Production: live Razorpay keys (needs the legal pages and KYC), Resend domain verified, `ENCRYPTION_KEY` generated
   once and backed up (losing it loses every saved BYOK key), Railway Postgres backups on.
3. Watch: Railway logs for 5xx, Razorpay dashboard against the `payments` table, Gemini spend.

## Risks
| Risk | Mitigation |
|---|---|
| Gemini cost per interview above the price | 20-minute cap, free credit only after verification, pricing in one config file, BYOK |
| Bearer token in localStorage stolen by XSS | React escaping, no raw HTML, strict CSP; move to an httpOnly cookie once the API is on the same site (custom domain) |
| Payment captured but the browser closed before `/verify` | Razorpay webhook credits the same order idempotently |
| Credit spent but the interview never connected | Automatic refund within 5 minutes if no transcript was saved |
| Fake signups for free interviews | Free credit only after email verification; signup rate limit |
| Lost `ENCRYPTION_KEY` | Documented: back it up; users can re-enter their key |
| Gemini Live preview model renamed | Model names in env (`GEMINI_LIVE_MODEL`, `GEMINI_PARSE_MODEL`), returned to the client with the token |

## Build order (tonight)
1. Server foundation: config, Postgres pool, migrations, test harness, app wiring.
2. In parallel: server auth/account/security; server billing/interviews/BYOK/resume; frontend.
3. Plan review (autoplan) running alongside; its decisions folded in.
4. Integration: full server test suite, frontend tests and build (memory-capped), docs, deploy guide.
5. Commit on the `product` branch (never `main`: Vercel deploys main, and the Master demo PRs are based on it), push,
   morning report.
