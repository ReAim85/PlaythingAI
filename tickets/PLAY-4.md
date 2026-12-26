---
type: Story
status: Done
summary: Reject custom job descriptions that are too short to score
---

# Reject custom job descriptions that are too short to score

When a user pastes a custom job description, a few words are not enough to score a resume against.
The analyze endpoint should say so up front instead of spending a Gemini and Cerebras call on it.

## Acceptance criteria

- `POST /api/resume/analyze` with a `jd_text` shorter than 80 characters (after trimming) returns 400.
- The error message says the job description is too short and how many characters are needed.
- The trimmed text is what gets passed on to the analysis.
- Requests with `jd_key` are not affected.
