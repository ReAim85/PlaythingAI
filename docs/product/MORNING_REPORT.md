# Morning report: PlaythingAI as a product (Dec 29, 2026)

## In one minute
- Draft PR: https://github.com/ReAim85/PlaythingAI/pull/7
- Everything is on the branch **`product`** (from `main` at 535df54). Nothing was pushed to `main`, the Master demo PRs
  (#1-#6) are untouched, and nothing in Zoffer was touched.
- What a user gets: sign up, verify the email, **1 free interview**; then **credit packs through Razorpay** (Rs 10 for
  1, Rs 45 for 5, Rs 120 for 15) or **their own Gemini key** for free interviews; every report is saved in their
  history. The code is built and passes its automated tests, but **nobody has used it in a browser, and nothing has run
  against the real Gemini, Cerebras, Razorpay or Resend**. The staging checklist is the real test.
- **Decide before taking real payments: what an interview costs you.** Google bills Gemini Live for the whole
  conversation so far on every turn, so cost grows faster than length. The estimate is Rs 25-35 for a 10-minute
  interview on your key and about Rs 11 for 5 minutes, so **at Rs 10 a 10-minute interview probably loses money**. Measure it in staging (DEPLOY.md, checklist), then set the prices.

## What you need to do to launch (in order)
1. **Railway:** add a Postgres service and set the API's variables from `server/.env.example` (DEPLOY.md, section 2).
2. **`ENCRYPTION_KEY`:** generate once with `openssl rand -base64 32` and keep a copy in your password manager.
   Losing it means users must re-enter their Gemini keys.
3. **Resend:** verify a sending domain you own and set `RESEND_API_KEY` and `EMAIL_FROM`. Without it nobody can verify
   their email, so nobody can analyse a resume or start an interview.
4. **Razorpay:** test keys first, the webhook to `<api>/api/billing/webhook` (events `payment.captured`, `order.paid`),
   keep automatic capture on. Payments show "coming soon" until all three Razorpay variables are set.
5. **Vercel:** set `VITE_BE_URL` (and `VITE_SUPPORT_EMAIL`).
6. **Legal pages:** replace the `[...]` placeholders in `no-name/src/lib/business.js` (business name, address, phone,
   city, grievance officer). Razorpay checks these pages before going live. Read the texts too: a lawyer hasn't.
7. **Run the staging checklist** in DEPLOY.md, section 6, including measuring the cost of one interview.
8. **Go live from `product`, not `main`:** set the production branch to `product` on both Vercel and Railway, and deploy
   both together. `main` holds the demo PRs with planted bugs, and the old website can't talk to the new API.
9. **Alerts:** an uptime monitor on `/health`, Google Cloud budget alerts, Railway crash emails (DEPLOY.md section 7).

## Decisions I made (change any of them)
| Decision | Why | To change it |
|---|---|---|
| Kept Rs 10 per interview | You asked for about Rs 10 | `server/config/pricing.js` |
| Interviews last at most **10 minutes** (was 20) | Gemini Live closes a connection after about 10 minutes, so a 20-minute interview would be cut off half way after the credit was spent; it also cuts the cost a lot | `INTERVIEW_MAX_MINUTES` |
| The **free interview lasts 5 minutes** | Most early interviews will be free ones, and 5 minutes costs about a third of 10 | `FREE_TRIAL_MAX_MINUTES` |
| At most **100 credit interviews per 24 hours** on your key, across all users | Puts a ceiling on your Gemini bill if the price turns out too low; own-key interviews aren't limited | `CREDIT_INTERVIEWS_PER_DAY` (0 = no limit) |
| **One free interview per inbox**, ever | Otherwise `name+1@gmail.com`, `name+2@...`, or deleting and re-creating the account, gets a free interview each time; only a hash of the email is kept | `FREE_CREDITS_ON_VERIFY` (0 = none) |
| A dropped call refunds its credit only within 90 seconds, once a week | The server can't see the call, so a modified browser could ask for the credit back and keep talking. Refunds when *our* side fails aren't limited | `server/routes/interviews.js` |
| Login tokens in the browser, not cookies | The site (Vercel) and the API (Railway) are on different domains | Move to cookies once both are on one domain |
| New sign-ups must tick "I'm 18 or older" | India's DPDP Act and Gemini's terms for under-18s | `Signup.jsx` |
| The practice screens stay on a light page | They were tuned that way: `amber` and `gray.950` never rendered. Amber works now, so buttons and highlights look different: have a look | `main.jsx` |
| Landing page copy rewritten (price, audience, no jargon), and the empty "Pipeline diagram" box removed | It showed a placeholder to visitors | `landingPage.jsx` |
| Work on a branch, draft PR only | `main` is what Vercel serves today | |

## What was built
**Server (`server/`)**
- Postgres with plain SQL migrations, applied on start and checksummed (`server/db/migrations/`).
- Accounts: sign up, log in and out, email verification, password reset, change password, export my data, delete my
  account. Passwords hashed with scrypt; only hashes of login and email tokens are stored.
- Credits: one ledger function; a payment or refund can never be counted twice, the balance never goes below 0.
- Razorpay: orders, Checkout verification and a webhook, all idempotent and amount-checked.
- Bring your own Gemini key: checked against Google, encrypted (AES-256-GCM), never sent back (last 4 characters only).
- Interviews: one credit per interview, a single-use Gemini Live token per interview (nobody can use your key without
  paying), the transcript saved before scoring, scoring on the server, history of reports.
- Resume uploads checked by their bytes, kept in memory only, never written to disk.
- Security: helmet, a CORS allowlist, rate limits on everything that touches passwords or money, input validation,
  generic error messages.
- Running it: `GET /api/admin/stats` (make yourself admin with one SQL line, DEPLOY.md section 7), one log line per
  request, a cleanup job for expired sessions and stale interviews.
- 153 tests, against a throwaway Postgres; Gemini, Cerebras and Razorpay are mocked (no real keys used). `server.js`
  was also started once in production mode on an empty database, with fake keys: it migrates and answers.

**Frontend (`no-name/`)**
- Real pages: landing, pricing, sign up, log in, verify email, reset password, dashboard, practice, past reports,
  billing, settings, terms, privacy, refunds, contact.
- The interview: test your mic first; the mic is allowed before the credit is spent; a countdown; Karma is told to wrap
  up 2 minutes before the end; mute really stops the audio.
- A dropped call, a reload or an expired login no longer loses an interview: a copy stays in the browser and the
  dashboard offers to finish the report.
- Payments: if the confirmation is slow or a UPI app reloads the tab, it says so and waits for the credits.
- 47 tests, lint and build pass. `npm audit` shows 0 known vulnerabilities in the server and the website.

**Docs (`docs/product/`):** PLAN.md (the plan), API.md (every endpoint), DEPLOY.md (deploy guide and staging
checklist), NIGHT_LOG.md (what happened when), this report.

## Things I could not check (need a real key or a browser)
- How it all looks, on a computer or a phone: no browser was opened overnight.
- Whether the Content-Security-Policy in `vercel.json` lets Razorpay and Gemini through.
- Whether Gemini ends a session when its token expires (2 minutes after the limit), or only at its own limits.
- Whether the interviewer still follows the resume: the token locks only the model, and the browser sends the system
  prompt (`lockAdditionalFields` in `server/lib/gemini.js`).
- The real cost of one interview (above).
- Whether a newer or cheaper Gemini Live model exists by now: one source calls `gemini-3.1-flash-live-preview` a
  legacy preview. The model is a setting (`GEMINI_LIVE_MODEL`).

## Left for later
- The LATER list at the end of PLAN.md (reconnecting a dropped call, logging the cost per interview, checking a payment
  with Razorpay before crediting it, and more).
- `no-name/src/hooks/useGeminiLive1.js` looks unused; it's yours, so it's still there.
- `server/uploads/` on this laptop still has old resume files. The server doesn't write there any more: delete them
  when you like.
- Old commits in this public repo contain `.env` files. The commit messages say those keys were invalidated: use fresh
  keys for production, never those.

## Overnight notes
- Work stopped from about 02:10 to 03:27: Claude's 5-hour usage limit, not a crash. The failsafe restarted it.
- A message "what are you doing rn?" arrived at 01:09. Per your rule (no replies before 07:00) it was not answered.
- The failsafe (restarts Claude if it is killed) stops by itself at 07:00. To remove it:
  `systemctl --user disable --now playthingai-watchdog.timer`, then delete `~/.playthingai-night/` and the two
  `playthingai-watchdog.*` files in `~/.config/systemd/user/`.
