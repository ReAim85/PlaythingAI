import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { config } from "../config.js";
import { query } from "../db/index.js";
import { cerebrasChat } from "../lib/cerebras.js";
import { encryptSecret } from "../lib/crypto.js";
import { createLiveToken } from "../lib/gemini.js";
import { setRateLimitsInTests } from "../lib/rateLimits.js";
import { resetDb } from "./db-helpers.js";
import { createUser } from "./auth-helpers.js";

vi.mock("../lib/gemini.js", () => ({ createLiveToken: vi.fn(), validateGeminiKey: vi.fn(), parseResume: vi.fn() }));
vi.mock("../lib/cerebras.js", () => ({ cerebrasChat: vi.fn() }));

const USER_KEY = "AIza" + "UserOwnKey_-0123456789abcdefghijklm".slice(0, 35);
const TOKEN = { token: "auth_tokens/test-token", expiresAt: "2026-12-29T01:25:00.000Z" };
const EVALUATION = {
  scores: { technical_knowledge: 7, jd_relevance: 8, domain_expertise: 6, soft_skills: 8, accomplishments: 7 },
  feedback: "Solid answers with clear examples.",
  strengths: ["Clear React examples", "Good structure", "Calm delivery"],
  improvements: ["Quantify impact", "Go deeper on system design", "Shorter answers"],
  hiring_signal: "yes",
  standout_moment: "Explained a tricky migration clearly.",
};
const TRANSCRIPT = [
  { role: "interviewer", text: "Tell me about a React app you built." },
  { role: "candidate", text: "I built a dashboard used by 200 people a day.", timestamp: "2026-12-29T01:01:00.000Z" },
];

async function createAnalysis(userId, jobTitle = "Software Engineer") {
  const result = {
    candidate_name: "Asha Rao",
    job_title: jobTitle,
    resume: {
      name: "Asha Rao",
      skills: { technical: ["react", "node.js"] },
      experience: [{ title: "Frontend Intern" }],
      total_experience_years: 1,
    },
    ats: { score: 71 },
    improvements: null,
  };
  const { rows } = await query(
    "INSERT INTO resume_analyses (user_id, job_title, jd_key, ats_score, result) VALUES ($1, $2, 'software_engineer', 71, $3) RETURNING id",
    [userId, jobTitle, JSON.stringify(result)],
  );
  return rows[0].id;
}

async function saveGeminiKey(userId, key = USER_KEY) {
  const { ciphertext, iv, authTag } = encryptSecret(key);
  await query("INSERT INTO user_api_keys (user_id, ciphertext, iv, auth_tag, last4) VALUES ($1, $2, $3, $4, $5)", [
    userId, ciphertext, iv, authTag, key.slice(-4),
  ]);
}

// A verified user with an analysis, ready to start an interview.
async function setup({ credits = 1, verified = true } = {}) {
  const u = await createUser({ credits, verified });
  return { ...u, analysisId: await createAnalysis(u.user.id) };
}

const start = (s, mode = "credit") => request(app).post("/api/interviews").set(s.auth).send({ analysisId: s.analysisId, mode });
const complete = (s, id, body = { transcript: TRANSCRIPT, durationSeconds: 600 }) =>
  request(app).post(`/api/interviews/${id}/complete`).set(s.auth).send(body);
const fail = (s, id, body = { reason: "websocket closed" }) => request(app).post(`/api/interviews/${id}/fail`).set(s.auth).send(body);

const balance = async (userId) => (await query("SELECT credits FROM users WHERE id = $1", [userId])).rows[0].credits;
const interviewRow = async (id) => (await query("SELECT * FROM interviews WHERE id = $1", [id])).rows[0];
const ledger = async () => (await query("SELECT delta, reason, ref, balance_after FROM credit_ledger ORDER BY id")).rows;

