# PlaythingAI API contract

The server (`server/`, Express 5, ESM) and the frontend (`no-name/`, React + Vite) both follow this file. Base URL in
the frontend: `import.meta.env.VITE_BE_URL`. All bodies are JSON unless marked multipart.

## Conventions
- **Auth:** `Authorization: Bearer <token>`. The token comes from signup or login, is a random 32-byte value
  (base64url), lives 30 days, and is stored only as a SHA-256 hash on the server. The frontend keeps it in
  `localStorage` under `playthingai.token` and drops it on any 401.
- **Errors:** every error is `{ "success": false, "error": "<message a person can read>", "code": "<machine_code>" }`
  with a fitting HTTP status. 5xx messages never include internal details (stack, provider error text, SQL).
  Codes used: `validation_error` (400), `unauthorized` (401), `email_not_verified` (403), `forbidden` (403),
  `not_found` (404), `conflict` (409), `no_credits` (402), `no_gemini_key` (400), `invalid_gemini_key` (400),
  `payments_disabled` (503), `daily_limit_reached` (503), `rate_limited` (429), `interview_in_progress` (409), `server_error` (500).
- **User object** (returned by auth and account endpoints):
  `{ id, email, name, emailVerified, credits, hasGeminiKey, geminiKeyLast4, isAdmin, interviewMinutes, createdAt }`.
  `interviewMinutes` is `{ credit, byok }`: how long an interview may last in each mode (credit interviews are shorter
  until the user's first purchase).
- **Rate limits** (per IP unless noted): signup 20/hour; login 30 failed tries/15 min, and 10 per email; forgot-password
  10/hour, and 3/hour per email; resend-verification 3/hour per user; saving a Gemini key 10/hour per user; creating an
  order 20/hour per user; resume analyze 20/day per user; interview start 15/day per user; everything under `/api`
  1000/15 min (high, because a whole college can share one IP).

## Public
| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/health` | | `{ status: "ok" }` |
| GET | `/api/resume/jd-options` | | `{ success: true, options: [{ key, title }] }` |
| GET | `/api/billing/packs` | | `{ success: true, enabled, currency: "INR", razorpayKeyId, packs: [{ id, name, credits, amountPaise, perInterviewPaise, popular }] }` |
| POST | `/api/billing/webhook` | Razorpay event (raw body, `X-Razorpay-Signature`) | `200 { ok: true }`; 400 on a bad signature |

## Auth
| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/auth/signup` | `{ email, password, name? }` | `201 { success: true, user, token }`, sends the verification email |
| POST | `/api/auth/login` | `{ email, password }` | `{ success: true, user, token }` (same 401 message for an unknown email or a wrong password) |
| POST | `/api/auth/logout` | | `204` (revokes this session) |
| GET | `/api/auth/me` | | `{ success: true, user }` |
| POST | `/api/auth/verify-email` | `{ token }` | `{ success: true, user }`; the first verification grants `FREE_CREDITS_ON_VERIFY` (default 1) credit, once per inbox (lowercased, `+tag` dropped, Gmail dots ignored; only a hash is kept, and it outlives the account) |
| POST | `/api/auth/resend-verification` | | `204` |
| POST | `/api/auth/forgot-password` | `{ email }` | always `204` (never reveals whether the account exists) |
| POST | `/api/auth/reset-password` | `{ token, password }` | `204`, and every session of that user is revoked |

Passwords: 8 to 128 characters. Emails: trimmed, lower-cased, at most 254 characters.

## Account (auth)
| Method | Path | Body | Returns |
|---|---|---|---|
| PATCH | `/api/account` | `{ name }` | `{ success: true, user }` |
| POST | `/api/account/change-password` | `{ currentPassword, newPassword }` | `204`, other sessions revoked |
| PUT | `/api/account/gemini-key` | `{ apiKey }` | `{ success: true, user }` after the key is checked against Gemini; 400 `invalid_gemini_key` if Gemini rejects it |
| DELETE | `/api/account/gemini-key` | | `{ success: true, user }` |
| GET | `/api/account/export` | | the user's data as JSON (profile, analyses, interviews, payments, ledger) |
| DELETE | `/api/account` | `{ password }` | `204`; deletes the user and everything that cascades (payments stay, unlinked) |

## Billing (auth)
| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/billing/orders` | `{ packId }` | `{ success: true, orderId, amountPaise, currency, keyId, packId, credits, name, prefill: { email, name } }`; 503 `payments_disabled` when Razorpay isn't configured |
| POST | `/api/billing/verify` | `{ razorpay_order_id, razorpay_payment_id, razorpay_signature }` | `{ success: true, credits, user }`; idempotent |
| GET | `/api/billing/history` | | `{ success: true, payments: [{ id, packId, credits, amountPaise, status, createdAt, paidAt }], ledger: [{ delta, reason, balanceAfter, createdAt }] }` |

Packs (prices in paise, editable in `server/config/pricing.js`): `single` 1 interview Rs 10 (1000); `pack5` 5 for Rs 45
(4500, popular); `pack15` 15 for Rs 120 (12000).

## Resume (auth, email verified)
| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/resume/analyze` | multipart: `resume` (PDF/PNG/JPEG/WEBP, max 5 MB, checked by magic bytes) + `jd_key` or `jd_text` (80 to 10,000 chars) + `jd_title?` | the existing ATS response plus `analysisId` |
| GET | `/api/resume/analyses` | | `{ success: true, analyses: [{ id, jobTitle, atsScore, createdAt }] }` |
| GET | `/api/resume/analyses/:id` | | `{ success: true, analysis: { id, jobTitle, atsScore, result, createdAt } }` |

If the user has a Gemini key saved, resume parsing uses it; otherwise the server's key.

## Interviews (auth, email verified)
| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/interviews` | `{ analysisId, mode: "credit" \| "byok" }` | `201 { success: true, interviewId, token, model, expiresAt, maxMinutes, mode, user }` |
| POST | `/api/interviews/:id/complete` | `{ transcript: [{ role: "interviewer" \| "candidate", text }], durationSeconds }` | `{ success: true, interview }` with the evaluation |
| POST | `/api/interviews/:id/fail` | `{ reason? }` | `{ success: true, refunded, user }` |
| GET | `/api/interviews` | | `{ success: true, interviews: [{ id, jobTitle, mode, status, startedAt, endedAt, overallScore }] }` |
| GET | `/api/interviews/:id` | | `{ success: true, interview: { id, jobTitle, mode, status, startedAt, endedAt, durationSeconds, transcript, evaluation, overallScore } }` |

Rules for `POST /api/interviews`:
- `mode: "credit"` spends 1 credit in the same transaction that creates the interview; 402 `no_credits` when the
  balance is 0.
- `mode: "byok"` needs a saved Gemini key (400 `no_gemini_key`); it spends nothing.
- 503 `daily_limit_reached` (nothing spent) when `CREDIT_INTERVIEWS_PER_DAY` credit interviews (default 100, 0 = no limit,
  across all users) started in the last 24 hours. Own-key interviews aren't limited by it.
- 409 `interview_in_progress` when the user already has a `started` interview less than `INTERVIEW_MAX_MINUTES` + 5
  minutes old.
- `maxMinutes` is `INTERVIEW_MAX_MINUTES` (default 10, allowed 3 to 14), or `FREE_TRIAL_MAX_MINUTES` (default 5) for a
  credit interview of a user who has never paid.
- The token is a Gemini Live ephemeral token: 1 use, new sessions only within 60 s, expires after `maxMinutes` + 2 minutes, locked to the Live model. Minted with the user's key for `byok`, the server's key otherwise.

`POST /api/interviews/:id/fail` refunds the credit once, only for a `credit` interview still `started`, within 90
seconds of its start, with no transcript saved, and at most once per user per 7 days (the server can't see the Live
session, so "fail" must not become a way to get free interviews). When no token could be made, `POST /api/interviews`
returns the credit itself, and that doesn't use up the weekly refund. `complete` also works on an `abandoned`
interview (a reload mid-call, submitted later) and accepts at most 400 transcript entries of at most 4,000 characters
each; the evaluation runs on the server (Cerebras), and `overallScore` is the mean of the five scores.

The old endpoints `/api/session/gemini-token` and `/api/interview/evaluate` are removed: they let anyone mint tokens
on the server's Gemini key and run evaluations for free.

## Admin (auth, `users.is_admin`)
| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/admin/stats` | | `{ success: true, stats: { usersTotal, usersVerified, signups24h, active24h, interviews24h, creditInterviews24h, byokInterviews24h, failedInterviews24h, analyses24h, revenuePaise24h, revenuePaise30d, creditsOutstanding } }` |

403 `forbidden` for everyone else. There is no admin sign-up: set the flag with SQL (see DEPLOY.md, "Running it day to
day").
