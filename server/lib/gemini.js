// The only module that talks to Gemini (tests mock just this file). Every call takes the API key to use: the
// server's (config.gemini.apiKey) or a user's own saved key.
import { GoogleGenAI } from "@google/genai";
import { config } from "../config.js";

// Mints a Gemini Live ephemeral token for one interview. The browser connects with it directly
// (new GoogleGenAI({ apiKey: token, httpOptions: { apiVersion: "v1alpha" } })), so the real key never leaves the server.
// One use, a new session must start within 60 s, and messages stop being accepted maxMinutes + 2 minutes from now.
// liveConnectConstraints locks the model; lockAdditionalFields: [] locks only the fields set there (the model), so the
// browser still sends its own system instruction, voice and transcription settings. (Without it, Gemini would lock
// every Live setting to its default and ignore the browser's.)
export async function createLiveToken({ apiKey, model, maxMinutes }) {
  const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "v1alpha", timeout: 20_000 } });
  const now = Date.now();
  const expiresAt = new Date(now + (maxMinutes + 2) * 60_000).toISOString();
  const token = await ai.authTokens.create({
    config: {
      uses: 1,
      expireTime: expiresAt,
      newSessionExpireTime: new Date(now + 60_000).toISOString(),
      liveConnectConstraints: { model },
      lockAdditionalFields: [],
      httpOptions: { apiVersion: "v1alpha" },
    },
  });
  if (!token?.name) throw new Error("Gemini returned no token");
  return { token: token.name, expiresAt };
}

// True if Gemini accepts the key, false if it rejects it (400/401/403). Throws when Gemini can't be reached, so the
// caller can say "try again" instead of "bad key". Listing one model is free and quick.
export async function validateGeminiKey(apiKey) {
  const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 15_000 } });
  try {
    await ai.models.list({ config: { pageSize: 1 } });
    return true;
  } catch (err) {
    if ([400, 401, 403].includes(err?.status)) return false;
    throw err;
  }
}

const RESUME_PROMPT = `You are a resume parser. Extract all information from this resume and return ONLY valid JSON with no markdown, no backticks, no explanation.

The JSON must strictly follow this structure:
{
  "name": "Full Name (REQUIRED - extract from resume header)",
  "email": "email address or null",
  "phone": "phone number or null",
  "location": "city, state/country or null",
  "linkedin": "linkedin url or null",
  "github": "github url or null",
  "portfolio": "portfolio url or null",
  "summary": "professional summary/objective text or null",
  "total_experience_years": number or null,
  "skills": {
    "technical": ["skill1", "skill2"],
    "soft": ["skill1", "skill2"],
    "languages": ["language1"],
    "tools": ["tool1", "tool2"],
    "frameworks": ["framework1"]
  },
  "experience": [
    {
      "company": "Company Name",
      "title": "Job Title",
      "location": "city or null",
      "start_date": "Mon YYYY or YYYY",
      "end_date": "Mon YYYY or Present",
      "duration_months": number or null,
      "responsibilities": ["bullet point 1", "bullet point 2"],
      "achievements": ["quantified achievement 1"]
    }
  ],
  "education": [
    {
      "institution": "University Name",
      "degree": "Degree Type",
      "field": "Field of Study",
      "gpa": number or null,
      "start_year": number or null,
      "end_year": number or null,
      "honors": "honors or null"
    }
  ],
  "certifications": [
    {
      "name": "Certification Name",
      "issuer": "Issuing Body",
      "year": number or null
    }
  ],
  "projects": [
    {
      "name": "Project Name",
      "description": "short description",
      "technologies": ["tech1"],
      "url": "url or null"
    }
  ],
  "publications": [],
  "awards": [],
  "volunteer": []
}

Return ONLY the JSON object. Do not wrap in markdown.`;

// Reads a resume (PDF or image, already checked by its magic bytes) into the JSON structure above.
export async function parseResume(fileBuffer, mimeType, apiKey) {
  const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 90_000 } });
  const response = await ai.models.generateContent({
    model: config.gemini.parseModel,
    contents: [
      {
        role: "user",
        parts: [{ text: RESUME_PROMPT }, { inlineData: { data: fileBuffer.toString("base64"), mimeType } }],
      },
    ],
    config: { responseMimeType: "application/json" },
  });

  const text = (response.text || "")
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    try {
      parsed = start !== -1 && end > start ? JSON.parse(text.slice(start, end + 1)) : null;
    } catch {
      parsed = null;
    }
  }
  // The raw output is someone's resume: keep it out of the error (and so out of the logs).
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Gemini did not return the resume as a JSON object");
  }
  return parsed;
}
