// Practice interviews (docs/product/API.md, "Interviews"). Starting one creates the row, spends the credit (or uses
// the user's own Gemini key) and mints a one-use Gemini Live token; completing it saves the transcript and scores it
// on the server (Cerebras). Credits only move through changeCredits, and every refund is keyed on the interview id,
// so an interview is refunded at most once.
import { Router } from "express";
import { z } from "zod";
import { config } from "../config.js";
import { query, tx } from "../db/index.js";
import { cerebrasChat } from "../lib/cerebras.js";
import { changeCredits } from "../lib/credits.js";
import { decryptSecret } from "../lib/crypto.js";
import { AppError, badRequest, conflict, notFound, paymentRequired, unavailable, validate } from "../lib/errors.js";
import { createLiveToken } from "../lib/gemini.js";
import { limiter } from "../lib/rateLimits.js";
import { loadPublicUser } from "../lib/users.js";
import { requireAuth, requireVerified } from "../middleware/auth.js";

const router = Router();
router.use(requireAuth, requireVerified);

// A credit comes back on /fail only this soon after the start: a session that never connects fails within seconds.
// Short on purpose: a long window would let someone talk for a few minutes, call /fail and get the credit back.
const REFUND_WINDOW_SECONDS = 90;
// And only one /fail refund per user in this many days. The server can't see the Live session, so a modified browser
// could call /fail and keep talking until the token expires.
const FAIL_REFUND_DAYS = 7;

const interviewNotFound = () => notFound("We couldn't find that interview.");

function interviewIdFrom(req) {
  if (!z.uuid().safeParse(req.params.id).success) throw interviewNotFound();
  return req.params.id;
}

const detail = (row) => ({
  id: row.id,
  jobTitle: row.job_title,
  mode: row.mode,
  status: row.status,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  durationSeconds: row.duration_seconds,
  transcript: row.transcript,
  evaluation: row.evaluation,
  overallScore: row.overall_score,
});

const startSchema = z.object({ analysisId: z.uuid(), mode: z.enum(["credit", "byok"]) });

