# Plan review: PlaythingAI demo to product

Reviewed on 29 Dec 2026 (01:23-02:10 IST) with `/autoplan`: CEO/scope, then design/UX, then engineering. Each phase had two
independent outside voices, a fresh Claude reviewer and Codex (`gpt-5.6-luna`; the configured `gpt-5.6-terra` isn't
available on this account). Inputs: `PLAN.md`, `API.md`, `001_init.sql`, the code on the `product` branch, including the
agents' uncommitted work, and Google's own Gemini docs for prices and limits.

The owner was asleep, so every question the skill would normally ask was decided here, using the owner's stated
preferences. No code was changed, nothing was run or committed. The accepted changes are at the end of `PLAN.md` under
"## Review changes" (MUST = before launch, LATER = after). The full record (registries, diagrams, test coverage map,
50-row decision log) is in `~/.gstack/projects/ReAim85-PlaythingAI/product-autoplan-review-20261229.md`, and the
test plan sits next to it.

## The short version
1. **Rs 10 for a 20-minute interview loses money on every interview.** Gemini Live bills every turn for the whole
   conversation so far, and the browser streams the mic the entire time. A 20-minute session also gets cut off at
   15 minutes unless context compression is turned on.
2. **Two ways to get free interviews on the owner's key.** `/fail` refunds are trusted from the browser (3 a day, so
   one bought credit can be reused for 3 free sessions a day). The free credit is per account, so deleting the account
   and signing up again, or using Gmail aliases, gets another one.
3. **The browser can waste a credit and lose a finished interview.** The mic is requested only after the paid session
   is live. If the call drops, the transcript, which lives only in memory, is lost.
4. **`no-name/vercel.json` doesn't exist** (DEPLOY.md says it does). Without it, the links in verification and reset
   emails return 404 on Vercel, and there is no CSP protecting the token kept in localStorage.
5. **Launch prerequisites that block everything:** a verified email domain for Resend (no verified email means no
   analysis and no interview), production not deploying from `main` (which carries the deliberately buggy demo PRs),
   and Razorpay set to capture payments automatically.

The server work is in good shape: the credit ledger, migrations, webhook/verify race, upload checks and error handling
are solid and well tested. Most of the risk is in the economics and the browser side of the interview.

### Cost of one interview (estimate)
| Length | Gemini Live cost | Against a Rs 10 credit (Rs 8 to 10 after packs) |
|---|---|---|
| 5 min | about Rs 11 | roughly break-even |
| 10 min | about Rs 25 to 35 | loses Rs 15 to 25 |
| 20 min | over Rs 100 (and cut at 15 min without compression) | loses Rs 90+ |

How these were estimated: `gemini-3.1-flash-live-preview` charges $0.005/min for audio in and $0.018/min for audio out,
plus "per turn for all tokens present in the session context window". Other inputs: about 25 audio tokens per
second; the mic streamed the whole time; Karma speaking about 30% of the time; roughly one model turn a minute; Rs 89
to the dollar. Not included: parsing, Cerebras, and Razorpay's ~2.4% fee. Not known: whether repeated context gets a
cache discount. That's why measuring cost on staging is a MUST before turning on live payments.

