import multer from "multer";
import fs from "fs-extra";
import { fileURLToPath } from "url";
import path from "path";
import { orchestrateResumeAnalysis } from "../utils/orchestrator.js";
import { PREDEFINED_JDS } from "../utils/resumeConfig.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIN_JD_TEXT_CHARS = 80;

const storage = multer.diskStorage({
  destination: path.join(__dirname, "../uploads"),
  filename: (_req, file, cb) => {
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `${unique}-${file.originalname}`);
  },
});

export const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
    allowed.includes(file.mimetype)
      ? cb(null, true)
      : cb(new Error("Only PDF and image files (jpg, png, webp) are supported."), false);
  },
});

export const getJdOptions = (_req, res) => {
  const options = Object.entries(PREDEFINED_JDS).map(([key, jd]) => ({
    key,
    title: jd.title,
  }));
  res.json({ success: true, options });
};

function resolveJdInput(body) {
  if (body.jd_key) {
    if (!PREDEFINED_JDS[body.jd_key]) {
      return { error: `Invalid jd_key. Valid options: ${Object.keys(PREDEFINED_JDS).join(", ")}` };
    }
    return { jdInput: body.jd_key };
  }
  if (body.jd_text) {
    return { jdInput: { text: body.jd_text, title: body.jd_title || "Custom Role" } };
  }
  return { error: "Provide either jd_key (predefined) or jd_text (custom job description)." };
}

export const analyzeResume = async (req, res, next) => {
  if (!req.file) {
    return res.status(400).json({ success: false, error: "No resume file uploaded." });
  }

  try {
    const { jdInput, error } = resolveJdInput(req.body);
    if (error) {
      return res.status(400).json({ success: false, error });
    }

    const fileBuffer = await fs.readFile(req.file.path);
    const result = await orchestrateResumeAnalysis(fileBuffer, req.file.mimetype, jdInput);
    res.json(result);
  } catch (err) {
    next(err);
  } finally {
    await fs.remove(req.file.path).catch(() => {});
  }
};