router.post(
  "/",
  limiter({
    name: "interview-start",
    windowMs: 24 * 60 * 60 * 1000,
    limit: 15,
    by: "user",
    message: "You've started 15 interviews today. Please try again tomorrow.",
  }),
  async (req, res) => {
    const { analysisId, mode } = validate(startSchema, req.body);
    const userId = req.user.id;

    const { rows: analyses } = await query("SELECT job_title FROM resume_analyses WHERE id = $1 AND user_id = $2", [
      analysisId,
      userId,
    ]);
    if (!analyses[0]) throw notFound("We couldn't find that resume analysis.");

    const { interviewId, apiKey, maxMinutes } = await tx(async (client) => {
      // Lock the user's row so two starts at the same moment run one after the other.
      await client.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [userId]);
      // A 'started' interview older than the longest possible session (the token is dead by then) was abandoned.
      await client.query(
        `UPDATE interviews SET status = 'abandoned', ended_at = COALESCE(ended_at, now())
          WHERE user_id = $1 AND status = 'started' AND started_at <= now() - make_interval(mins => $2)`,
        [userId, config.interviewMaxMinutes + 5],
      );
      const { rows: running } = await client.query(
        "SELECT 1 FROM interviews WHERE user_id = $1 AND status = 'started' LIMIT 1",
        [userId],
      );
      if (running[0]) {
        throw conflict("You already have an interview in progress. Finish it, or wait a few minutes.", "interview_in_progress");
      }

      let key = config.gemini.apiKey;
      if (mode === "byok") {
        const { rows } = await client.query(
          `UPDATE user_api_keys SET last_used_at = now()
            WHERE user_id = $1 AND provider = 'gemini'
            RETURNING ciphertext, iv, auth_tag`,
          [userId],
        );
        if (!rows[0]) throw badRequest("Add your Gemini API key in Settings first.", "no_gemini_key");
        try {
          key = decryptSecret({ ciphertext: rows[0].ciphertext, iv: rows[0].iv, authTag: rows[0].auth_tag });
        } catch {
          throw badRequest("Your saved Gemini key can't be read any more. Please enter it again in Settings.", "no_gemini_key");
        }
      }

      // Caps the server's daily Gemini bill. Interviews that never got a token cost nothing, so they don't count.
      // Starts at the same moment can overshoot it by one or two; that's fine.
      if (mode === "credit" && config.creditInterviewsPerDay > 0) {
        const { rows: today } = await client.query(
          `SELECT count(*)::int AS n FROM interviews
            WHERE mode = 'credit' AND (NOT credit_refunded OR fail_refund) AND started_at > now() - interval '24 hours'`,
        );
        if (today[0].n >= config.creditInterviewsPerDay) {
          throw unavailable(
            "Interviews on credits are paused for now: we've reached today's limit. Your credits are safe. You can still practice with your own Gemini key (Settings), or try again later.",
            "daily_limit_reached",
          );
        }
      }

      const { rows } = await client.query(
        "INSERT INTO interviews (user_id, analysis_id, mode, job_title) VALUES ($1, $2, $3, $4) RETURNING id",
        [userId, analysisId, mode, analyses[0].job_title],
      );
      if (mode === "credit") {
        const spent = await changeCredits(client, userId, -1, "interview", rows[0].id);
        if (spent.insufficient) throw paymentRequired(); // rolls back the interview row too
      }
      let minutes = config.interviewMaxMinutes;
      if (mode === "credit") {
        const { rows: paid } = await client.query("SELECT 1 FROM payments WHERE user_id = $1 AND status = 'paid' LIMIT 1", [userId]);
        if (!paid[0]) minutes = config.freeTrialMaxMinutes;
      }
      return { interviewId: rows[0].id, apiKey: key, maxMinutes: minutes };
    });

    let live;
    try {
      live = await createLiveToken({ apiKey, model: config.gemini.liveModel, maxMinutes });
    } catch (err) {
      const message = String(err?.message ?? err);
      console.error(`[interviews] couldn't mint a Live token for ${interviewId} (${mode}):`, apiKey ? message.split(apiKey).join("[key]") : message);
      await tx(async (client) => {
        if (mode === "credit") await changeCredits(client, userId, 1, "refund", interviewId);
        await client.query("UPDATE interviews SET status = 'failed', ended_at = now(), credit_refunded = $2 WHERE id = $1", [
          interviewId,
          mode === "credit",
        ]);
      });
      throw new AppError(
        502,
        "server_error",
        mode === "credit"
          ? "Couldn't start the interview. Your credit was returned."
          : "Couldn't start the interview with your Gemini key. Check the key in Settings and try again.",
      );
    }

    res.status(201).json({
      success: true,
      interviewId,
      token: live.token,
      model: config.gemini.liveModel,
      expiresAt: live.expiresAt,
      maxMinutes,
      mode,
      user: await loadPublicUser(userId),
    });
  },
);

const SCORE_KEYS = ["technical_knowledge", "jd_relevance", "domain_expertise", "soft_skills", "accomplishments"];
const HIRING_SIGNALS = ["strong_yes", "yes", "maybe", "no", "strong_no"];
// Far longer than any interview; keeps an oversized transcript from being sent to Cerebras.
const MAX_PROMPT_TRANSCRIPT_CHARS = 100_000;

const EVALUATION_SYSTEM_PROMPT = `You are an expert hiring manager and interview evaluator.
You assess interview transcripts objectively and return ONLY valid JSON. No markdown, no backticks.`;

// The model's reply as an object: plain JSON, JSON in a code fence, or JSON with words around it.
function extractJson(raw) {
  const text = String(raw)
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end <= start) throw new Error("The evaluation is not JSON");
    return JSON.parse(text.slice(start, end + 1));
  }
}

