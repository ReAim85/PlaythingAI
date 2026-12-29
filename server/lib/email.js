// Account emails (confirm the address, reset the password), sent through Resend's HTTP API.
// Without RESEND_API_KEY nothing is sent: development logs the email (it holds the link), production logs only a
// warning (never a link), and tests collect it in `outbox`.
import { config } from "../config.js";

// Emails "sent" in tests, oldest first. Tests read the links from here.
export const outbox = [];

// Throws when Resend refuses the email; callers catch and log it, so the request itself still succeeds.
export async function sendEmail({ to, subject, text, html }) {
  if (config.email.resendApiKey) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${config.email.resendApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: config.email.from, to, subject, text, html }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      throw new Error(`Resend answered ${res.status}: ${detail}`);
    }
    return;
  }
  if (config.isTest) outbox.push({ to, subject, text, html });
  else if (config.isProd) console.warn("email not sent: RESEND_API_KEY missing");
  else console.log(`[email] to ${to}: ${subject}\n\n${text}`);
}

// The emails greet no one by name on purpose: anyone can sign up with someone else's address, so nothing the person
// signing up typed should reach that inbox.
export function verifyEmail(user, token) {
  const n = config.freeCreditsOnVerify;
  const gift = n === 1 ? "a free practice interview" : `${n} free practice interviews`;
  const bonus = n > 0 ? ` Once it's confirmed, you get ${gift}.` : "";
  return compose(
    user.email,
    "Confirm your email for PlaythingAI",
    `Welcome to PlaythingAI! Please confirm your email address by opening this link.${bonus}`,
    `${config.appUrl}/verify-email?token=${encodeURIComponent(token)}`,
    "The link works for 24 hours. If you didn't sign up for PlaythingAI, you can ignore this email.",
  );
}

export function resetEmail(user, token) {
  return compose(
    user.email,
    "Reset your PlaythingAI password",
    "Someone (hopefully you) asked to reset the password of your PlaythingAI account. " +
      "Open this link to choose a new one.",
    `${config.appUrl}/reset-password?token=${encodeURIComponent(token)}`,
    "The link works for 1 hour and only once. " +
      "If you didn't ask for this, ignore this email: your password stays the same.",
  );
}

const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The same words as plain text and as simple HTML with a clickable link.
function compose(to, subject, intro, link, outro) {
  const text = `Hi,\n\n${intro}\n\n${link}\n\n${outro}\n\nPlaythingAI\n`;
  const html = [
    "<p>Hi,</p>",
    `<p>${escapeHtml(intro)}</p>`,
    `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`,
    `<p>${escapeHtml(outro)}</p>`,
    "<p>PlaythingAI</p>",
  ].join("\n");
  return { to, subject, text, html };
}
