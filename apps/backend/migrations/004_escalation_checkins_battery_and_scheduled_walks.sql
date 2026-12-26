-- SAFORA V2 Phase 3 Migration (idempotent)
-- Covers: TRK-4 (lost contact/overdue), TRK-9-lite + TRK-11 (alert_deliveries, sos_escalation_state),
--         TRK-5 (checkins), TRK-10 (battery_warnings), TRK-12 (walk_with_me), TRK-13 (scheduled_walks)

-- 1. Extend journeys with mode, type, escalation_reason & soft-notice timestamps
ALTER TABLE journeys
  ADD COLUMN IF NOT EXISTS mode VARCHAR(12) NOT NULL DEFAULT 'walk',
  ADD COLUMN IF NOT EXISTS type VARCHAR(20) NOT NULL DEFAULT 'safe_walk',
  ADD COLUMN IF NOT EXISTS escalation_reason VARCHAR(30),
  ADD COLUMN IF NOT EXISTS lost_contact_warned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lost_contact_soft_notified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS overdue_warned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS overdue_soft_notified_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'journeys_type_check' AND conrelid = 'journeys'::regclass
  ) THEN
    ALTER TABLE journeys
      ADD CONSTRAINT journeys_type_check CHECK (type IN ('safe_walk', 'walk_with_me'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'journeys_mode_check' AND conrelid = 'journeys'::regclass
  ) THEN
    ALTER TABLE journeys
      ADD CONSTRAINT journeys_mode_check CHECK (mode IN ('walk', 'bike', 'scooter', 'car'));
  END IF;
END $$;

ALTER TABLE sos_alerts
  ADD COLUMN IF NOT EXISTS escalation_reason VARCHAR(30);

-- 2. TRK-9-lite & TRK-11: Per-tier, per-channel delivery ledger & ladder state
CREATE TABLE IF NOT EXISTS alert_deliveries (
  id BIGSERIAL PRIMARY KEY,
  event_id UUID NOT NULL,
  sos_id INTEGER NOT NULL REFERENCES sos_alerts(id) ON DELETE CASCADE,
  contact_id INTEGER REFERENCES trusted_contacts(id) ON DELETE SET NULL,
  tier SMALLINT NOT NULL CHECK (tier IN (1, 2, 3)),
  channel VARCHAR(20) NOT NULL CHECK (channel IN ('fcm', 'sms', 'link')),
  status VARCHAR(20) NOT NULL CHECK (status IN ('queued', 'sent', 'failed', 'delivered', 'acked')),
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TIMESTAMPTZ,
  acked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_alert_deliveries_event_id
  ON alert_deliveries (event_id);

CREATE INDEX IF NOT EXISTS idx_alert_deliveries_sos_tier
  ON alert_deliveries (sos_id, tier);

CREATE UNIQUE INDEX IF NOT EXISTS idx_alert_deliveries_unique_event_contact_channel
  ON alert_deliveries (event_id, contact_id, channel)
  WHERE contact_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS sos_escalation_state (
  sos_id INTEGER PRIMARY KEY REFERENCES sos_alerts(id) ON DELETE CASCADE,
  current_tier SMALLINT NOT NULL DEFAULT 1 CHECK (current_tier IN (1, 2, 3)),
  tier_notified_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  acked_at TIMESTAMPTZ,
  acked_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  all_clear_sent_at TIMESTAMPTZ,
  ladder_exhausted_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE sos_escalation_state
  ADD COLUMN IF NOT EXISTS ladder_exhausted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_sos_escalation_active
  ON sos_escalation_state (tier_notified_at)
  WHERE acked_at IS NULL AND all_clear_sent_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_sos_escalation_active_non_exhausted
  ON sos_escalation_state (tier_notified_at)
  WHERE acked_at IS NULL AND all_clear_sent_at IS NULL AND ladder_exhausted_at IS NULL;

-- 3. TRK-5: Safety Check-In timers
CREATE TABLE IF NOT EXISTS checkins (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason VARCHAR(30),
  due_at TIMESTAMPTZ NOT NULL,
  extensions SMALLINT NOT NULL DEFAULT 0 CHECK (extensions >= 0 AND extensions <= 3),
  contact_ids INTEGER[] NOT NULL DEFAULT '{}',
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resolved', 'escalated', 'cancelled')),
  reminder_sent_at TIMESTAMPTZ,
  due_notified_at TIMESTAMPTZ,
  sos_id INTEGER REFERENCES sos_alerts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at TIMESTAMPTZ
);

ALTER TABLE checkins
  ADD COLUMN IF NOT EXISTS due_notified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS sos_id INTEGER REFERENCES sos_alerts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_checkins_active_due
  ON checkins (due_at)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_checkins_user_status
  ON checkins (user_id, status);

-- 4. TRK-10: Battery dead-man's switch warnings
CREATE TABLE IF NOT EXISTS battery_warnings (
  id BIGSERIAL PRIMARY KEY,
  journey_id INTEGER NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
  battery_level SMALLINT NOT NULL CHECK (battery_level >= 0 AND battery_level <= 100),
  sent BOOLEAN NOT NULL DEFAULT false,
  cancelled BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (journey_id, battery_level)
);

-- 5. TRK-13: Scheduled Safe Walk reminders (local notification schedules synced per user)
CREATE TABLE IF NOT EXISTS scheduled_walks (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  destination_lat DOUBLE PRECISION,
  destination_lng DOUBLE PRECISION,
  destination_label TEXT,
  day_of_week SMALLINT[] NOT NULL DEFAULT '{}',
  time_of_day TIME NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_scheduled_walks_user
  ON scheduled_walks (user_id, active);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'scheduled_walks_coords_pair_check' AND conrelid = 'scheduled_walks'::regclass
  ) THEN
    ALTER TABLE scheduled_walks
      ADD CONSTRAINT scheduled_walks_coords_pair_check
      CHECK ((destination_lat IS NULL) = (destination_lng IS NULL));
  END IF;
END $$;