// Keeps only the expected fields; each score clamped to 1-10. Throws if a score is missing.
function normalizeEvaluation(data) {
  const scores = {};
  for (const key of SCORE_KEYS) {
    const value = data?.scores?.[key];
    const n = typeof value === "number" ? value : typeof value === "string" ? Number.parseFloat(value) : Number.NaN;
    if (!Number.isFinite(n)) throw new Error(`The evaluation has no ${key} score`);
    scores[key] = Math.min(10, Math.max(1, n));
  }
  const text = (v) => (typeof v === "string" ? v : "");
  const list = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === "string").slice(0, 10) : []);
  return {
    scores,
    feedback: text(data.feedback),
    strengths: list(data.strengths),
    improvements: list(data.improvements),
    hiring_signal: HIRING_SIGNALS.includes(data.hiring_signal) ? data.hiring_signal : "maybe",
    standout_moment: text(data.standout_moment),
  };
}

// Scores a saved interview. The candidate details come from the resume analysis the interview was started from.
async function evaluate(interview, transcript) {
  const { rows } = await query("SELECT ats_score, result FROM resume_analyses WHERE id = $1", [interview.analysis_id]);
  const analysis = rows[0];
  const resume = analysis?.result?.resume || {};
  const resumeSummary = {
    skills: resume.skills?.technical?.slice(0, 8),
    recentRole: resume.experience?.[0]?.title,
    totalYears: resume.total_experience_years,
  };
  const formatted = transcript
    .filter((e) => e.text !== "[audio segment]")
    .map((e) => `${e.role === "interviewer" ? "Interviewer (Karma)" : "Candidate"}: ${e.text}`)
    .join("\n")
    .slice(0, MAX_PROMPT_TRANSCRIPT_CHARS);

  const userPrompt = `Evaluate this job interview transcript for the position of "${interview.job_title || "the role"}".

CANDIDATE: ${resume.name || "Unknown"}
RESUME ATS SCORE (pre-interview): ${analysis?.ats_score ?? "N/A"}/100
RESUME SKILLS SNAPSHOT: ${JSON.stringify(resumeSummary)}

INTERVIEW TRANSCRIPT:
${formatted}

Score the candidate from 1-10 on each dimension. Be calibrated — a 10 requires truly exceptional performance.

Return ONLY this JSON:
{
  "scores": {
    "technical_knowledge": <1-10>,
    "jd_relevance": <1-10>,
    "domain_expertise": <1-10>,
    "soft_skills": <1-10>,
    "accomplishments": <1-10>
  },
  "feedback": "3-5 sentence narrative summary of the candidate's overall performance, tone, and notable moments",
  "strengths": [
    "Specific strength with an example from the transcript",
    "Specific strength with an example",
    "Specific strength with an example"
  ],
  "improvements": [
    "Specific area to improve with actionable advice",
    "Specific area to improve with actionable advice",
    "Specific area to improve with actionable advice"
  ],
  "hiring_signal": "strong_yes|yes|maybe|no|strong_no",
  "standout_moment": "The single most impressive or notable exchange from the interview"
}`;

  const evaluation = normalizeEvaluation(extractJson(await cerebrasChat(EVALUATION_SYSTEM_PROMPT, userPrompt, 0.3)));
  const mean = SCORE_KEYS.reduce((sum, key) => sum + evaluation.scores[key], 0) / SCORE_KEYS.length;
  return { evaluation, overallScore: Math.round(mean * 10) / 10 };
}

const completeSchema = z.object({
  transcript: z
    .array(z.object({ role: z.enum(["interviewer", "candidate"]), text: z.string().max(4000) }))
    .min(1, "The transcript is empty.")
    .max(400, "The transcript is too long (at most 400 entries)."),
  durationSeconds: z.number().int().min(0).max(24 * 60 * 60).optional(),
});