beforeEach(async () => {
  await resetDb();
  vi.mocked(createLiveToken).mockReset().mockResolvedValue(TOKEN);
  vi.mocked(cerebrasChat).mockReset().mockResolvedValue(JSON.stringify(EVALUATION));
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("tests must not use the network"); }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  setRateLimitsInTests(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/interviews", () => {
  it("credit mode spends one credit, creates the interview and returns a Live token", async () => {
    const s = await setup({ credits: 1 });
    const res = await start(s);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      success: true,
      interviewId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      token: TOKEN.token,
      model: config.gemini.liveModel,
      expiresAt: TOKEN.expiresAt,
      maxMinutes: config.freeTrialMaxMinutes,
      mode: "credit",
      user: expect.objectContaining({ id: s.user.id, credits: 0 }),
    });
    expect(createLiveToken).toHaveBeenCalledWith({
      apiKey: "test-gemini-key",
      model: config.gemini.liveModel,
      maxMinutes: config.freeTrialMaxMinutes,
    });
    const row = await interviewRow(res.body.interviewId);
    expect(row).toMatchObject({ user_id: s.user.id, analysis_id: s.analysisId, mode: "credit", status: "started", job_title: "Software Engineer" });
    expect(await ledger()).toEqual([{ delta: -1, reason: "interview", ref: res.body.interviewId, balance_after: 0 }]);
  });

  it("is 402 no_credits with no credits, and creates nothing", async () => {
    const s = await setup({ credits: 0 });
    const res = await start(s);
    expect(res.status).toBe(402);
    expect(res.body).toMatchObject({ success: false, code: "no_credits" });
    expect((await query("SELECT * FROM interviews")).rows).toHaveLength(0);
    expect(createLiveToken).not.toHaveBeenCalled();
  });

  it("byok mode needs a saved key, mints with it and spends nothing", async () => {
    const s = await setup({ credits: 0 });
    const noKey = await start(s, "byok");
    expect(noKey.status).toBe(400);
    expect(noKey.body.code).toBe("no_gemini_key");

    await saveGeminiKey(s.user.id);
    const res = await start(s, "byok");
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ mode: "byok", user: { credits: 0, hasGeminiKey: true } });
    expect(JSON.stringify(res.body)).not.toContain(USER_KEY);
    expect(createLiveToken).toHaveBeenCalledWith(expect.objectContaining({ apiKey: USER_KEY }));
    expect(await ledger()).toEqual([]);
    const key = (await query("SELECT last_used_at FROM user_api_keys WHERE user_id = $1", [s.user.id])).rows[0];
    expect(key.last_used_at).not.toBeNull();
  });

  it("is 409 interview_in_progress while another interview is running", async () => {
    const s = await setup({ credits: 3 });
    expect((await start(s)).status).toBe(201);
    const second = await start(s);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("interview_in_progress");
    expect(await balance(s.user.id)).toBe(2);
  });

  it("marks a stale 'started' interview abandoned and lets a new one start", async () => {
    const s = await setup({ credits: 1 });
    const { rows } = await query(
      `INSERT INTO interviews (user_id, analysis_id, mode, status, started_at)
       VALUES ($1, $2, 'credit', 'started', now() - make_interval(mins => $3)) RETURNING id`,
      [s.user.id, s.analysisId, config.interviewMaxMinutes + 6],
    );
    const res = await start(s);
    expect(res.status).toBe(201);
    expect((await interviewRow(rows[0].id)).status).toBe("abandoned");
    expect((await interviewRow(res.body.interviewId)).status).toBe("started");
  });

  it("returns the credit and marks the interview failed when the token can't be minted", async () => {
    const s = await setup({ credits: 1 });
    vi.mocked(createLiveToken).mockRejectedValueOnce(new Error("Gemini is down"));
    const res = await start(s);
    expect(res.status).toBe(502);
    expect(res.body).toMatchObject({ success: false, error: "Couldn't start the interview. Your credit was returned." });
    expect(await balance(s.user.id)).toBe(1);
    const row = (await query("SELECT * FROM interviews")).rows[0];
    expect(row).toMatchObject({ status: "failed", credit_refunded: true });
    expect(await ledger()).toEqual([
      { delta: -1, reason: "interview", ref: row.id, balance_after: 0 },
      { delta: 1, reason: "refund", ref: row.id, balance_after: 1 },
    ]);
    // Nothing is left 'started', so the next try isn't blocked.
    expect((await start(s)).status).toBe(201);
  });

  it("marks a byok interview failed when its token can't be minted, without logging the key", async () => {
    const s = await setup({ credits: 0 });
    await saveGeminiKey(s.user.id);
    vi.mocked(createLiveToken).mockRejectedValueOnce(new Error(`API key ${USER_KEY} not valid`));
    const res = await start(s, "byok");
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/Gemini key/);
    expect((await query("SELECT status, credit_refunded FROM interviews")).rows[0]).toEqual({ status: "failed", credit_refunded: false });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(USER_KEY);
  });

  it("is 404 for an analysis that isn't yours, 400 for a bad body", async () => {
    const s = await setup();
    const other = await setup();
    const res = await request(app).post("/api/interviews").set(s.auth).send({ analysisId: other.analysisId, mode: "credit" });
    expect(res.status).toBe(404);
    expect((await request(app).post("/api/interviews").set(s.auth).send({ analysisId: "nope", mode: "credit" })).status).toBe(400);
    expect((await request(app).post("/api/interviews").set(s.auth).send({ analysisId: s.analysisId, mode: "free" })).status).toBe(400);
    expect(await balance(s.user.id)).toBe(1);
  });

  it("needs a login and a verified email", async () => {
    expect((await request(app).post("/api/interviews").send({})).status).toBe(401);
    const s = await setup({ verified: false });
    for (const res of [await start(s), await request(app).get("/api/interviews").set(s.auth)]) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("email_not_verified");
    }
  });

  it("pauses credit interviews at the daily limit, keeps own-key ones and spends nothing", async () => {
    const before = config.creditInterviewsPerDay;
    config.creditInterviewsPerDay = 2;
    try {
      const other = await setup();
      await query(
        `INSERT INTO interviews (user_id, mode, status, credit_refunded) VALUES
           ($1, 'credit', 'completed', false), ($1, 'credit', 'failed', true)`,
        [other.user.id],
      );
      const s = await setup({ credits: 2 });
      expect((await start(s)).status).toBe(201); // 1 counted + this one = 2 (the refunded one doesn't count)
      await query("UPDATE interviews SET status = 'completed' WHERE user_id = $1", [s.user.id]);

      const res = await start(s);
      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({ success: false, code: "daily_limit_reached" });
      expect(await balance(s.user.id)).toBe(1);

      await saveGeminiKey(s.user.id);
      expect((await start(s, "byok")).status).toBe(201);
    } finally {
      config.creditInterviewsPerDay = before;
    }
  });

  it("counts interviews refunded through /fail in the daily limit (the call may still be running)", async () => {
    const before = config.creditInterviewsPerDay;
    config.creditInterviewsPerDay = 1;
    try {
      const s = await setup({ credits: 1 });
      const { interviewId } = (await start(s)).body;
      expect((await fail(s, interviewId)).body.refunded).toBe(true);
      expect((await start(s)).body.code).toBe("daily_limit_reached");
    } finally {
      config.creditInterviewsPerDay = before;
    }
  });

  it("gives credit interviews the full length once the user has paid, and own-key ones always", async () => {
    const s = await setup({ credits: 2 });
    await saveGeminiKey(s.user.id);
    const free = await start(s);
    expect(free.body.maxMinutes).toBe(5);
    expect(free.body.user.interviewMinutes).toEqual({ credit: 5, byok: 10 });
    await complete(s, free.body.interviewId);

    const own = await start(s, "byok");
    expect(own.body.maxMinutes).toBe(10);
    await complete(s, own.body.interviewId);

    await query(
      `INSERT INTO payments (user_id, order_id, pack_id, credits, amount_paise, status, paid_at)
       VALUES ($1, 'order_paid', 'single', 1, 1000, 'paid', now())`,
      [s.user.id],
    );
    const paid = await start(s);
    expect(paid.body.maxMinutes).toBe(10);
    expect(paid.body.user.interviewMinutes.credit).toBe(10);
    expect(createLiveToken).toHaveBeenLastCalledWith(expect.objectContaining({ maxMinutes: 10 }));
  });

  it("allows 15 starts a day per user", async () => {
    setRateLimitsInTests(true);
    const s = await setup();
    for (let i = 0; i < 15; i += 1) {
      expect((await request(app).post("/api/interviews").set(s.auth).send({})).status).toBe(400);
    }
    const res = await request(app).post("/api/interviews").set(s.auth).send({});
    expect(res.status).toBe(429);
    expect(res.body.code).toBe("rate_limited");
    // Someone else isn't affected.
    const other = await setup();
    expect((await request(app).post("/api/interviews").set(other.auth).send({})).status).toBe(400);
  });
});

