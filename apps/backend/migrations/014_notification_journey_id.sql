-- SAFORA V2 Migration 014 (idempotent)
-- Adds optional journey_id linkage to notifications so Safe Walk / watchdog /
-- low-battery alerts deep-link cleanly to the exact journey.

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS journey_id INTEGER REFERENCES journeys(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_journey_id
  ON notifications (journey_id)
  WHERE journey_id IS NOT NULL;
