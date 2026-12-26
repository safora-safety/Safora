-- SAFORA V2 Phase 1 Migration (idempotent)
-- Covers: ACC-1..4 (Brevo E-mail & OTP), SEC-5 (Refresh tokens & token_version), SEC-6 (SOS anonymization on delete)

-- 1. User verification, bounce tracking, session versioning & language
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS email_bounced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS language VARCHAR(5) NOT NULL DEFAULT 'en';

-- Auto-mark existing verified Google accounts as email-verified
UPDATE users
SET email_verified_at = COALESCE(email_verified_at, created_at, CURRENT_TIMESTAMP)
WHERE auth_provider = 'google'
  AND google_id IS NOT NULL
  AND email_verified_at IS NULL;

-- 2. Hashed OTP codes (HMAC-SHA-256 with server secret)
CREATE TABLE IF NOT EXISTS otp_codes (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL,
  purpose VARCHAR(20) NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  code_hash TEXT NOT NULL,
  attempts SMALLINT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_otp_codes_email_purpose_created
  ON otp_codes (email, purpose, created_at DESC);

-- 3. Transactional e-mail outbox with daily cap guard & retry state
CREATE TABLE IF NOT EXISTS email_outbox (
  id BIGSERIAL PRIMARY KEY,
  to_email VARCHAR(255) NOT NULL,
  template VARCHAR(40) NOT NULL,
  vars JSONB NOT NULL DEFAULT '{}'::jsonb,
  priority SMALLINT NOT NULL DEFAULT 2,
  status VARCHAR(12) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
  attempts SMALLINT NOT NULL DEFAULT 0,
  last_error TEXT,
  provider_id TEXT,
  scheduled_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_email_outbox_status_sched
  ON email_outbox (status, priority ASC, scheduled_at ASC);

CREATE INDEX IF NOT EXISTS idx_email_outbox_sent_at
  ON email_outbox (sent_at)
  WHERE status = 'sent';

-- 4. Rotating refresh tokens (SHA-256 hashed, family reuse detection)
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id UUID NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  replaced_by BIGINT REFERENCES refresh_tokens(id) ON DELETE SET NULL,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_active
  ON refresh_tokens (user_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family
  ON refresh_tokens (family_id);

-- 5. SEC-6: Allow anonymized SOS statistics to survive account deletion
ALTER TABLE sos_alerts
  ALTER COLUMN user_id DROP NOT NULL;

DO $$
DECLARE
  fk_name text;
  fk_del_type text;
BEGIN
  SELECT tc.constraint_name, rc.delete_rule INTO fk_name, fk_del_type
  FROM information_schema.table_constraints tc
  JOIN information_schema.referential_constraints rc
    ON tc.constraint_name = rc.constraint_name
   AND tc.table_schema = rc.constraint_schema
  JOIN information_schema.key_column_usage kcu
    ON tc.constraint_name = kcu.constraint_name
   AND tc.table_schema = kcu.table_schema
  JOIN information_schema.constraint_column_usage ccu
    ON tc.constraint_name = ccu.constraint_name
   AND tc.table_schema = ccu.table_schema
  WHERE tc.table_schema = current_schema()
    AND tc.table_name = 'sos_alerts'
    AND tc.constraint_type = 'FOREIGN KEY'
    AND kcu.column_name = 'user_id'
    AND ccu.table_name = 'users'
  LIMIT 1;

  IF fk_name IS NOT NULL AND fk_del_type IS DISTINCT FROM 'SET NULL' THEN
    EXECUTE format('ALTER TABLE sos_alerts DROP CONSTRAINT %I', fk_name);
    ALTER TABLE sos_alerts
      ADD CONSTRAINT sos_alerts_user_id_fkey
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
  ELSIF fk_name IS NULL THEN
    ALTER TABLE sos_alerts
      ADD CONSTRAINT sos_alerts_user_id_fkey
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END $$;
