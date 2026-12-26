---
type: Story
status: To Do
summary: Interview evaluation requires a job description and returns an overall score
---

# Interview evaluation requires a job description and returns an overall score

The post-interview report needs a single headline number. The evaluation prompt is also useless
without the role being interviewed for, and today a missing `jobDescription` is sent to the model as
"undefined". The model also sometimes returns a hiring signal outside the allowed list, which breaks
the badge on the report page.

## Acceptance criteria

- `POST /api/interview/evaluate` returns 400 with the error "jobDescription is required." when `jobDescription` is missing or blank.
- A successful response includes `overall_score`: the average of the five values in `scores`, rounded to one decimal.
- A successful response always has `hiring_signal` set to one of `strong_yes`, `yes`, `maybe`, `no`, `strong_no`; any other value from the model is replaced with `maybe`.