describe("POST /api/interviews/:id/complete", () => {
  it("saves the transcript, the evaluation and the overall score", async () => {
    const s = await setup();
    const { interviewId } = (await start(s)).body;
    const res = await complete(s, interviewId);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.interview).toEqual({
      id: interviewId,
      jobTitle: "Software Engineer",
      mode: "credit",
      status: "completed",
      startedAt: expect.any(String),
      endedAt: expect.any(String),
      durationSeconds: 600,
      transcript: TRANSCRIPT.map(({ role, text }) => ({ role, text })),
      evaluation: EVALUATION,
      overallScore: 7.2,
    });
    const row = await interviewRow(interviewId);
    expect(row).toMatchObject({ status: "completed", duration_seconds: 600, overall_score: 7.2, evaluation: EVALUATION });

    // The prompt is built on the server from the interview and its resume analysis.
    const [system, prompt] = vi.mocked(cerebrasChat).mock.calls[0];
    expect(system).toMatch(/interview evaluator/);
    expect(prompt).toContain('for the position of "Software Engineer"');
    expect(prompt).toContain("CANDIDATE: Asha Rao");
    expect(prompt).toContain("RESUME ATS SCORE (pre-interview): 71/100");
    expect(prompt).toContain("Interviewer (Karma): Tell me about a React app you built.");
    expect(prompt).toContain("Candidate: I built a dashboard used by 200 people a day.");
  });

  it("skips [audio segment] placeholders and reads JSON wrapped in a code fence or in prose", async () => {
    const s = await setup({ credits: 2 });
    vi.mocked(cerebrasChat).mockResolvedValueOnce("```json\n" + JSON.stringify(EVALUATION) + "\n```");
    const first = (await start(s)).body.interviewId;
    const transcript = [...TRANSCRIPT, { role: "candidate", text: "[audio segment]" }];
    const res = await complete(s, first, { transcript, durationSeconds: 60 });
    expect(res.status).toBe(200);
    expect(res.body.interview.overallScore).toBe(7.2);
    expect(vi.mocked(cerebrasChat).mock.calls[0][1]).not.toContain("[audio segment]");

    vi.mocked(cerebrasChat).mockResolvedValueOnce(`Here is the evaluation:\n${JSON.stringify(EVALUATION)}\nGood luck!`);
    const second = (await start(s)).body.interviewId;
    expect((await complete(s, second)).body.interview.evaluation).toEqual(EVALUATION);
  });

  it("clamps scores to 1-10 and turns an unknown hiring signal into maybe", async () => {
    const s = await setup();
    vi.mocked(cerebrasChat).mockResolvedValueOnce(JSON.stringify({
      ...EVALUATION,
      scores: { technical_knowledge: 12, jd_relevance: 0, domain_expertise: 5, soft_skills: "7", accomplishments: 9.5 },
      hiring_signal: "definitely",
      extra: "dropped",
    }));
    const { interviewId } = (await start(s)).body;
    const { interview } = (await complete(s, interviewId)).body;
    expect(interview.evaluation.scores).toEqual({ technical_knowledge: 10, jd_relevance: 1, domain_expertise: 5, soft_skills: 7, accomplishments: 9.5 });
    expect(interview.evaluation.hiring_signal).toBe("maybe");
    expect(interview.evaluation).not.toHaveProperty("extra");
    expect(interview.overallScore).toBe(6.5);
  });

  it("keeps the transcript when scoring fails (502), and a retry scores it", async () => {
    const s = await setup();
    const { interviewId } = (await start(s)).body;

    vi.mocked(cerebrasChat).mockRejectedValueOnce(new Error("Cerebras request failed with status 503"));
    const failed = await complete(s, interviewId);
    expect(failed.status).toBe(502);
    expect(failed.body.error).toBe("We saved your interview but couldn't score it. Try again in a minute.");
    let row = await interviewRow(interviewId);
    expect(row).toMatchObject({ status: "completed", evaluation: null, overall_score: null, duration_seconds: 600 });
    expect(row.transcript).toHaveLength(2);

    vi.mocked(cerebrasChat).mockResolvedValueOnce("this is not json");
    expect((await complete(s, interviewId)).status).toBe(502);
    vi.mocked(cerebrasChat).mockResolvedValueOnce(JSON.stringify({ ...EVALUATION, scores: { technical_knowledge: 5 } }));
    expect((await complete(s, interviewId)).status).toBe(502);

    const retry = await complete(s, interviewId);
    expect(retry.status).toBe(200);
    expect(retry.body.interview.overallScore).toBe(7.2);
    row = await interviewRow(interviewId);
    expect(row.evaluation).toEqual(EVALUATION);

    // Once scored, it's done.
    const again = await complete(s, interviewId);
    expect(again.status).toBe(409);
  });

  it("validates the transcript: 1 to 400 entries of at most 4,000 characters, known roles", async () => {
    const s = await setup();
    const { interviewId } = (await start(s)).body;
    const entry = { role: "candidate", text: "hi" };
    for (const body of [
      { transcript: [] },
      { transcript: Array.from({ length: 401 }, () => entry) },
      { transcript: [{ role: "candidate", text: "x".repeat(4001) }] },
      { transcript: [{ role: "system", text: "hi" }] },
      { transcript: [entry], durationSeconds: -1 },
      {},
    ]) {
      const res = await complete(s, interviewId, body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("validation_error");
    }
    expect((await interviewRow(interviewId)).status).toBe("started");
    // The largest transcript allowed: 400 entries of 4,000 characters (app.js accepts JSON bodies up to 2 MB).
    const transcript = Array.from({ length: 400 }, () => ({ role: "candidate", text: "x".repeat(4000) }));
    const maxed = await complete(s, interviewId, { transcript });
    expect(maxed.status).toBe(200);
  });

  it("still scores an abandoned interview (a reload mid-call, submitted later)", async () => {
    const s = await setup();
    const { interviewId } = (await start(s)).body;
    await query("UPDATE interviews SET status = 'abandoned', ended_at = now() WHERE id = $1", [interviewId]);
    const res = await complete(s, interviewId);
    expect(res.status).toBe(200);
    expect(res.body.interview).toMatchObject({ status: "completed", overallScore: 7.2 });
  });

  it("can't complete an interview that failed", async () => {
    const s = await setup();
    const { interviewId } = (await start(s)).body;
    await fail(s, interviewId);
    const res = await complete(s, interviewId);
    expect(res.status).toBe(409);
    expect((await interviewRow(interviewId)).transcript).toBeNull();
  });
});

