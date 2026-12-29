import { describe, it, expect, vi, beforeEach } from "vitest";
import { computeHeuristicATS, runATSScorer } from "../utils/atsScorer.js";
import { extractKeywordsFromText } from "../utils/resumeConfig.js";
import { cerebrasChat } from "../lib/cerebras.js";

// cerebrasChat lives in lib/cerebras.js now (it used to be in utils/resumeConfig.js).
vi.mock("../lib/cerebras.js", () => ({ cerebrasChat: vi.fn() }));

describe("extractKeywordsFromText", () => {
  it("extracts meaningful words and filters stop words", () => {
    const text = "We need a developer with experience in React and Node.js";
    const keywords = extractKeywordsFromText(text);

    expect(keywords).toContain("react");
    expect(keywords).toContain("node.js");
    expect(keywords).toContain("developer");
    expect(keywords).not.toContain("and");
    expect(keywords).not.toContain("with");
    expect(keywords).not.toContain("a");
  });

  it("generates bigrams", () => {
    const text = "machine learning deep learning natural language processing";
    const keywords = extractKeywordsFromText(text);

    expect(keywords).toContain("machine learning");
    expect(keywords).toContain("deep learning");
  });

  it("returns max 50 keywords", () => {
    const longText = Array.from({ length: 100 }, (_, i) => `uniqueword${i}`).join(" ");
    const keywords = extractKeywordsFromText(longText);

    expect(keywords.length).toBeLessThanOrEqual(50);
  });

  it("handles empty string", () => {
    const keywords = extractKeywordsFromText("");
    expect(Array.isArray(keywords)).toBe(true);
  });
});

describe("computeHeuristicATS", () => {
  const sampleResume = {
    name: "Jane Doe",
    email: "jane@example.com",
    phone: "+1234567890",
    summary: "Experienced software engineer with 5 years of experience in React and Node.js",
    total_experience_years: 5,
    skills: {
      technical: ["javascript", "typescript", "react", "node.js", "sql", "docker"],
      tools: ["git", "aws", "ci/cd"],
      frameworks: ["react", "express"],
      soft: ["communication", "teamwork"],
    },
    experience: [
      {
        company: "Tech Corp",
        title: "Software Engineer",
        responsibilities: ["Built REST APIs using Node.js", "Developed React frontend"],
        achievements: ["Improved load time by 40%", "Reduced bugs by 25%"],
      },
      {
        company: "Startup Inc",
        title: "Junior Developer",
        responsibilities: ["Worked on microservices architecture"],
        achievements: [],
      },
    ],
    education: [
      {
        institution: "MIT",
        degree: "BS",
        field: "Computer Science",
        gpa: 3.8,
      },
    ],
    certifications: [{ name: "AWS Certified", issuer: "Amazon" }],
    projects: [{ name: "Portfolio", description: "Personal site", technologies: ["react"] }],
    linkedin: "linkedin.com/in/jane",
    github: "github.com/jane",
  };

  const jdKeywords = [
    "javascript", "typescript", "react", "node.js", "rest api", "sql",
    "git", "ci/cd", "aws", "docker", "microservices", "agile",
  ];

  const jdText = "Software Engineer with experience in JavaScript, React, Node.js";

  it("returns a score between 0 and 100", () => {
    const result = computeHeuristicATS(sampleResume, jdKeywords, jdText);

    expect(result.total_score).toBeGreaterThanOrEqual(0);
    expect(result.total_score).toBeLessThanOrEqual(100);
    expect(result.max_score).toBe(100);
  });

  it("includes all scoring categories", () => {
    const result = computeHeuristicATS(sampleResume, jdKeywords, jdText);
    const categories = Object.keys(result.breakdown);

    expect(categories).toContain("keyword");
    expect(categories).toContain("experience");
    expect(categories).toContain("skills");
    expect(categories).toContain("education");
    expect(categories).toContain("completeness");
    expect(categories).toContain("achievements");
  });

  it("scores a strong resume above threshold", () => {
    const result = computeHeuristicATS(sampleResume, jdKeywords, jdText);

    expect(result.total_score).toBeGreaterThanOrEqual(65);
    expect(result.passed_threshold).toBe(true);
  });

  it("identifies matched and missing keywords", () => {
    const result = computeHeuristicATS(sampleResume, jdKeywords, jdText);

    expect(result.matched_keywords.length).toBeGreaterThan(0);
    expect(Array.isArray(result.missing_keywords)).toBe(true);
    expect(result.matched_keywords.length + result.missing_keywords.length).toBe(jdKeywords.length);
  });

  it("scores an empty resume low", () => {
    const emptyResume = {
      skills: { technical: [], tools: [], frameworks: [] },
      experience: [],
      education: [],
      certifications: [],
      projects: [],
    };

    const result = computeHeuristicATS(emptyResume, jdKeywords, jdText);

    expect(result.total_score).toBeLessThan(30);
    expect(result.passed_threshold).toBe(false);
  });

  it("awards achievement points for quantified results", () => {
    const result = computeHeuristicATS(sampleResume, jdKeywords, jdText);

    expect(result.breakdown.achievements.score).toBeGreaterThan(0);
  });

  it("each category score does not exceed its max", () => {
    const result = computeHeuristicATS(sampleResume, jdKeywords, jdText);

    for (const [, cat] of Object.entries(result.breakdown)) {
      expect(cat.score).toBeLessThanOrEqual(cat.max);
      expect(cat.score).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("runATSScorer", () => {
  const resume = { name: "Jane", skills: { technical: ["react"], tools: [], frameworks: [] }, experience: [], education: [] };
  const keywords = ["react", "node.js"];

  beforeEach(() => vi.mocked(cerebrasChat).mockReset());

  it("uses the LLM's analysis when it returns JSON (even in a code fence)", async () => {
    vi.mocked(cerebrasChat).mockResolvedValueOnce('```json\n{"ats_score": 42, "role_fit_summary": "ok"}\n```');
    const { heuristic, result } = await runATSScorer(resume, "React developer", keywords);
    expect(result).toEqual({ ats_score: 42, role_fit_summary: "ok" });
    expect(heuristic.matched_keywords).toEqual(["react"]);
  });

  it("falls back to the heuristic score when Cerebras fails", async () => {
    vi.mocked(cerebrasChat).mockRejectedValueOnce(new Error("Cerebras request failed with status 500"));
    const { heuristic, result } = await runATSScorer(resume, "React developer", keywords);
    expect(result.ats_score).toBe(heuristic.total_score);
    expect(result.adjustment_reason).toMatch(/heuristic/i);
  });
});
