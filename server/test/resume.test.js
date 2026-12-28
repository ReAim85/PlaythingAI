import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { query } from "../db/index.js";
import { cerebrasChat } from "../lib/cerebras.js";
import { encryptSecret } from "../lib/crypto.js";
import { parseResume } from "../lib/gemini.js";
import { setRateLimitsInTests } from "../lib/rateLimits.js";
import { resetDb } from "./db-helpers.js";
import { createUser } from "./auth-helpers.js";

vi.mock("../lib/gemini.js", () => ({ createLiveToken: vi.fn(), validateGeminiKey: vi.fn(), parseResume: vi.fn() }));
vi.mock("../lib/cerebras.js", () => ({ cerebrasChat: vi.fn() }));

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 "), Buffer.alloc(32)]);
const JD_TEXT =
  "We are hiring a backend engineer with Node.js, PostgreSQL, REST APIs, Docker and AWS experience to build payment systems.";

const RESUME = {
  name: "Asha Rao",
  email: "asha@example.com",
  summary: "Backend engineer",
  total_experience_years: 3,
  skills: { technical: ["node.js", "postgresql", "docker"], tools: ["git"], frameworks: ["express"] },
  experience: [{ company: "Acme", title: "Engineer", responsibilities: ["Built REST APIs"], achievements: ["Cut latency by 30%"] }],
  education: [{ institution: "IIT", field: "Computer Science" }],
  projects: [],
};
const atsReply = (score) =>
  JSON.stringify({
    ats_score: score,
    role_fit_summary: "Good fit.",
    top_strengths: ["APIs"],
    critical_gaps: ["Kafka"],
    keyword_density: "medium",
    format_assessment: "structured",
  });
const TIPS = { overall_recommendation: "Add more keywords.", priority_actions: [], quick_wins: ["Add Kafka"] };

const analyze = (auth, { file = PDF, filename = "resume.pdf", contentType = "application/pdf", fields = { jd_key: "software_engineer" } } = {}) => {
  let req = request(app).post("/api/resume/analyze").set(auth);
  for (const [name, value] of Object.entries(fields)) req = req.field(name, value);
  if (file) req = req.attach("resume", file, { filename, contentType });
  return req;
};

