---
type: Task
status: To Do
summary: Clear error when Gemini returns an empty resume parse
---

# Clear error when Gemini returns an empty resume parse

For blurry images Gemini sometimes returns an empty response. The parser then fails with a confusing
"Unexpected end of JSON input" message.

## Acceptance criteria

- An empty Gemini response gives the error "Could not read the resume. Try a clearer file."
- A parsed result without a `name` field gives the same error.
- Other parse failures keep the current error message.
