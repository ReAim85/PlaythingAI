# PlaythingAI: from demo to product

## Goal
Turn PlaythingAI (upload a resume, get an ATS score against a job description, then a live AI voice interview with
"Karma", then a scored report) into a product about **200 people use every day** and pay for, without the owner
watching it. Launch market: India (students, freshers, bank PO aspirants, early-career engineers).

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
   token (1 use, 60 s to connect, model locked, expires 2 minutes after the 10-minute cap). Ending it saves the transcript and
   the server-side evaluation. A credit comes back when the browser reports a failed call within 90 s (once a week). History and report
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
Rs 10 must cover a Gemini Live audio session plus parsing and evaluation. Live audio is billed per second in and out,
and every turn is billed for the whole conversation so far, so cost grows faster than length (estimate: Rs 25-35 for 10
minutes). A 10-minute cap (5 for the free interview) and a daily limit bound the worst case. **Before going live, check current Gemini Live pricing for the model in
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
| Gemini cost per interview above the price | 10-minute cap, daily limit on credit interviews, free credit only after verification, pricing in one config file, BYOK |
| Bearer token in localStorage stolen by XSS | React escaping, no raw HTML, strict CSP; move to an httpOnly cookie once the API is on the same site (custom domain) |
| Payment captured but the browser closed before `/verify` | Razorpay webhook credits the same order idempotently |
| Credit spent but the interview never connected | Refund through `/fail` within 90 s, at most once a week; stale interviews become `abandoned` without a refund |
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

## Review changes
> Status, 29 Dec 2026: the [server], [frontend] and [docs] MUST items are done. Differences: item 1 kept the names
> `CREDIT_INTERVIEWS_PER_DAY` and `daily_limit_reached`; item 13 keeps the practice pages light; item 18 uses the admin
> stats endpoint for the daily numbers. The [ops] items (3, 8, 9, 15) need the owner. LATER 25 is done too.

From the /autoplan review on 29 Dec 2026 (findings and reasons: `docs/product/REVIEW.md`). Ordered by importance. **MUST** =
before launch, **LATER** = after launch. Each item is sized for under an hour.

