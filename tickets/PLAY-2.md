---
type: Bug
status: Done
summary: Interview evaluation fails with "no transcript" after a voice interview
---

# Interview evaluation fails with "no transcript" after a voice interview

After a live voice interview with Alex, the evaluation step sometimes said there was no transcript,
even though the candidate had answered questions.

## Acceptance criteria

- The live interview hook records both interviewer and candidate turns in the transcript.
- `POST /api/interview/evaluate` gets a non-empty transcript after a normal interview.
- An empty transcript still returns 400 with "Transcript is empty."
