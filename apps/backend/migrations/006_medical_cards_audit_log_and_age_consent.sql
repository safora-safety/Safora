-- SAFORA V2 Phase 6 Migration (idempotent)
-- Covers: MED-1 (encrypted medical_cards), staff_audit_log, AGE-1 (18+ & unbundled consents), AGE-2 (dormant parent_links)

-- 1. MED-1: Application-level AES-256-GCM encrypted emergency medical cards
CREATE TABLE IF NOT EXISTS medical_cards (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  payload_enc TEXT NOT NULL,
  iv TEXT NOT NULL,
  tag TEXT NOT NULL,
  key_version SMALLINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 2. Sensitive-access audit log (required for staff medical card views & ADM-1)
CREATE TABLE IF NOT EXISTS staff_audit_log (
  id BIGSERIAL PRIMARY KEY,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(60) NOT NULL,
  target_type VARCHAR(40) NOT NULL,
  target_id INTEGER,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_staff_audit_log_target
  ON staff_audit_log (target_type, target_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_staff_audit_log_actor
  ON staff_audit_log (actor_id, created_at DESC);

-- 3. AGE-1: 18+ confirmation boolean + unbundled DPDP consents on users
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS age_confirmed_18_plus BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS age_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS consents JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 4. AGE-2: Dormant parent-consent schema (inactive until post-PUB-4 legal review)
CREATE TABLE IF NOT EXISTS parent_links (
  id SERIAL PRIMARY KEY,
  child_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  consent_method VARCHAR(40),
  consented_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_parent_links_child
  ON parent_links (child_user_id);
CREATE INDEX IF NOT EXISTS idx_parent_links_parent
  ON parent_links (parent_user_id)
  WHERE revoked_at IS NULL;
