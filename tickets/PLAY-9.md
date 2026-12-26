---
type: Task
status: To Do
summary: Make the resume parser retry count configurable
---

# Make the resume parser retry count configurable

Builds on PLAY-8. One retry is not always enough when Gemini is busy. Make the number of parse
attempts configurable and log each failed attempt.

## Acceptance criteria

- The number of parse attempts comes from `RESUME_PARSE_ATTEMPTS` (default 2).
- Each failed attempt is logged with its attempt number.
- The final error message says how many attempts were made.
