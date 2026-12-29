# Deploying PlaythingAI

The API (`server/`) runs on Railway with a Railway Postgres; the website (`no-name/`) runs on Vercel. Payments go
through Razorpay, emails through Resend. Do everything on a **staging** copy first (a second Railway service + Postgres
and a Vercel preview, with Razorpay **test** keys), then repeat for production.

## 1. Accounts you need
| Service | What for | Free tier enough to start? |
|---|---|---|
| Railway | API + Postgres | Paid plan recommended for always-on |
| Vercel | Website | Yes |
| Google AI Studio | `GEMINI_API_KEY` (resume parsing, Live interview tokens) | Billing needed at real volume |
| Cerebras | `CEREBRAS_API_KEY` (ATS check, fixer, evaluation) | Yes, to start |
| Razorpay | Payments (UPI, cards) | Test mode is free; live needs KYC |
| Resend | Verification and password-reset emails | Yes, after verifying a sending domain |

**Branches:** production must not deploy from `main`, which holds the Master demo PRs with bugs planted on purpose. Set the
production branch of both Vercel and the Railway API service to `product` (or a new `prod`). Deploy the API and the
website together, and roll them back together: the old website calls endpoints this API removed.

## 2. API on Railway
1. In the Railway project that runs `playthingai-production`, add a **Postgres** service.
2. In the API service's variables, reference the Postgres URL: `DATABASE_URL = ${{ Postgres.DATABASE_URL }}`
   (the private-network URL; leave `DATABASE_SSL` unset). If you ever connect over the public URL, set
   `DATABASE_SSL=true`.
