-- SAFORA V2 Completion Migration 010 (idempotent)
-- Covers: Profile photo avatars (safora/avatars) & 7-day admin-approved account deletion requests

ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_public_id TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_requested_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_scheduled_for TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_reason TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_status VARCHAR(24) NOT NULL DEFAULT 'none' CHECK (deletion_status IN ('none', 'pending_review', 'cancelled'));

CREATE INDEX IF NOT EXISTS idx_users_deletion_status_scheduled
  ON users (deletion_scheduled_for ASC)
  WHERE deletion_status = 'pending_review';
