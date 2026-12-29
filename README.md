# Plaything.AI — AI-Powered Interview Preparation Platform

![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)
![Chakra UI](https://img.shields.io/badge/Chakra_UI-2-319795?style=flat-square&logo=chakraui&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%2B-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-yellow?style=flat-square)

---

## Description

**Plaything.AI** is a full-stack, multi-agent interview preparation platform. It takes a candidate from raw resume upload through to a scored, post-interview evaluation report — entirely driven by AI.

The problem it solves: most interview prep tools give you generic questions from a static bank. Plaything.AI reads *your* resume, scores it against a real job description using ATS logic, identifies the exact gaps recruiters would flag, and then deploys a live AI voice interviewer (Karma) who probes those specific weaknesses. The result is a personalised, end-to-end pipeline that mirrors what actually happens when a recruiter and hiring manager review your application.

> *"Resume to interview to insights — one intelligent pipeline."*

## How it works

```
Resume upload (PDF or image, checked by content, never written to disk)
        |
[Parser]     Gemini Flash Lite reads the resume into structured JSON (your own Gemini key if you saved one)
        |
[ATS score]  Heuristic score + Cerebras check: 100 points; below 65 a fixer suggests improvements
        |
[Interview]  Gemini Live voice interview with "Karma": the browser connects straight to Gemini with a short-lived,
             single-use token from the server (1 credit, or free with your own key), max 10 minutes (5 for the free one)
        |
[Report]     The transcript is scored on the server (Cerebras) on 5 dimensions; saved to your history
```

It's a product, not just a demo: accounts with email verification, one free interview after verifying, credit packs
paid through Razorpay (about Rs 10 an interview), bring-your-own Gemini key for free interviews, and a history of past
reports. See [docs/product/PLAN.md](docs/product/PLAN.md) for the full picture.

## Tech stack

| Layer | Technology |
|---|---|
| Website | React 19, Vite 8, Chakra UI v2, Tailwind v4, react-router (Vercel) |
| API | Node.js 20+, Express 5 (ESM), zod validation, helmet, rate limits (Railway) |
| Database | PostgreSQL, plain SQL migrations with checksums (`server/db/migrations/`) |
| Resume parsing | Gemini (`GEMINI_PARSE_MODEL`) |
| ATS check, fixer, interview report | Cerebras |
| Live interview | Gemini Live (`GEMINI_LIVE_MODEL`), ephemeral tokens |
| Payments | Razorpay (Orders API, Checkout, webhook) |
| Email | Resend (verification, password reset) |

## Security, in short
- Passwords hashed with scrypt; sessions are random tokens stored only as SHA-256 hashes; email and reset links too.
- Your Gemini key is checked, encrypted with AES-256-GCM, and never sent back (only its last 4 characters).
- Gemini Live tokens are minted per interview, for logged-in users only, single-use, model-locked and time-limited:
  nobody can run interviews on the server's key without paying.
- CORS allowlist, security headers (helmet on the API, a strict CSP on the website), rate limits on everything that
  touches passwords or costs money, uploads checked by their bytes, generic error messages (details only in logs).
- Credits change only through one ledger function: a payment or refund can never be counted twice.

## Run it locally

Prerequisites: Node.js 20+, PostgreSQL (server binaries on PATH), a Gemini key and a Cerebras key.

```bash
git clone https://github.com/ReAim85/PlaythingAI.git
cd PlaythingAI

# API
cd server
cp .env.example .env        # fill in DATABASE_URL, GEMINI_API_KEY, CEREBRAS_API_KEY, ENCRYPTION_KEY
npm install
npm run dev                 # applies the migrations, then serves on http://localhost:3000

# Website (another terminal)
cd no-name
echo "VITE_BE_URL=http://localhost:3000" > .env
npm install
npm run dev                 # http://localhost:5173
```

No Postgres running? A throwaway local one: see [docs/product/DEPLOY.md](docs/product/DEPLOY.md#8-local-development).
Without Resend set up, verification and reset links are printed in the API's log (development only).

Tests: `cd server && npm test` (starts its own temporary Postgres) and `cd no-name && npm test`.

## Deploying

Step by step for Railway (API + Postgres), Vercel (website), Razorpay and Resend, with a staging checklist:
[docs/product/DEPLOY.md](docs/product/DEPLOY.md). The API contract is in [docs/product/API.md](docs/product/API.md).

## Project structure

```
server/
  app.js, server.js        Express app (security middleware, routes, errors); server.js migrates then listens
  config.js                every environment setting, checked at startup
  config/pricing.js        credit packs and prices (paise)
  db/                      Postgres pool, migration runner, migrations/*.sql
  routes/                  auth, account, geminiKey, billing, resume, interviews, admin (stats)
  lib/                     credits ledger, passwords, tokens, crypto, email, rate limits, Gemini, Cerebras, Razorpay
  utils/                   resume parsing orchestration, ATS scorer and fixer, predefined job descriptions
  test/                    vitest + supertest against a throwaway Postgres
no-name/                   the website (React + Vite)
docs/product/              plan, API contract, deploy guide, review
```

## Environment variables

Every server setting, with what it does and which ones production requires, is in
[server/.env.example](server/.env.example). The website needs `VITE_BE_URL` (the API's URL) and optionally
`VITE_SUPPORT_EMAIL`, and `VITE_PAYMENTS_ENABLED=true` to show pricing and billing (hidden by default). No API key ever goes into the website's environment.

---

## Master demo (pull request checker)

This repo is the showcase for [Master](https://github.com/ReAim85/Master), our pull request checker. It runs as
Chainguard Checks on every PR (`.chainguard/ci/`, code in `tools/crosscheck/`, tickets in `tickets/`) and checks each
PR against its ticket and against every other open PR.

The PRs below are **planted on purpose** for the demo (label "planted for demo"):

| PR | Ticket | Planted problem | What Master reports |
|---|---|---|---|
| [#1](https://github.com/ReAim85/PlaythingAI/pull/1) | PLAY-5 | Does 2 of the ticket's 3 acceptance criteria | Ticket check fails, then passes after the push that adds the third |
| [#2](https://github.com/ReAim85/PlaythingAI/pull/2) | PLAY-6 | Copies the old ATS scorer back over the PLAY-3 fix | "This brings back the bug fixed in PLAY-3" |
| [#3](https://github.com/ReAim85/PlaythingAI/pull/3) | PLAY-7 | A refactor that drops the PLAY-4 job description check | "This removes the feature added in PLAY-4" |
| [#4](https://github.com/ReAim85/PlaythingAI/pull/4) | PLAY-8 | Rewrites the resume parse block | Conflicts with #6 |
| [#5](https://github.com/ReAim85/PlaythingAI/pull/5) | PLAY-9 | Built on top of #4 and rewrites its lines | "Merge #4 first", and "This removes code that #4 adds" |
| [#6](https://github.com/ReAim85/PlaythingAI/pull/6) | PLAY-10 | Edits the same lines as #4 differently | Conflicts with #4 and #5 |

## Contributing

Contributions are welcome. To get started:

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/your-feature-name`
3. Make your changes and commit: `git commit -m "feat: add your feature"`
4. Push to your fork: `git push origin feature/your-feature-name`
5. Open a pull request against `main`

### Guidelines

- Follow the existing ESM module pattern on the backend
- Keep React components single-file — CSS-in-Chakra, no separate style files
- All new AI prompts should be in the relevant service file (`resumeConfig.js`, `atsFixer.js`, etc.), not inline in controllers
- Test your changes against at least one real resume before submitting

For bugs or feature requests, open an issue with a clear description and steps to reproduce.

---

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.

You are free to use, copy, modify, merge, publish, distribute, and sublicense this code. See [choosealicense.com](https://choosealicense.com/licenses/mit/) for a plain-language explanation.

---

## Credits & Acknowledgments

 Vishal Jha | Full-stack development, AI pipeline architecture |

**Powered by**

- [Google Gemini](https://ai.google.dev) — resume vision parsing and live audio interview
- [Cerebras Cloud](https://cloud.cerebras.ai) — ATS scoring, improvement generation, and interview evaluation
- [Chakra UI](https://chakra-ui.com) — component library
- [PptxGenJS](https://gitbrent.github.io/PptxGenJS/) — presentation generation