-- 001_init: accounts, sessions, credits, payments, bring-your-own-key, resume analyses and interviews.
--
-- Migrations are applied in file-name order by db/migrate.js, each inside one transaction, and recorded with a
-- SHA-256 checksum in schema_migrations. Never edit a migration that has been applied anywhere: the server refuses to
-- start when an applied file's checksum changes. Add a new numbered file instead.
-- No secrets, no real user data and no environment-specific values belong in these files.

CREATE TABLE users (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email               TEXT NOT NULL CHECK (length(email) <= 254),
    name                TEXT CHECK (length(name) <= 100),
    password_hash       TEXT NOT NULL,
    email_verified_at   TIMESTAMPTZ,
    credits             INTEGER NOT NULL DEFAULT 0 CHECK (credits >= 0),
    free_credit_granted BOOLEAN NOT NULL DEFAULT FALSE,
    is_admin            BOOLEAN NOT NULL DEFAULT FALSE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One account per address, whatever the case.
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

-- Login sessions. The browser holds a random token; only its SHA-256 is stored, so a database leak can't be replayed.
CREATE TABLE sessions (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash   TEXT NOT NULL UNIQUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at   TIMESTAMPTZ NOT NULL,
    user_agent   TEXT,
    ip           TEXT
);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);

-- One-time links sent by email: verify the address, or reset the password. Stored hashed, like sessions.
CREATE TABLE email_tokens (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    purpose    TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at    TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX email_tokens_user_id_idx ON email_tokens (user_id);

-- Every change to a user's credits, with the balance after it. users.credits is the running total; both are written
-- in the same transaction. (reason, ref) is unique, so a payment or a refund can never be counted twice.
CREATE TABLE credit_ledger (
    id            BIGSERIAL PRIMARY KEY,
    user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    delta         INTEGER NOT NULL CHECK (delta <> 0),
    reason        TEXT NOT NULL CHECK (reason IN ('free_credit', 'purchase', 'interview', 'refund', 'admin')),
    ref           TEXT,
    balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX credit_ledger_user_id_idx ON credit_ledger (user_id, created_at DESC);
CREATE UNIQUE INDEX credit_ledger_reason_ref_key ON credit_ledger (reason, ref) WHERE ref IS NOT NULL;

-- Razorpay orders and payments. Kept when an account is deleted (user_id becomes NULL) for accounting.
CREATE TABLE payments (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID REFERENCES users (id) ON DELETE SET NULL,
    provider     TEXT NOT NULL DEFAULT 'razorpay',
    order_id     TEXT NOT NULL UNIQUE,
    payment_id   TEXT UNIQUE,
    pack_id      TEXT NOT NULL,
    credits      INTEGER NOT NULL CHECK (credits > 0),
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    currency     TEXT NOT NULL DEFAULT 'INR',
    status       TEXT NOT NULL CHECK (status IN ('created', 'paid', 'failed')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    paid_at      TIMESTAMPTZ
);
CREATE INDEX payments_user_id_idx ON payments (user_id, created_at DESC);

-- Bring your own Gemini key. Encrypted with AES-256-GCM using ENCRYPTION_KEY (never stored in the database); only the
-- last 4 characters are ever shown back.
CREATE TABLE user_api_keys (
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    provider     TEXT NOT NULL DEFAULT 'gemini' CHECK (provider IN ('gemini')),
    ciphertext   TEXT NOT NULL,
    iv           TEXT NOT NULL,
    auth_tag     TEXT NOT NULL,
    last4        TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at TIMESTAMPTZ,
    PRIMARY KEY (user_id, provider)
);

-- A resume scored against a job description. result holds the full response shown on the ATS screen.
CREATE TABLE resume_analyses (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    job_title  TEXT NOT NULL,
    jd_key     TEXT,
    ats_score  INTEGER CHECK (ats_score BETWEEN 0 AND 100),
    result     JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX resume_analyses_user_id_idx ON resume_analyses (user_id, created_at DESC);

-- A practice interview. mode 'credit' spent one credit (refunded if it never started); 'byok' used the user's own key.
CREATE TABLE interviews (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    analysis_id      UUID REFERENCES resume_analyses (id) ON DELETE SET NULL,
    mode             TEXT NOT NULL CHECK (mode IN ('credit', 'byok')),
    status           TEXT NOT NULL DEFAULT 'started'
                         CHECK (status IN ('started', 'completed', 'failed', 'abandoned')),
    job_title        TEXT,
    started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    ended_at         TIMESTAMPTZ,
    duration_seconds INTEGER CHECK (duration_seconds >= 0),
    transcript       JSONB,
    evaluation       JSONB,
    overall_score    NUMERIC(4, 1),
    credit_refunded  BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX interviews_user_id_idx ON interviews (user_id, started_at DESC);
