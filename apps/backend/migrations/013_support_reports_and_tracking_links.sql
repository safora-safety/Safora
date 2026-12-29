-- SAFORA V2 Phase 9 Migration (idempotent)
-- Covers:
--   PUB-5: support_reports (in-app "Report a Problem" / feedback queue)
--   TRK-6: tracking_links (revocable, short-lived guardian web live-tracking links)

-- 1. In-app support / problem reports
CREATE TABLE IF NOT EXISTS support_reports (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  category VARCHAR(32) NOT NULL DEFAULT 'bug'
    CHECK (category IN ('bug', 'safety', 'account', 'map', 'suggestion', 'other')),
  subject VARCHAR(160) NOT NULL,
  description TEXT NOT NULL,
  device_info VARCHAR(240),
  app_version VARCHAR(40),
  status VARCHAR(20) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'resolved', 'dismissed')),
  admin_note TEXT,
  resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_support_reports_status_created
  ON support_reports (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_reports_user_created
  ON support_reports (user_id, created_at DESC)
  WHERE user_id IS NOT NULL;

-- 2. TRK-6: Guardian web live-tracking links (token stored as SHA-256 hash only)
CREATE TABLE IF NOT EXISTS tracking_links (
  id BIGSERIAL PRIMARY KEY,
  journey_id INTEGER NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  label VARCHAR(80),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  view_count INTEGER NOT NULL DEFAULT 0,
  last_viewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_tracking_links_journey_active
  ON tracking_links (journey_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_tracking_links_expires
  ON tracking_links (expires_at);