beforeEach(async () => {
  await resetDb();
  vi.mocked(parseResume).mockReset().mockResolvedValue(RESUME);
  vi.mocked(cerebrasChat).mockReset().mockResolvedValue(atsReply(82));
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("tests must not use the network"); }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  setRateLimitsInTests(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("public endpoints", () => {
  it("GET /health is ok", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("GET /api/resume/jd-options lists the predefined job descriptions", async () => {
    const res = await request(app).get("/api/resume/jd-options");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    const keys = res.body.options.map((o) => o.key);
    expect(keys).toEqual(expect.arrayContaining(["software_engineer", "data_scientist", "bank_po"]));
    for (const option of res.body.options) {
      expect(Object.keys(option).sort()).toEqual(["key", "title"]);
      expect(typeof option.title).toBe("string");
    }
  });
});

describe("POST /api/resume/analyze", () => {
  it("needs a login and a verified email", async () => {
    expect((await request(app).post("/api/resume/analyze").field("jd_key", "software_engineer")).status).toBe(401);
    const { auth } = await createUser({ verified: false });
    const res = await analyze(auth);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("email_not_verified");
    expect(parseResume).not.toHaveBeenCalled();
  });

  it("analyzes a PDF: the ATS response plus analysisId, saved for the user", async () => {
    const { user, auth } = await createUser();
    const res = await analyze(auth);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      candidate_name: "Asha Rao",
      job_title: "Software Engineer",
      resume: RESUME,
      ats: {
        score: 82,
        passed_threshold: true,
        role_fit_summary: "Good fit.",
        top_strengths: ["APIs"],
        critical_gaps: ["Kafka"],
        keyword_density: "medium",
        format_assessment: "structured",
      },
      improvements: null,
      analysisId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    expect(res.body.ats.heuristic_breakdown).toHaveProperty("keyword");
    expect(Array.isArray(res.body.ats.matched_keywords)).toBe(true);
    expect(parseResume).toHaveBeenCalledWith(expect.any(Buffer), "application/pdf", "test-gemini-key");
    expect(vi.mocked(parseResume).mock.calls[0][0].equals(PDF)).toBe(true);

    const { rows } = await query("SELECT * FROM resume_analyses");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: res.body.analysisId, user_id: user.id, job_title: "Software Engineer", jd_key: "software_engineer", ats_score: 82 });
    const { success: _s, analysisId: _a, ...saved } = res.body;
    expect(rows[0].result).toEqual(saved);
  });

  it("scores a custom job description and adds tips when the score is below 65", async () => {
    const { auth } = await createUser();
    vi.mocked(cerebrasChat).mockResolvedValueOnce(atsReply(40)).mockResolvedValueOnce(JSON.stringify(TIPS));
    const res = await analyze(auth, { fields: { jd_text: JD_TEXT, jd_title: "Backend Engineer" } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ job_title: "Backend Engineer", ats: { score: 40, passed_threshold: false }, improvements: TIPS });
    const { rows } = await query("SELECT job_title, jd_key, ats_score FROM resume_analyses");
    expect(rows).toEqual([{ job_title: "Backend Engineer", jd_key: null, ats_score: 40 }]);
  });

  it("still returns the score when the tips fail", async () => {
    const { auth } = await createUser();
    vi.mocked(cerebrasChat).mockResolvedValueOnce(atsReply(40)).mockRejectedValueOnce(new Error("Cerebras request failed with status 500"));
    const res = await analyze(auth, { fields: { jd_text: JD_TEXT } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ job_title: "Custom Role", ats: { score: 40 }, improvements: null });
  });

  it("stores a whole-number score even when the LLM's score is fractional or missing", async () => {
    const { auth } = await createUser();
    vi.mocked(cerebrasChat).mockResolvedValueOnce(JSON.stringify({ ats_score: "71.6" }));
    expect((await analyze(auth)).body.ats.score).toBe(72);
    vi.mocked(cerebrasChat).mockResolvedValueOnce(JSON.stringify({ ats_score: null })).mockResolvedValueOnce(JSON.stringify(TIPS));
    const res = await analyze(auth);
    expect(Number.isInteger(res.body.ats.score)).toBe(true);
    expect((await query("SELECT ats_score FROM resume_analyses ORDER BY created_at")).rows.map((r) => r.ats_score)).toEqual([72, res.body.ats.score]);
  });

  it("finds the file type from its bytes, not from the browser's mimetype or file name", async () => {
    const { auth } = await createUser();
    for (const [file, type] of [[PNG, "image/png"], [JPEG, "image/jpeg"], [WEBP, "image/webp"], [PDF, "application/pdf"]]) {
      vi.mocked(parseResume).mockClear();
      const res = await analyze(auth, { file, filename: "resume.pdf", contentType: "application/pdf" });
      expect(res.status).toBe(200);
      expect(vi.mocked(parseResume).mock.calls[0][1]).toBe(type);
    }
  });

  it("rejects a text file renamed to .pdf and sent as application/pdf", async () => {
    const { auth } = await createUser();
    for (const file of [Buffer.from("hello, this is just text, not a resume"), Buffer.from("RIFF0000WAVEfmt "), Buffer.from("%PD")]) {
      const res = await analyze(auth, { file, filename: "resume.pdf", contentType: "application/pdf" });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ success: false, code: "validation_error", error: expect.stringMatching(/PDF and image/) });
    }
    expect(parseResume).not.toHaveBeenCalled();
    expect((await query("SELECT * FROM resume_analyses")).rows).toHaveLength(0);
  });

  it("rejects a file over 5 MB", async () => {
    const { auth } = await createUser();
    const big = Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]);
    const res = await analyze(auth, { file: big });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/too large/);
    expect(parseResume).not.toHaveBeenCalled();
  });

  it("accepts exactly one file, in the resume field", async () => {
    const { auth } = await createUser();
    const two = request(app).post("/api/resume/analyze").set(auth).field("jd_key", "software_engineer")
      .attach("resume", PDF, "a.pdf").attach("resume", PDF, "b.pdf");
    expect((await two).status).toBe(400);
    const wrongField = request(app).post("/api/resume/analyze").set(auth).field("jd_key", "software_engineer").attach("cv", PDF, "a.pdf");
    expect((await wrongField).status).toBe(400);
    expect(parseResume).not.toHaveBeenCalled();
  });

  it("is 400 when no file is uploaded", async () => {
    const { auth } = await createUser();
    const res = await analyze(auth, { file: null });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/no resume/i);
  });

  it("is 400 without jd_key or jd_text, or for an unknown jd_key", async () => {
    const { auth } = await createUser();
    const none = await analyze(auth, { fields: {} });
    expect(none.status).toBe(400);
    expect(none.body.error).toMatch(/jd_key.*jd_text/i);
    for (const jdKey of ["nonexistent_role", "constructor", "__proto__", "toString"]) {
      const res = await analyze(auth, { fields: { jd_key: jdKey } });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/invalid jd_key/i);
    }
    expect(parseResume).not.toHaveBeenCalled();
  });

  it("checks jd_text (80 to 10,000 characters) and jd_title (at most 100)", async () => {
    const { auth } = await createUser();
    for (const fields of [
      { jd_text: "Too short to score." },
      { jd_text: `   ${"a".repeat(79)}   ` },
      { jd_text: "a".repeat(10_001) },
      { jd_text: JD_TEXT, jd_title: "t".repeat(101) },
    ]) {
      const res = await analyze(auth, { fields });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("validation_error");
    }
    expect(parseResume).not.toHaveBeenCalled();
    expect((await analyze(auth, { fields: { jd_text: "a".repeat(10_000), jd_title: "t".repeat(100) } })).status).toBe(200);
  });

  it("parses with the user's own Gemini key when one is saved", async () => {
    const { user, auth } = await createUser();
    const ownKey = "AIza" + "C".repeat(35);
    const { ciphertext, iv, authTag } = encryptSecret(ownKey);
    await query("INSERT INTO user_api_keys (user_id, ciphertext, iv, auth_tag, last4) VALUES ($1, $2, $3, $4, 'CCCC')", [
      user.id, ciphertext, iv, authTag,
    ]);
    expect((await analyze(auth)).status).toBe(200);
    expect(vi.mocked(parseResume).mock.calls[0][2]).toBe(ownKey);
    expect((await query("SELECT last_used_at FROM user_api_keys")).rows[0].last_used_at).not.toBeNull();

    // A key that can't be decrypted any more (ENCRYPTION_KEY changed) falls back to the server's key.
    await query("UPDATE user_api_keys SET auth_tag = $1", [Buffer.alloc(16).toString("base64")]);
    expect((await analyze(auth)).status).toBe(200);
    expect(vi.mocked(parseResume).mock.calls[1][2]).toBe("test-gemini-key");
  });

  it("is 502 with a plain message when Gemini can't read the resume, and saves nothing", async () => {
    const { auth } = await createUser();
    vi.mocked(parseResume).mockRejectedValueOnce(new Error("Gemini did not return the resume as a JSON object"));
    const res = await analyze(auth);
    expect(res.status).toBe(502);
    expect(res.body).toEqual({
      success: false,
      error: "We couldn't analyze your resume right now. Please try again in a minute.",
      code: "server_error",
    });
    expect((await query("SELECT * FROM resume_analyses")).rows).toHaveLength(0);
  });

  it("allows 20 analyses a day per user", async () => {
    setRateLimitsInTests(true);
    const { auth } = await createUser();
    for (let i = 0; i < 20; i += 1) expect((await analyze(auth, { file: null })).status).toBe(400);
    const res = await analyze(auth);
    expect(res.status).toBe(429);
    expect(res.body.code).toBe("rate_limited");
    expect(parseResume).not.toHaveBeenCalled();
  });
});

