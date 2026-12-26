---
type: Task
status: To Do
summary: Count maths and statistics degrees as relevant in the ATS education score
---

# Count maths and statistics degrees as relevant in the ATS education score

The education score in `server/utils/atsScorer.js` gives 3 points for a relevant degree, but the list
of relevant fields misses mathematics and statistics, which matter for the data scientist role.

## Acceptance criteria

- A degree whose field contains "math" or "statistic" counts as relevant.
- The list of relevant fields lives in one place and is easy to extend.
- Other parts of the ATS score are not changed.
