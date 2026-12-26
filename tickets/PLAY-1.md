---
type: Story
status: Done
summary: Upload a resume and get an ATS score against a job description
---

# Upload a resume and get an ATS score against a job description

A candidate uploads a resume (PDF or image), picks a predefined role or pastes a custom job
description, and gets back a parsed resume plus an ATS score with a breakdown.

## Acceptance criteria

- `POST /api/resume/analyze` accepts a PDF, JPG, PNG or WEBP file up to 10 MB in the `resume` field.
- The request takes either `jd_key` (a predefined role) or `jd_text` (a custom job description).
- The response has the parsed resume, a 0-100 ATS score, the heuristic breakdown, and matched and missing keywords.
- When the score is below 65, the response also has improvement suggestions.