describe("saved analyses", () => {
  it("lists and returns only the user's own analyses", async () => {
    const owner = await createUser();
    const other = await createUser();
    const { analysisId } = (await analyze(owner.auth)).body;

    const list = await request(app).get("/api/resume/analyses").set(owner.auth);
    expect(list.status).toBe(200);
    expect(list.body).toEqual({
      success: true,
      analyses: [{ id: analysisId, jobTitle: "Software Engineer", atsScore: 82, createdAt: expect.any(String) }],
    });
    const one = await request(app).get(`/api/resume/analyses/${analysisId}`).set(owner.auth);
    expect(one.status).toBe(200);
    expect(one.body.analysis).toMatchObject({ id: analysisId, jobTitle: "Software Engineer", atsScore: 82, result: { candidate_name: "Asha Rao" } });

    expect((await request(app).get("/api/resume/analyses").set(other.auth)).body.analyses).toEqual([]);
    expect((await request(app).get(`/api/resume/analyses/${analysisId}`).set(other.auth)).status).toBe(404);
    expect((await request(app).get("/api/resume/analyses/not-a-uuid").set(owner.auth)).status).toBe(404);
  });

  it("needs a login and a verified email", async () => {
    expect((await request(app).get("/api/resume/analyses")).status).toBe(401);
    const { auth } = await createUser({ verified: false });
    expect((await request(app).get("/api/resume/analyses").set(auth)).status).toBe(403);
  });
});
