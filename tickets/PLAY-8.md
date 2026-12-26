---
type: Task
status: To Do
summary: Resume parser copes with extra text around the Gemini JSON
---

# Resume parser copes with extra text around the Gemini JSON

`parseResumeWithGemini` in `server/utils/orchestrator.js` only strips code fences. When Gemini adds a
sentence before or after the JSON, parsing fails and the whole analysis errors out.

## Acceptance criteria

- The parser takes the text from the first `{` to the last `}` before parsing.
- If parsing still fails, the request to Gemini is retried once.
- After the retry fails, the error message keeps the first 300 characters of the raw output.