describe("POST /api/interviews/:id/fail", () => {
  it("refunds a credit interview once, within 90 seconds, when no transcript was saved", async () => {
    const s = await setup({ credits: 1 });
    const { interviewId } = (await start(s)).body;
    expect(await balance(s.user.id)).toBe(0);

    const first = await fail(s, interviewId);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ success: true, refunded: true, user: { credits: 1 } });
    expect(await interviewRow(interviewId)).toMatchObject({ status: "failed", credit_refunded: true });

    const again = await fail(s, interviewId, {});
    expect(again.status).toBe(200);
    expect(again.body.user.credits).toBe(1);
    expect((await ledger()).filter((l) => l.reason === "refund")).toHaveLength(1);
  });

  it("doesn't refund once a transcript was saved, even if scoring failed", async () => {
    const s = await setup({ credits: 2 });
    const scored = (await start(s)).body.interviewId;
    await complete(s, scored);
    const res = await fail(s, scored);
    expect(res.body).toMatchObject({ refunded: false, user: { credits: 1 } });
    expect((await interviewRow(scored)).status).toBe("completed");

    const unscored = (await start(s)).body.interviewId;
    vi.mocked(cerebrasChat).mockRejectedValueOnce(new Error("down"));
    expect((await complete(s, unscored)).status).toBe(502);
    expect((await fail(s, unscored)).body).toMatchObject({ refunded: false, user: { credits: 0 } });
  });

  it("doesn't refund after 90 seconds (someone could talk, then call /fail), but still marks it failed", async () => {
    const s = await setup({ credits: 1 });
    const { interviewId } = (await start(s)).body;
    await query("UPDATE interviews SET started_at = now() - interval '2 minutes' WHERE id = $1", [interviewId]);
    const res = await fail(s, interviewId);
    expect(res.body).toMatchObject({ refunded: false, user: { credits: 0 } });
    expect(await interviewRow(interviewId)).toMatchObject({ status: "failed", credit_refunded: false });
  });

  it("refunds one failed call a week, not counting our own refunds when no token could be made", async () => {
    const s = await setup({ credits: 2 });
    vi.mocked(createLiveToken).mockRejectedValueOnce(new Error("Gemini is down"));
    expect((await start(s)).status).toBe(502);

    const first = (await start(s)).body.interviewId;
    expect((await fail(s, first)).body.refunded).toBe(true);
    const second = (await start(s)).body.interviewId;
    expect((await fail(s, second)).body.refunded).toBe(false);
    expect(await balance(s.user.id)).toBe(1);

    await query("UPDATE interviews SET started_at = now() - interval '8 days' WHERE id = $1", [first]);
    const third = (await start(s)).body.interviewId;
    expect((await fail(s, third)).body.refunded).toBe(true);
    expect(await balance(s.user.id)).toBe(1);
  });

  it("marks a byok interview failed with nothing to refund", async () => {
    const s = await setup({ credits: 0 });
    await saveGeminiKey(s.user.id);
    const { interviewId } = (await start(s, "byok")).body;
    const res = await request(app).post(`/api/interviews/${interviewId}/fail`).set(s.auth);
    expect(res.body).toMatchObject({ success: true, refunded: false, user: { credits: 0 } });
    expect((await interviewRow(interviewId)).status).toBe("failed");
    expect(await ledger()).toEqual([]);
  });
});

