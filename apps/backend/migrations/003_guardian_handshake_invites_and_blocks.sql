-- SAFORA V2 Phase 2 Migration (idempotent)
-- Covers: ACC-5 Verified Guardian Handshake (invites, revocation, priority tiers, guardian blocks)

-- 1. Extend trusted_contacts with handshake lifecycle & priority tier
ALTER TABLE trusted_contacts
  ALTER COLUMN status SET DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS language VARCHAR(5) NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS priority_tier SMALLINT NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'trusted_contacts_priority_tier_check'
      AND conrelid = 'trusted_contacts'::regclass
  ) THEN
    ALTER TABLE trusted_contacts
      ADD CONSTRAINT trusted_contacts_priority_tier_check
      CHECK (priority_tier IN (1, 2, 3));
  END IF;
END $$;

-- Backfill accepted_at for already accepted rows
UPDATE trusted_contacts
SET accepted_at = COALESCE(accepted_at, created_at, CURRENT_TIMESTAMP)
WHERE status = 'accepted' AND accepted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_trusted_contacts_guardian_status
  ON trusted_contacts (guardian_user_id, status)
  WHERE guardian_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trusted_contacts_user_status
  ON trusted_contacts (user_id, status);

-- 2. Single-use hashed guardian invitation tokens (7-day expiry)
CREATE TABLE IF NOT EXISTS guardian_invites (
  id UUID PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES trusted_contacts(id) ON DELETE CASCADE,
  channel VARCHAR(20) NOT NULL CHECK (channel IN ('app', 'email')),
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_guardian_invites_contact_created
  ON guardian_invites (contact_id, created_at DESC);

-- 3. Guardian "I don't know this person" blocks
CREATE TABLE IF NOT EXISTS guardian_blocks (
  id BIGSERIAL PRIMARY KEY,
  guardian_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (guardian_user_id, blocked_user_id)
);

CREATE INDEX IF NOT EXISTS idx_guardian_blocks_guardian
  ON guardian_blocks (guardian_user_id);
