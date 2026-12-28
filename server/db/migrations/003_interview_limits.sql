-- fail_refund: this interview's credit came back because the browser said the call failed (POST /:id/fail), as opposed
-- to our own refund when no Gemini token could be made. Only the browser's kind is limited to one a week per user.
ALTER TABLE interviews ADD COLUMN fail_refund BOOLEAN NOT NULL DEFAULT FALSE;

-- The daily cap on credit interviews counts the last 24 hours across all users.
CREATE INDEX interviews_started_at_idx ON interviews (started_at);
