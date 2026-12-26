-- SAFORA V2 Phase 4 Migration (idempotent)
-- Covers: MAP-9c (users.trust_score), MAP-9d (reports.duplicate_of)

-- 1. MAP-9c: Internal reporter trust score (default 1.0, clamped [0.5, 2.0])
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS trust_score REAL NOT NULL DEFAULT 1.0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_trust_score_check' AND conrelid = 'users'::regclass
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_trust_score_check CHECK (trust_score >= 0.5 AND trust_score <= 2.0);
  END IF;
END $$;

-- 2. MAP-9d: Duplicate / near-duplicate report linkage
ALTER TABLE reports
  ADD COLUMN IF NOT EXISTS duplicate_of INTEGER REFERENCES reports(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'reports_no_self_duplicate_check' AND conrelid = 'reports'::regclass
  ) THEN
    ALTER TABLE reports
      ADD CONSTRAINT reports_no_self_duplicate_check CHECK (duplicate_of IS NULL OR duplicate_of <> id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_reports_duplicate_lookup
  ON reports (category, created_at DESC)
  WHERE status = 'active' AND duplicate_of IS NULL;