// Saves the transcript first (so it's never lost), then scores it. If scoring fails the interview stays 'completed'
// with no evaluation, and calling this again retries the scoring.
// An abandoned interview can still be completed: someone who reloaded mid-call submits the browser's copy later.
router.post("/:id/complete", async (req, res) => {
  const id = interviewIdFrom(req);
  const { transcript, durationSeconds } = validate(completeSchema, req.body);

  const { rows: saved } = await query(
    `UPDATE interviews
        SET transcript = $3, duration_seconds = COALESCE($4, duration_seconds), status = 'completed',
            ended_at = COALESCE(ended_at, now())
      WHERE id = $1 AND user_id = $2 AND (status IN ('started', 'abandoned') OR (status = 'completed' AND evaluation IS NULL))
      RETURNING *`,
    [id, req.user.id, JSON.stringify(transcript), durationSeconds ?? null],
  );
  if (!saved[0]) {
    const { rows } = await query("SELECT status FROM interviews WHERE id = $1 AND user_id = $2", [id, req.user.id]);
    if (!rows[0]) throw interviewNotFound();
    throw conflict(
      rows[0].status === "completed" ? "This interview has already been scored." : "This interview has ended and can't be completed.",
    );
  }

  let scored;
  try {
    scored = await evaluate(saved[0], transcript);
  } catch (err) {
    console.error(`[interviews] evaluation failed for ${id}:`, err?.message ?? err);
    throw new AppError(502, "server_error", "We saved your interview but couldn't score it. Try again in a minute.");
  }

  // Only the first evaluation is kept if two retries race.
  await query("UPDATE interviews SET evaluation = $2, overall_score = $3 WHERE id = $1 AND evaluation IS NULL", [
    id,
    JSON.stringify(scored.evaluation),
    scored.overallScore,
  ]);
  const { rows } = await query("SELECT * FROM interviews WHERE id = $1", [id]);
  res.json({ success: true, interview: detail(rows[0]) });
});

const failSchema = z.object({ reason: z.string().max(500).optional() });

// The browser couldn't run the interview. Marks it failed and, for a credit interview still 'started' within
// REFUND_WINDOW_SECONDS of its start with no transcript, returns the credit (once every FAIL_REFUND_DAYS days).
// Safe to call again.
router.post("/:id/fail", async (req, res) => {
  const id = interviewIdFrom(req);
  const { reason } = validate(failSchema, req.body ?? {});

  const refunded = await tx(async (client) => {
    const { rows } = await client.query(
      `SELECT mode, status, credit_refunded, transcript IS NULL AS no_transcript,
              started_at > now() - make_interval(secs => $3) AS in_refund_window
         FROM interviews WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [id, req.user.id, REFUND_WINDOW_SECONDS],
    );
    const interview = rows[0];
    if (!interview) throw interviewNotFound();
    if (interview.status !== "started") return interview.credit_refunded;

    let refund = interview.mode === "credit" && interview.no_transcript && interview.in_refund_window;
    if (refund) {
      const { rows: recent } = await client.query(
        `SELECT 1 FROM interviews
          WHERE user_id = $1 AND fail_refund AND started_at > now() - make_interval(days => $2) LIMIT 1`,
        [req.user.id, FAIL_REFUND_DAYS],
      );
      if (recent[0]) refund = false;
    }
    if (refund) await changeCredits(client, req.user.id, 1, "refund", id);
    await client.query(
      "UPDATE interviews SET status = 'failed', ended_at = now(), credit_refunded = credit_refunded OR $2, fail_refund = $2 WHERE id = $1",
      [id, refund],
    );
    return interview.credit_refunded || refund;
  });

  if (reason) console.info(`[interviews] ${id} failed: ${reason.replace(/[^\x20-\x7e]/g, " ").slice(0, 200)}`);
  res.json({ success: true, refunded, user: await loadPublicUser(req.user.id) });
});

router.get("/", async (req, res) => {
  const { rows } = await query(
    `SELECT id, job_title, mode, status, started_at, ended_at, overall_score FROM interviews
      WHERE user_id = $1 ORDER BY started_at DESC LIMIT 200`,
    [req.user.id],
  );
  res.json({
    success: true,
    interviews: rows.map((r) => ({
      id: r.id,
      jobTitle: r.job_title,
      mode: r.mode,
      status: r.status,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      overallScore: r.overall_score,
    })),
  });
});

router.get("/:id", async (req, res) => {
  const id = interviewIdFrom(req);
  const { rows } = await query("SELECT * FROM interviews WHERE id = $1 AND user_id = $2", [id, req.user.id]);
  if (!rows[0]) throw interviewNotFound();
  res.json({ success: true, interview: detail(rows[0]) });
});

export default router;