describe("reading interviews", () => {
  it("lists and returns only the user's own interviews", async () => {
    const s = await setup();
    const { interviewId } = (await start(s)).body;
    await complete(s, interviewId);

    const list = await request(app).get("/api/interviews").set(s.auth);
    expect(list.status).toBe(200);
    expect(list.body).toEqual({
      success: true,
      interviews: [{
        id: interviewId, jobTitle: "Software Engineer", mode: "credit", status: "completed",
        startedAt: expect.any(String), endedAt: expect.any(String), overallScore: 7.2,
      }],
    });
    const one = await request(app).get(`/api/interviews/${interviewId}`).set(s.auth);
    expect(one.status).toBe(200);
    expect(one.body.interview).toMatchObject({ id: interviewId, transcript: expect.any(Array), evaluation: EVALUATION, overallScore: 7.2 });
  });

  it("is 404 for someone else's interview, whatever the action", async () => {
    const owner = await setup({ credits: 1 });
    const { interviewId } = (await start(owner)).body;
    const other = await setup();

    expect((await request(app).get(`/api/interviews/${interviewId}`).set(other.auth)).status).toBe(404);
    expect((await complete(other, interviewId)).status).toBe(404);
    expect((await fail(other, interviewId)).status).toBe(404);
    expect((await request(app).get("/api/interviews").set(other.auth)).body.interviews).toEqual([]);
    expect(await interviewRow(interviewId)).toMatchObject({ status: "started", transcript: null });
    expect(await balance(owner.user.id)).toBe(0);
    expect((await request(app).get("/api/interviews/not-a-uuid").set(owner.auth)).status).toBe(404);
  });
});