### MUST
1. **[server] Gemini Live cost guards.** Live bills every turn for the whole conversation so far, so a 10-minute
   interview costs about Rs 25-35 and a 20-minute one over Rs 100; audio-only sessions also stop at 15 minutes without
   context compression.
   - `config.js`: `INTERVIEW_MAX_MINUTES` default 10; refuse to boot outside 3-14.
   - `lib/gemini.js` `createLiveToken`: `expireTime` = now + maxMinutes + 2 minutes (not + 5).
   - New env `DAILY_CREDIT_INTERVIEWS` (default 100; 0 turns credit interviews off). In `POST /api/interviews`, inside
     the start transaction and only for `mode: "credit"`, count `interviews` with `mode = 'credit' AND started_at >
     now() - interval '24 hours'`. At or over the limit, return 503 `capacity_reached` ("Today's interview slots are
     full. Try again tomorrow, or use your own Gemini key.") and spend nothing. Add
     `CREATE INDEX interviews_started_at_idx ON interviews (started_at)`.
   - Tests: limit reached gives 503 with an unchanged balance; byok still works; the token expires at cap + 2; boot
     refuses `INTERVIEW_MAX_MINUTES=20`.
2. **[frontend] Add `no-name/vercel.json`.** It doesn't exist yet, although DEPLOY.md says it does.
   - SPA rewrite `{ "source": "/(.*)", "destination": "/index.html" }`, so `/verify-email?token=...` and
     `/reset-password?token=...` from emails stop returning 404.
   - Headers on `/(.*)`:
     - `Content-Security-Policy: default-src 'self'; script-src 'self' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src 'self' https://*.up.railway.app https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com https://*.razorpay.com; frame-src https://*.razorpay.com; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`
     - `X-Content-Type-Options: nosniff`
     - `Referrer-Policy: strict-origin-when-cross-origin`
     - `Permissions-Policy: microphone=(self), camera=()`
   - Done when: on the Vercel preview, a test payment and a full interview produce no CSP errors, and an emailed link
     opens the right page.
3. **[ops] Measure the real interview cost before taking money.**
   - Create a new Google Cloud project for production, with billing on and budget alerts at 50/90/100% of Rs 3,000 a
     month. Create a fresh `GEMINI_API_KEY` there; never reuse a key that was ever in this repo's history.
   - On staging, run 3 credit interviews to the full cap and 2 short ones. The next day, read the Gemini cost per SKU
     in Cloud Billing reports.
   - Switch Razorpay to live keys only if one interview costs at most Rs 8 (Rs 10 minus fees, free trials and
     parsing). Otherwise lower `INTERVIEW_MAX_MINUTES` (fallback 5) or raise prices in `server/config/pricing.js`.
   - Write the numbers under "Unit economics" above, then set `DAILY_CREDIT_INTERVIEWS` to the daily Gemini budget
     divided by the cost per interview.
4. **[server] Limit dropped-call refunds to one per user per 7 days.**
   - `routes/interviews.js`: replace `MAX_FAIL_REFUNDS_PER_DAY = 3` (last 24 hours) with 1 refund in the last 7 days.
     Keep the 90-second window and the automatic refund when minting the token fails.
   - When no refund is given, the frontend says: "Refunds for dropped calls are limited to one a week. Write to support
     if something went wrong."
   - Update the "refunds at most 3 failed interviews per day" test.
   - Why: the server can't see the Live session, so today one bought credit can be refunded and reused for 3 free
     sessions a day, each lasting until the token expires.
5. **[server] One free credit per real email, even after the account is deleted.**
   - New table, with no foreign key so it survives account deletion:
     `free_credit_claims (email_hash TEXT PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`. Put it in
     `001_init.sql` while 001 has only run on throwaway test databases; after the first staging deploy it must be
     `002_free_credit_claims.sql`.
   - `email_hash` = HMAC-SHA256 with `ENCRYPTION_KEY` of the normalized email: lower-case, drop `+anything` from the
     local part, and for gmail.com/googlemail.com also drop dots and use gmail.com.
   - In `confirmEmail` (`routes/auth.js`): `INSERT ... ON CONFLICT DO NOTHING RETURNING`. Grant
     `FREE_CREDITS_ON_VERIFY` only when a row was inserted; verification itself always succeeds.
   - Tests: delete the account and sign up again with the same email: verified, 0 credits. `a.b+x@gmail.com` after
     `ab@gmail.com`: 0 credits.
   - Add one line to the privacy page: a one-way hash of the email is kept after deletion, only to stop repeat free
     trials.
6. **[frontend] Check the mic before spending, and use what the start call returns.**
   - Add a "Get ready" step before `POST /api/interviews`: call `getUserMedia({ audio: true })` and show a level meter.
     If the mic is denied, explain how to allow it and make no API call.
   - On that step, show "Uses 1 of your N credits" (or "Free with your Gemini key", preselected when a key is saved),
     "Up to {maxMinutes} minutes", and a tip to use headphones.
   - `hooks/useGeminiLive.js`: remove the call to the deleted `/api/session/gemini-token` and the hard-coded model.
     Connect with `token` and `model` from the start response and reuse the mic stream already granted.
   - Switch to the coding/quant round at about 40% of `maxMinutes` instead of a fixed 180 s, so a 5-minute trial
     still works.
7. **[frontend] Never lose a finished interview.**
   - Save the transcript to localStorage (`playthingai.interview.<id>`) after every committed turn; clear it once
     `/complete` succeeds.
   - If the session closes or errors after going live (a drop, GoAway, token expiry), stop the mic and immediately
     `POST /complete` if the transcript has at least 2 candidate entries; otherwise `POST /fail`. Never show "Start"
     over a transcript that hasn't been saved.
   - Count down from `maxMinutes`. At 2 minutes left, show a banner and send a hidden wrap-up directive; at 0, stop
     and complete.
   - On the dashboard, offer "Finish your interview report" for any saved transcript whose interview has no report.
     If `/complete` gets a 401, keep the transcript and resubmit it after login.
   - Make mute stop sending mic frames (today it only flips a state), or remove the button.
8. **[ops] Email and payment prerequisites.**
   - Resend: verify a sending domain you own and set `EMAIL_FROM` on it. Without it nobody can verify an email, so
     nobody can analyze a resume or start an interview. Watch the logs for `[email] ... not sent`, and upgrade the
     plan before daily sends reach the free plan's daily limit.
   - Razorpay: set payment capture to automatic. Add the webhook for `payment.captured` and `order.paid`, with
     webhook-failure emails turned on.
   - Replace every `[Your ...]` placeholder in `no-name/src/lib/business.js`, and keep prices visible on the public
     pricing page.
9. **[ops] Production must not deploy from `main`.**
   - Set Vercel's production branch and the Railway production service's branch to `product` (or a new `prod`).
     `main` keeps the Master demo PRs, which contain bugs planted on purpose.
   - Deploy the API and the website together, and roll back both together: the old website calls endpoints the new
     API removed. Note this in DEPLOY.md.
10. **[frontend] Start errors and pending reports lead somewhere.**
    - `POST /api/interviews` errors:
      - 402: go to Billing with a link back to Get ready.
      - 403 `email_not_verified`: the inbox screen.
      - 409 `interview_in_progress`: load `GET /api/interviews`, find the `started` one, and offer "Finish it"
        (submit the saved transcript) or "End it" (`/fail`).
      - 503 `capacity_reached`: "Slots are full today. Use your own Gemini key or try tomorrow."
    - Report: show "Saving your interview...", then "Writing your report (about 20 s)...". On 502, show "Your
      interview is saved. We couldn't score it yet." with Retry, which calls `/complete` again.
    - History shows "Report pending" for completed interviews without a score, and labels failed and abandoned ones.
11. **[frontend] Payment states.**
    - Checkout dismissed: nothing changes. Razorpay failure: show its message and Try again.
    - After Razorpay reports success, if `/verify` fails or the tab reloaded (a UPI app switch), show "Payment received.
      Your credits will appear in a minute." Poll `/api/auth/me` every 5 s for up to 60 s; the webhook credits it.
      Never say "failed" after a success.
    - `enabled: false`: show the packs greyed out with "Payments open soon".
12. **[frontend] Verify-email journey.**
    - After signup, show "Check your inbox": the address, an "Open Gmail" link, a spam-folder hint, Resend with a 60 s
      cooldown, and the support email. Re-check `/api/auth/me` when the tab regains focus.
    - `/verify-email`: on success, "Your free interview is ready" with Start, or "Log in to start" when that device has
      no session. An expired link offers Resend.
    - Remove the token from the address bar with `history.replaceState` once it has been read.
13. **[frontend] Make the colours render, and use one interviewer name.**
    - Chakra v2 has no `amber` palette and no `gray.950`, so 65 usages render as invalid colours. In `main.jsx`, pass
      this theme to `ChakraProvider` and check the interview and report screens on the preview:
      `extendTheme({ colors: { amber: { 50: '#fffbeb', 100: '#fef3c7', 200: '#fde68a', 300: '#fcd34d', 400: '#fbbf24', 500: '#f59e0b', 600: '#d97706', 700: '#b45309', 800: '#92400e', 900: '#78350f' }, gray: { 950: '#030712' } } })`
    - Call the interviewer "Karma" everywhere, as the UI already does. Change `Interviewer (Alex)` in the evaluation
      prompt in `server/routes/interviews.js` (one line) and in the docs.
14. **[server] Shorter free trial.**
    - In `POST /api/interviews` (credit mode), when the user has no `payments` row with status `paid`, use
      `FREE_TRIAL_MAX_MINUTES` (new env, default 5) instead of `INTERVIEW_MAX_MINUTES`, for both the token expiry and
      the `maxMinutes` returned. Test both cases.
    - Why: most interviews at launch will be free trials, and 5 minutes costs about a third of 10.
15. **[ops] Alerts, since nobody is watching.**
    - A free uptime monitor (UptimeRobot or Better Stack) on `GET /health` every 5 minutes, alerting the owner's
      phone/email.
    - Railway notifications for crashes and failed deploys.
    - The budget alerts from item 3 and the Razorpay webhook-failure emails from item 8.
16. **[frontend] Phone layout for the live interview.**
    - At 360 px: one column, with a call bar fixed to the bottom holding the countdown, mute and end (tap targets at
      least 44 px). The code or quant panel scrolls above it.
    - On narrow screens, before spending, show "The coding round works best with a keyboard".
17. **[frontend] Adults only.**
    - Signup gets a required checkbox: "I'm 18 or older and agree to the Terms and Privacy Policy". The Terms page
      says the service is for people 18 and over.
    - Why: India's DPDP Act needs parental consent for anyone under 18, and Gemini's API terms don't allow apps aimed
      at under-18s.
18. **[docs] DEPLOY.md.**
    - Add a "Daily numbers" SQL block for the last 24 h: signups, verified, resume analyses, interviews by mode and
      status, refunds, paid payments and revenue. Add a weekly query for `payments` still `created` after an hour, to
      compare with the Razorpay dashboard.
    - Fix the claim that vercel.json exists (until item 2 lands). Add `DAILY_CREDIT_INTERVIEWS` and
      `FREE_TRIAL_MAX_MINUTES` to the env list. Add the production-branch and deploy-together rules (item 9).
    - Add to the staging checklist:
      - Mic denied: no credit is spent.
      - Refresh mid-interview: "Finish your interview report" is offered.
      - An interview runs to the cap and the report appears.
      - Pay, then close the tab before `/verify`: the credits arrive through the webhook.
      - Sign up again with a deleted account's email: no free credit.
      - Android Chrome on 4G works.
      - No CSP errors.
19. **[docs] Make API.md and this plan match the code and these decisions.**
    - API.md:
      - Rate limits as built: signup 20/hour per IP; login 30 failed tries per 15 min per IP and 10 per 15 min per
        email; forgot-password 10/hour per IP and 3/hour per email.
      - `/fail` refunds: within 90 s, at most 1 per 7 days.
      - The new 503 `capacity_reached`.
      - One free credit per normalized email.
      - `maxMinutes` can be the free-trial length.
    - This file:
      - Replace "20-minute cap" with the measured cap.
      - Replace "Automatic refund within 5 minutes if no transcript was saved" with "refund through `/fail` within
        90 s, at most once a week; stale interviews become `abandoned` without a refund". No refund sweeper exists, and
        none should be added.
      - Replace "bank PO/clerk" with "bank PO": clerk recruitment has no interview round.
20. **[frontend] Landing copy for the launch market.**
    - The first screen says what it is and what it costs ("Practice your interview out loud with an AI interviewer.
      First interview free, then Rs 10."), who it's for (freshers, campus placements, Bank PO), and has one Start
      button.
    - Drop the "3 AI agents"/Cerebras jargon, and change "10 MB" to 5 MB.

### LATER
21. **[frontend] Reconnect dropped Live sessions.** Keep the latest `sessionResumptionUpdate` handle and reconnect with
    the same token before `expireTime` (resuming doesn't use up the one-use token).
22. **[frontend] Send cost data.** Sum the `usageMetadata` token counts from Live messages and send them as `usage`
    with `/complete`.
23. **[server] Log the cost data.** Accept an optional `usage` object of small non-negative integers on `/complete`
    and log one line per interview (`[interviews] usage id=... mode=... minutes=... tokens=...`).
24. **[server] Double-check payments in `/verify`.** Fetch the order from Razorpay and credit only when its status is
    `paid` (protects against manual capture being switched on later).
25. **[server] Rate-limit orders.** Limit `POST /api/billing/orders` to 20 an hour per user.
26. **[server] Score each interview only once.** Claim scoring before calling Cerebras (an `evaluation_started_at`
    column; a concurrent `/complete` gets 409 "being scored"), so a double submit doesn't pay twice.
27. **[server] Tie saved Gemini keys to their owner.** Use the user id as AES-GCM additional data and add a
    `key_version` column. This is cheapest before any key is saved.
28. **[server] Easier debugging.** Put the user id in the generic error log line. Set
    `idle_in_transaction_session_timeout` (15 s) and `statement_timeout` (10 s) on the pool.
29. **[server] Cap stored model output.** Before saving resume analyses, check array and string lengths with zod.
30. **[frontend] Report extras.** "Practice this role again" (same `analysisId`, cost shown), PDF export (`jspdf` is
    already installed), and a score trend per role.
31. **[frontend] Accessibility pass.** `aria-live` for the timer warning and the connection state, reduced motion for
    the speaking animation, a contrast check of amber on dark and of the gray report text, and focus order.
32. **[docs] Docs housekeeping.**
    - Refresh the README: it still describes `client/`, a client-side Gemini key and 10 MB disk uploads.
    - Add a retention period for transcripts to the privacy policy.
    - Add runbooks for Razorpay refunds and disputes and for a disabled webhook.
33. **[ops] Delete old resumes.** Remove the files in local `server/uploads/` (personal data; the server no longer
    writes there).
