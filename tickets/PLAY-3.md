---
type: Bug
status: Done
summary: ATS score is NaN when the job description has no usable keywords
---

# ATS score is NaN when the job description has no usable keywords

`computeHeuristicATS` in `server/utils/atsScorer.js` divides by `jdKeywords.length` for the keyword,
experience and skills scores. A short custom job description (for example "We need a dev") gives an
empty keyword list after stop words are removed, so every division is 0 / 0 and the total score is
`NaN`. The API then returns `score: null` and the frontend shows a blank score.

## Acceptance criteria

- With an empty keyword list, the keyword, experience-keyword and skills scores are 0, not `NaN`.
- `total_score` is always a number between 0 and 100.
- Scores for normal job descriptions do not change.