## CEO / scope view
| # | Finding | Decision |
|---|---|---|
| C1 | The price premise is false (see the cost table): Rs 10 can't pay for a 20-minute Live session | **Accept**: keep the Rs 10 price; default cap 10 min (3 to 14 allowed); token expires at cap + 2; daily limit on interviews run on the owner's key; free trial 5 min. Measure 3 full staging sessions in Google Cloud billing before live Razorpay keys. If a credit costs more than Rs 8, shrink the cap (fallback 5 min) or change `pricing.js`. Why: keeps the owner's price and protects the wallet |
| C2 | The 20-minute cap is over Gemini Live's 15-minute limit for audio-only sessions without compression | **Accept**: the config refuses caps above 14 |
| C3 | "A credit comes back if the session never connected" can't be known by the server; `/fail` trusts the browser | **Accept**: 1 refund per user per 7 days; the plan's wording is fixed |
| C4 | The free credit can be farmed (delete and re-sign-up, Gmail dots and +tags) | **Accept**: a claims table keyed on a hash of the normalized email, kept after deletion |
| C5 | Both outside voices say cut BYOK (it eats revenue and means holding users' keys) | **Reject the cut**: the owner asked for BYOK, and at real Live prices it's the sustainable option for heavy users. Revisit after 30 days of data |
| C6 | No evidence yet that people will pay; the plan builds infrastructure first | **Accept a cheap fix**: a daily-numbers SQL in DEPLOY.md (signups to paid). **Defer** the college/placement-cell idea |
| C7 | Production deploys from `main`, which holds the planted-bug Master demo PRs | **Accept**: production branch becomes `product` (or `prod`) on Vercel and Railway |
| C8 | Meant to run "without the owner watching", but there are no alerts | **Accept**: uptime monitor, Railway crash alerts, Google Cloud budget alerts, Razorpay webhook-failure emails |
| C9 | Minors: India's DPDP Act needs parental consent; Gemini's terms don't allow apps aimed at under-18s | **Accept**: an "I'm 18 or older" checkbox at signup |
| C10 | Bank clerk recruitment has no interview round | **Accept** a copy fix (say "Bank PO"). **Defer** a PO panel mode in Hindi/English |
| C11 | Google sign-in instead of passwords (Claude voice) | **Defer**: the plan keeps it out of v1, and passwords are already built and tested |
| C12 | A text-first coach (Codex), or a cheaper speech-to-text, text model, text-to-speech pipeline | **Reject** text-first: voice is the product. **Defer** the cheaper pipeline as the real fix if measured cost stays above the price |

## Design / UX view
| # | Finding | Decision |
|---|---|---|
| D1 | The credit is spent before the user is ready: mic permission comes after the paid session is live (`useGeminiLive.js`, `onopen`) | **Accept**: a "Get ready" screen with a mic test, the cost line and the cap, shown before `POST /api/interviews` |
| D2 | A dropped or refreshed call loses the transcript (`onclose` just goes idle; pressing Start wipes it) | **Accept**: save to localStorage every turn; auto-complete on a drop; offer "finish your report" after a reload; resubmit after logging back in |
| D3 | The timer counts up, the cap cuts people off mid-answer, and the mute button does nothing | **Accept**: count down from `maxMinutes`, warn at 2 minutes, end automatically; make mute really stop the audio |
| D4 | No "report pending" or "scoring failed" state | **Accept**: show progress, then "Saved, couldn't score yet" with Retry; history shows pending/failed |
| D5 | Payment states are missing (on phones, switching to the UPI app often reloads the tab) | **Accept**: "Payment received, credits arriving" while polling `/me`; never show "failed" after a success |
| D6 | The email wall comes before any value | **Accept** an inbox screen (Open Gmail, Resend with cooldown, re-check when the tab regains focus). **Reject** letting people analyze before verifying (protects the owner's key) |
| D7 | Start errors (402/403/409/503) lead nowhere | **Accept**: each goes to Billing, the inbox screen, "finish or end" the running interview, or "use your own key / try tomorrow" |
| D8 | Colours don't render: 65 uses of `amber.*`/`gray.950`, which Chakra v2 lacks, and no theme is passed | **Accept**: `extendTheme` in `main.jsx`; check it on the preview |
| D9 | The interviewer is "Alex" in the docs and evaluation prompt but "Karma" in the UI | **Accept**: Karma everywhere |
| D10 | Users are mostly on phones; the interview screen is desktop-shaped | **Accept**: one column with a call bar fixed to the bottom, and a "coding works best with a keyboard" note. **Defer** the full accessibility pass |
| D11 | The landing page talks to engineers ("3 AI agents", Cerebras) and says 10 MB, while the API allows 5 MB | **Accept**: show the job, the price and the audience in the first screen |
| D12 | Practice-again button, PDF export, score trend | **Defer** until after launch |

## Engineering view
| # | Finding | Decision |
|---|---|---|
| E1 | `no-name/vercel.json` is missing: email links 404 and there's no CSP | **Accept** (MUST, near the top) |
| E2 | The frontend still calls the removed `/api/session/gemini-token` and hard-codes the Live model | **Accept**: use `token`, `model` and `maxMinutes` from `POST /api/interviews` |
| E3 | Cost guards are missing in `config.js`, `lib/gemini.js` and `routes/interviews.js` | **Accept** (see C1) |
| E4 | The `/fail` refund loop (`routes/interviews.js`, 90 s window, 3 a day) | **Accept**: 1 per 7 days |
| E5 | Schema changes: `001_init.sql` has only touched throwaway test databases | **Accept the rule**: put the claims table and the index in 001 now; after the first staging deploy, add `002_*.sql` instead |
| E6 | `/verify` credits on the signature alone; if capture were manual, an authorized payment could later be auto-refunded | **Accept** the ops fix (automatic capture). **Defer** a server-side order check |
| E7 | Resend without a verified domain blocks the whole product | **Accept** as a launch prerequisite; watch the free plan's daily limit |
| E8 | API.md and PLAN.md no longer match the code (rate limits, refund rule, a promised refund sweeper that doesn't exist) | **Accept**: sync the docs |
| E9 | Already handled in code (checked, no action): timeouts on every provider call; no network calls inside transactions; a user-row lock for both modes; transcript saved before scoring, with retry; the webhook answers 200 for unknown orders; purchases keyed on `order_id`; `lockAdditionalFields: []` so the browser's prompt still applies; magic-byte, in-memory uploads; CORS allowlist; `trust proxy` = 1 | **No change** |
| E10 | Codex: refund "never connected" interviews using a heartbeat | **Reject**: a heartbeat comes from the browser, so a cheater just stops sending it. Fix the plan's wording instead |
| E11 | Codex: someone can submit a made-up transcript | **Reject for v1**: it only fools their own report, and cost is bounded by starts. Revisit before selling reports to colleges |
| E12 | Codex: concurrent `/complete` calls pay Cerebras twice; a small crash window between spending and minting; in-memory rate limits; unbounded LLM output stored | **Defer**: all low impact and listed as LATER |
| E13 | Tests: the server suite is broad; the gaps are the new review features and every frontend flow (the old frontend tests target removed endpoints) | **Accept**: tests ship with each MUST, plus additions to the staging checklist. **Defer** cross-user complete/fail tests, a deleted-user webhook test and an evaluator eval set |
| E14 | Saved Gemini keys aren't tied to their owner inside the ciphertext (AES-GCM additional data); no `key_version` | **Defer**: low threat, cheapest to add before any key is saved |
| E15 | `no-name/src/hooks/useGeminiLive1.js` (311 lines) looks unused | **Mention only** (owner rule: don't delete what we didn't write) |

## Decisions made for you
**User challenges** (both outside voices wanted to change something you asked for; your direction was kept):
- **BYOK stays.** Their concern: it cannibalizes paid credits and means holding users' keys. If we're wrong, the cost is
  lost revenue from technical users, which shows up in the daily numbers.
- **Rs 10 stays, but the interview length follows the measured cost, and live payments wait for that measurement.**
  This is a feasibility risk, not a preference: at a 20-minute cap every paid interview loses money. If you'd rather
  keep long interviews, the price has to rise to roughly Rs 30 to 40 for 10 minutes.

**Taste calls** (11, unusually many; the reasons are in the full record):
1. Ship the plan plus cost guards, rather than a BYOK-only launch with no payments.
2. Default cap of 10 minutes for the staging measurement, with 5 minutes as the fallback.
3. Free trial capped at 5 minutes for users who have never paid.
4. Refunds for dropped calls limited to 1 per 7 days (rather than 3 a day, or a separate token endpoint).
5. Google sign-in deferred.
6. The interviewer is called Karma.
7. No resume analysis before the email is verified.
8. Keep the current spend-then-mint order (it's explicit and tested) rather than reordering it.
9. No heartbeat-based refunds.
10. Full lock of the Live config and a server-built prompt deferred.
11. Razorpay automatic capture as a settings change rather than server code.

## Outside voices
| Phase | Claude reviewer | Codex | Agreement |
|---|---|---|---|
| CEO | 10 findings | 10 findings | 6/6 dimensions agree (premises, problem, scope, alternatives, competition, 6-month view all flagged) |
| Design | 11 findings | 9 concerns | 6/7 agree (accessibility raised by Codex only) |
| Eng | 10 findings (5 already handled in code) | 6 findings | 5/6 agree; 3 Codex mechanisms decided against (E10 to E12) |

Concerns flagged independently in more than one phase: Live cost against Rs 10, dropped calls and lost transcripts,
refunds and consumption trusted from the browser, free-credit farming, and phones as the main device.

## Deferred (bigger than an hour, not in "Review changes")
Cheaper voice pipeline (speech-to-text, text model, text-to-speech) if Live stays above the price; college bulk credits
with join codes; Google sign-in; Bank PO panel mode in Hindi/English; a server-built prompt with a fully locked Live
config; a design system (`/design-consultation`, then `/design-review` on the preview).

## What this review did not do
No code edits (agents A, B and C own `server/` and `no-name/`); no app, browser or test runs; no commits; no TODOS.md or
CLAUDE.md created (deferred items are listed here); no visual mockups (no browser allowed, and no one awake to choose
between them).
