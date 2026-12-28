import { parseResume } from "../lib/gemini.js";
import { PREDEFINED_JDS, extractKeywordsFromText } from "./resumeConfig.js";
import { runATSScorer } from "./atsScorer.js";
import { runAtsFixer } from "./atsFixer.js";

// apiKey: the Gemini key that parses the resume (the user's own saved key, or the server's).
export async function orchestrateResumeAnalysis(fileBuffer, mimeType, jdInput, apiKey) {
  let jdText, jdKeywords, jdTitle;

  if (typeof jdInput === "string" && PREDEFINED_JDS[jdInput]) {
    const jd = PREDEFINED_JDS[jdInput];
    jdText = jd.description;
    jdKeywords = jd.keywords;
    jdTitle = jd.title;
  } else if (typeof jdInput === "object" && jdInput.text) {
    jdText = jdInput.text;
    jdTitle = jdInput.title || "Custom Role";
    jdKeywords = extractKeywordsFromText(jdText);
  } else {
    throw new Error(
      'orchestrator: Invalid jdInput. Pass a predefined key (e.g. "software_engineer") or { text, title }.'
    );
  }

  const resumeJSON = await parseResume(fileBuffer, mimeType, apiKey);

  const { heuristic, result: atsResult } = await runATSScorer(resumeJSON, jdText, jdKeywords);

  // A whole number from 0 to 100 (it's stored in an INTEGER column); the heuristic score if the LLM's isn't a number.
  const llmScore = typeof atsResult.ats_score === "string" ? Number.parseFloat(atsResult.ats_score) : atsResult.ats_score;
  const finalScore = Math.min(100, Math.max(0, Math.round(Number.isFinite(llmScore) ? llmScore : heuristic.total_score)));
  const passed = finalScore >= 65;

  const response = {
    success: true,
    candidate_name: resumeJSON.name,
    job_title: jdTitle,
    resume: resumeJSON,
    ats: {
      score: finalScore,
      passed_threshold: passed,
      heuristic_breakdown: heuristic.breakdown,
      matched_keywords: heuristic.matched_keywords,
      missing_keywords: heuristic.missing_keywords,
      role_fit_summary: atsResult.role_fit_summary,
      top_strengths: atsResult.top_strengths,
      critical_gaps: atsResult.critical_gaps,
      keyword_density: atsResult.keyword_density,
      format_assessment: atsResult.format_assessment,
    },
    improvements: null,
  };

  if (!passed) {
    // The tips are extra: if they fail, still return the score instead of failing the whole analysis.
    try {
      response.improvements = await runAtsFixer(
        resumeJSON,
        jdText,
        atsResult,
        heuristic.missing_keywords
      );
    } catch (err) {
      console.error("[orchestrator] resume tips failed:", err.message);
    }
  }

  return response;
}