3. Set the rest from `server/.env.example`. Required in production (the server refuses to start without them):
   `NODE_ENV=production`, `DATABASE_URL`, `GEMINI_API_KEY`, `CEREBRAS_API_KEY`, `ENCRYPTION_KEY`,
   `FRONTEND_ORIGINS` (your website's exact origin, e.g. `https://playthingai.vercel.app`; comma-separate several).
   Also set `APP_URL` (the website's base URL, used in email links). Interview limits: `INTERVIEW_MAX_MINUTES` (10),
   `FREE_TRIAL_MAX_MINUTES` (5) and `CREDIT_INTERVIEWS_PER_DAY` (100) have safe defaults.
4. `ENCRYPTION_KEY`: generate it **once** with `openssl rand -base64 32` and store a copy in your password manager.
   It encrypts the Gemini keys users save; if it's lost or changed, those keys can't be read and users must enter
   them again. Never change it casually.
5. Root directory `server`, start command `npm start`, health check path `/health`. Migrations run automatically on
   every start (`server/db/migrations/*.sql`, applied once each, checksummed). To run them by hand:
   `railway run npm run migrate`.
6. Backups: turn on Railway's Postgres backups for the database (or schedule a `pg_dump`). The `payments` and
   `credit_ledger` tables are your money records.

## 3. Website on Vercel
1. Project root `no-name`. Environment variables: `VITE_BE_URL` (the API's public URL, no trailing slash) and
   `VITE_SUPPORT_EMAIL` (shown on the Contact page and in the footer). Payments are hidden (no Pricing or Billing
   pages, links or prices) until you add `VITE_PAYMENTS_ENABLED=true` and redeploy; set the Razorpay variables on the
   API at the same time.
2. `no-name/vercel.json` already serves the single-page app on every path and sends security headers including a
   Content-Security-Policy. If the API moves off `*.up.railway.app` (e.g. `api.yourdomain.com`), add that origin to
   `connect-src` there.
3. Fill in the placeholders on the legal pages (business name, address, support email): search the frontend for
   `[Your` to find them. Razorpay checks these pages before activating live payments.

## 4. Razorpay
1. Dashboard -> Test mode -> API keys: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`.
2. Webhooks -> add `https://<your-api>/api/billing/webhook`, a secret (`RAZORPAY_WEBHOOK_SECRET`), events
   `payment.captured` and `order.paid`. Turn on the webhook-failure emails.
3. Account settings -> Payment capture: keep **automatic capture** on (Razorpay's default). `/api/billing/verify`
   credits a payment from Checkout's signature, which assumes the payment is captured; with manual capture you would
   credit money you haven't collected.
4. Payments stay switched off (the site shows "coming soon") until all three variables are set.
5. Test a purchase with Razorpay's test-mode cards or UPI IDs (from their docs), check the credits arrive, then check
   the `payments` row says `paid`.
6. Going live: complete KYC, make sure the legal pages are filled in, switch to live keys and add the live webhook.
7. Prices live in `server/config/pricing.js` (in paise). Check them against your Gemini Live cost per interview.

## 5. Resend (email)
Verify a sending domain, create an API key: `RESEND_API_KEY`, and set `EMAIL_FROM` to an address on that domain.
Without Resend, nobody can verify their email, so nobody gets the free interview. (In development the links are
printed in the server log instead.)

## 6. Staging checklist
- [ ] Sign up, get the email, click the link: the dashboard shows 1 credit.
- [ ] Upload a resume against a predefined role and a pasted job description: ATS screen appears.
- [ ] Start an interview with the credit: credits go to 0, the voice session connects, the timer counts down.
- [ ] End it: the report appears and is listed on the dashboard; open it again from there.
- [ ] Start another with 0 credits: you're sent to Billing. Buy the single pack (test mode): credits go to 1.
- [ ] Save a Gemini key in Settings: only the last 4 characters show; start a BYOK interview: credits don't change.
- [ ] Forgot password: the email arrives, the new password works, the old session is logged out.
- [ ] Export my data, then delete the account: you can't log in again.
- [ ] Block the microphone and press Start: a message explains it, and no credit is spent.
- [ ] Reload the page in the middle of an interview: the dashboard offers "Finish your interview report".
- [ ] Pay, then close the tab before it returns: the credits still arrive (webhook).
- [ ] Delete an account that used its free interview, sign up again with the same email: verified, but 0 credits.
- [ ] Mute during a call: Karma stops hearing you; unmute: the conversation goes on.
- [ ] Do one full interview on an Android phone over mobile data, and one payment with a UPI app.
- [ ] The browser console shows no Content-Security-Policy errors during an interview and a payment.
- [ ] Buy a pack, then talk until the timer runs out (10 minutes; the free interview stops at 5): the browser ends the interview and shows the report. Gemini closes
      every Live connection after about 10 minutes (it sends `goAway` first); the browser treats that the same way.
      Also check whether Gemini cuts the session when the token expires (2 minutes after the limit): if not, a modified browser could
      keep talking on your key until Gemini's own limit.
- [ ] The interviewer still follows the resume and job description: the token locks only the model, and the
      system prompt is sent by the browser. If Karma ignores the resume, check `lockAdditionalFields` in
      `server/lib/gemini.js`.
- [ ] From another website's console, `fetch("<api>/api/auth/me")`: the browser blocks it (CORS).
- [ ] **Measure what one interview costs you.** Gemini Live bills every turn for the whole conversation so far (Google's
      Live API best-practices page), so a 10-minute interview costs much more than 10 x the per-minute rate. Run three
      credit interviews (about 3, 6 and 10 minutes) on a fresh key, read the cost in Google AI Studio / Cloud billing
      the next day, and set prices (`server/config/pricing.js`), `INTERVIEW_MAX_MINUTES` and
      `CREDIT_INTERVIEWS_PER_DAY` from it before taking real payments.

## 7. Running it day to day
- **Logs:** Railway logs. Every request is one line, `[http] METHOD /path STATUS 123ms` (no bodies, headers or query
  strings). Errors are logged as `[error] METHOD /path:` with the details; users only ever see a generic message.
- **Numbers:** make your own account an admin once,
  `UPDATE users SET is_admin = true WHERE lower(email) = lower('you@example.com');`, then
  `GET /api/admin/stats` with your session token shows sign-ups, active users, interviews (credit / own key / failed),
  analyses, revenue for 24 hours and 30 days, and unused credits.
- **Alerts (nobody is watching):** a free uptime monitor (UptimeRobot, Better Stack) on `GET /health` every 5 minutes;
  Railway notifications for crashes and failed deploys; Google Cloud budget alerts at 50/90/100% of your monthly
  Gemini budget; Razorpay's webhook-failure emails.
- **Payments to check, once a week:** orders still unpaid after an hour. Compare them with the Razorpay dashboard: an
  order paid there but `created` here means the webhook isn't arriving.
  ```sql
  SELECT order_id, amount_paise, created_at FROM payments
   WHERE status = 'created' AND created_at BETWEEN now() - interval '7 days' AND now() - interval '1 hour';
  ```
- **Spend:** watch Gemini billing against `creditInterviews24h` in the stats (interviews on your key).
  `CREDIT_INTERVIEWS_PER_DAY` (default 100) caps how many run on your key in any 24 hours; past it, users see
  "paused for now" and can still use their own key. Set it from your budget: limit = daily budget / cost of one
  interview (measure that in staging first, see the checklist).
  If costs run high, lower `INTERVIEW_MAX_MINUTES` or raise prices in `server/config/pricing.js`.
- **Give someone credits** (support, apologies): one transaction, so the ledger and the balance stay in step:
  ```sql
  BEGIN;
  UPDATE users SET credits = credits + 3, updated_at = now() WHERE lower(email) = lower('person@example.com')
    RETURNING id, credits;
  INSERT INTO credit_ledger (user_id, delta, reason, ref, balance_after)
    SELECT id, 3, 'admin', 'support-ticket-123', credits FROM users WHERE lower(email) = lower('person@example.com');
  COMMIT;
  ```
- **Changing the database:** add a new file `server/db/migrations/004_<what>.sql` (the next number). Never edit an applied migration:
  the server refuses to start if one changed.

## 8. Local development
1. Postgres: any local Postgres works. Without one running, the quickest is a throwaway cluster:
   `initdb -D server/.pgdata -U postgres --auth=trust && pg_ctl -D server/.pgdata -o "-p 5433" -l server/.pgdata/log start`,
   then `DATABASE_URL=postgresql://postgres@127.0.0.1:5433/postgres` in `server/.env` (`server/.pgdata/` is gitignored).
2. `cd server && cp .env.example .env`, fill in the keys, `npm install`, `npm run dev` (runs migrations, then the API).
3. `cd no-name && npm install && npm run dev`; `no-name/.env` needs `VITE_BE_URL=http://localhost:3000`.
4. Tests: `cd server && npm test` (starts its own throwaway Postgres; needs PostgreSQL's `initdb` and `pg_ctl` on PATH)
   and `cd no-name && npm test`.
