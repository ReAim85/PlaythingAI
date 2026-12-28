import { Router } from "express";
import {
  upload,
  getJdOptions,
  analyzeResume,
  listAnalyses,
  getAnalysis,
} from "../controllers/resumeController.js";
import { limiter } from "../lib/rateLimits.js";
import { requireAuth, requireVerified } from "../middleware/auth.js";

const router = Router();

router.get("/jd-options", getJdOptions);

// Auth and the daily limit come before multer, so nobody can make the server buffer an upload without them.
router.post(
  "/analyze",
  requireAuth,
  requireVerified,
  limiter({
    name: "resume-analyze",
    windowMs: 24 * 60 * 60 * 1000,
    limit: 20,
    by: "user",
    message: "You've analyzed 20 resumes today. Please try again tomorrow.",
  }),
  upload.single("resume"),
  analyzeResume,
);

router.get("/analyses", requireAuth, requireVerified, listAnalyses);
router.get("/analyses/:id", requireAuth, requireVerified, getAnalysis);

export default router;
