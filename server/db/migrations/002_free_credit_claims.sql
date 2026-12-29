-- One free credit per inbox, ever. Holds a one-way hash of the normalized email (lowercase, no "+tag", no dots for
-- Gmail), and nothing else, so it can outlive the account: deleting the account and signing up again, or using
-- name+1@gmail.com, name+2@gmail.com..., doesn't earn another free interview.
CREATE TABLE free_credit_claims (
  email_hash text PRIMARY KEY,
  claimed_at timestamptz NOT NULL DEFAULT now()
);
