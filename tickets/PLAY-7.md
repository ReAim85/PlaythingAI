---
type: Task
status: To Do
summary: Remove uploaded resumes on every exit path of analyzeResume
---

# Remove uploaded resumes on every exit path of analyzeResume

`analyzeResume` in `server/controllers/resumeController.js` returns early with 400 for a bad or
missing job description, but leaves the uploaded file in `server/uploads`. Clean the controller up so
the uploaded file is removed however the request ends.

## Acceptance criteria

- The uploaded file is deleted after success, after an error, and after every 400 response.
- Reading the job description from the request lives in a small helper.
- Existing validation and responses of the analyze endpoint stay the same.
