-- SAFORA V2 Phase 0 Migration (idempotent)
-- Tables: schema_migrations, report_confirmations, abuse_flags

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(255) PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- SEC-3: Unique per-user confirmations & cleared votes on hazard reports
CREATE TABLE IF NOT EXISTS report_confirmations (
  id BIGSERIAL PRIMARY KEY,
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vote VARCHAR(16) NOT NULL DEFAULT 'present' CHECK (vote IN ('present', 'cleared')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (report_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_report_confirmations_report_vote
  ON report_confirmations (report_id, vote);

-- SEC-10: Abuse-flag moderation queue (never auto-suspends accounts)
CREATE TABLE IF NOT EXISTS abuse_flags (
  id BIGSERIAL PRIMARY KEY,
  flagged_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  flagged_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  evidence_report_ids INTEGER[] NOT NULL DEFAULT '{}',
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'actioned', 'dismissed')),
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_abuse_flags_status_created
  ON abuse_flags (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_abuse_flags_flagged_user
  ON abuse_flags (flagged_user_id, status);
