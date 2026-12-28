# PlaythingAI frontend

React 19, Vite, Chakra UI v2 and react-router. It talks to the API in `../server`; the contract is
`../docs/product/API.md`.

- **Environment:** `VITE_BE_URL` is the API origin (for example `https://your-api.up.railway.app`, no trailing slash);
  `VITE_SUPPORT_EMAIL` is shown on the contact and legal pages.
- **Scripts:** `npm run dev`, `npm run build`, `npm run lint`, `npm test` (vitest in jsdom, offline: fetch is mocked).
- **Before going live:** replace the `[placeholders]` in `src/lib/business.js` (business name, address, phone, city,
  grievance officer). The legal pages highlight them until you do.

## Deploying on Vercel: the Content-Security-Policy

`vercel.json` adds the SPA fallback and the security headers. It is plain JSON (no comments allowed), so the notes live here:

- `connect-src` allows the API only on `https://*.up.railway.app`. **If the API moves to a custom domain, add that origin
  to `connect-src`** (for example `connect-src 'self' https://api.example.com wss://generativelanguage.googleapis.com ...`),
  otherwise the browser blocks every API call. Keep the Gemini (`generativelanguage.googleapis.com`, https and wss) and
  Razorpay (`api.razorpay.com`, `lumberjack.razorpay.com`) entries.
- The audio worklet (`/recorder-worklet.js`) is loaded under `script-src 'self'`; Razorpay Checkout needs
  `script-src https://checkout.razorpay.com` and `frame-src https://api.razorpay.com https://checkout.razorpay.com`.
- If the browser console reports a CSP violation (for example from Razorpay Checkout), add the domain it names to the
  directive it names. If Razorpay keeps adding hosts, `https://*.razorpay.com` in `script-src`, `connect-src` and
  `frame-src` is the broader fallback.

# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) (or [oxc](https://oxc.rs) when used in [rolldown-vite](https://vite.dev/guide/rolldown)) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## React Compiler

The React Compiler is currently not compatible with SWC. See [this issue](https://github.com/vitejs/vite-plugin-react/issues/428) for tracking the progress.

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.
