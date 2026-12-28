// Resume analysis (docs/product/API.md, "Resume"). The upload stays in memory (no resume ever touches the disk), its
// type comes from its first bytes (never from the browser's mimetype or the file name), and every analysis is saved
// for the user who ran it.
import multer from "multer";
import { z } from "zod";
import { config } from "../config.js";
import { query } from "../db/index.js";
import { decryptSecret } from "../lib/crypto.js";
import { AppError, badRequest, notFound } from "../lib/errors.js";
import { orchestrateResumeAnalysis } from "../utils/orchestrator.js";
import { PREDEFINED_JDS } from "../utils/resumeConfig.js";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MIN_JD_TEXT_CHARS = 80;
const MAX_JD_TEXT_CHARS = 10_000;
const MAX_JD_TITLE_CHARS = 100;

// Too large, a second file or a file under another field name -> MulterError -> 400 (app.js).
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 10, fieldSize: 64 * 1024 },
});

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// The file's real type from its magic bytes, or null if it isn't a PDF, PNG, JPEG or WEBP.
function detectFileType(buf) {
  if (buf.length >= 5 && buf.toString("latin1", 0, 5) === "%PDF-") return "application/pdf";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") {
    return "image/webp";
  }
  return null;
}

// The user's own Gemini key if they saved one (marks it used), else null.
async function savedGeminiKey(userId) {
  const { rows } = await query(
    `UPDATE user_api_keys SET last_used_at = now()
      WHERE user_id = $1 AND provider = 'gemini'
      RETURNING ciphertext, iv, auth_tag`,
    [userId],
  );
  if (!rows[0]) return null;
  try {
    return decryptSecret({ ciphertext: rows[0].ciphertext, iv: rows[0].iv, authTag: rows[0].auth_tag });
  } catch {
    // ENCRYPTION_KEY changed: the user has to enter the key again. Parse with the server's key meanwhile.
    console.warn(`[resume] can't decrypt the saved Gemini key of user ${userId}; using the server's key`);
    return null;
  }
}

export const getJdOptions = (_req, res) => {
  const options = Object.entries(PREDEFINED_JDS).map(([key, jd]) => ({
    key,
    title: jd.title,
  }));
  res.json({ success: true, options });
};

export const analyzeResume = async (req, res) => {
  if (!req.file) throw badRequest("No resume file uploaded.");
  const mimeType = detectFileType(req.file.buffer);
  if (!mimeType) throw badRequest("Only PDF and image files (JPG, PNG, WEBP) are supported.");

  const field = (name) => (typeof req.body?.[name] === "string" ? req.body[name].trim() : "");
  const jdKey = field("jd_key");
  const jdText = field("jd_text");
  let jdInput;
  if (jdKey) {
    if (!Object.hasOwn(PREDEFINED_JDS, jdKey)) {
      throw badRequest(`Invalid jd_key. Valid options: ${Object.keys(PREDEFINED_JDS).join(", ")}`);
    }
    jdInput = jdKey;
  } else if (jdText) {
    if (jdText.length < MIN_JD_TEXT_CHARS) {
      throw badRequest(
        `jd_text is too short to score against. Paste at least ${MIN_JD_TEXT_CHARS} characters of the job description.`,
      );
    }
    if (jdText.length > MAX_JD_TEXT_CHARS) {
      throw badRequest(`jd_text is too long. Paste at most ${MAX_JD_TEXT_CHARS.toLocaleString("en-US")} characters.`);
    }
    const jdTitle = field("jd_title");
    if (jdTitle.length > MAX_JD_TITLE_CHARS) {
      throw badRequest(`jd_title is too long (at most ${MAX_JD_TITLE_CHARS} characters).`);
    }
    jdInput = { text: jdText, title: jdTitle || "Custom Role" };
  } else {
    throw badRequest("Provide either jd_key (predefined) or jd_text (custom job description).");
  }

  const ownKey = await savedGeminiKey(req.user.id);
  let result;
  try {
    result = await orchestrateResumeAnalysis(req.file.buffer, mimeType, jdInput, ownKey || config.gemini.apiKey);
  } catch (err) {
    console.error("[resume] analysis failed:", err);
    throw new AppError(
      502,
      "server_error",
      ownKey
        ? "We couldn't read your resume with your saved Gemini key. Check the key in Settings, or try again in a minute."
        : "We couldn't analyze your resume right now. Please try again in a minute.",
    );
  }

  const { success: _success, ...saved } = result;
  const { rows } = await query(
    `INSERT INTO resume_analyses (user_id, job_title, jd_key, ats_score, result)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [req.user.id, result.job_title, jdKey || null, result.ats.score, JSON.stringify(saved)],
  );
  res.json({ ...result, analysisId: rows[0].id });
};

export const listAnalyses = async (req, res) => {
  const { rows } = await query(
    `SELECT id, job_title, ats_score, created_at FROM resume_analyses
      WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200`,
    [req.user.id],
  );
  res.json({
    success: true,
    analyses: rows.map((r) => ({ id: r.id, jobTitle: r.job_title, atsScore: r.ats_score, createdAt: r.created_at })),
  });
};

export const getAnalysis = async (req, res) => {
  const missing = () => notFound("We couldn't find that analysis.");
  if (!z.uuid().safeParse(req.params.id).success) throw missing();
  const { rows } = await query(
    "SELECT id, job_title, ats_score, result, created_at FROM resume_analyses WHERE id = $1 AND user_id = $2",
    [req.params.id, req.user.id],
  );
  if (!rows[0]) throw missing();
  const r = rows[0];
  res.json({
    success: true,
    analysis: { id: r.id, jobTitle: r.job_title, atsScore: r.ats_score, result: r.result, createdAt: r.created_at },
  });
};
