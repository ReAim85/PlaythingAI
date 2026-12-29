// Housekeeping that keeps the database small and tidy. server.js runs it at start and every 6 hours.
import { query } from "../db/index.js";
import { config } from "../config.js";

export async function runCleanup() {
  const sessions = await query("DELETE FROM sessions WHERE expires_at < now()");
  // Email links are kept a week after they expire or are used (useful when someone asks why a link failed).
  const tokens = await query(
    `DELETE FROM email_tokens
      WHERE expires_at < now() - interval '7 days' OR used_at < now() - interval '7 days'`,
  );
  // An interview still 'started' long after its token expired was closed without finishing.
  const interviews = await query(
    `UPDATE interviews SET status = 'abandoned', ended_at = COALESCE(ended_at, now())
      WHERE status = 'started' AND started_at < now() - make_interval(mins => $1)`,
    [config.interviewMaxMinutes + 5],
  );
  return { sessions: sessions.rowCount, emailTokens: tokens.rowCount, interviews: interviews.rowCount };
}

export function scheduleCleanup(everyMs = 6 * 60 * 60 * 1000) {
  const run = () =>
    runCleanup()
      .then((r) => {
        if (r.sessions || r.emailTokens || r.interviews) console.log("[cleanup]", JSON.stringify(r));
      })
      .catch((err) => console.error("[cleanup] failed:", err.message));
  run();
  const timer = setInterval(run, everyMs);
  timer.unref();
  return timer;
}
