-- Allow 'bicycle' journey mode alongside walk, bike (motorcycle), scooter, and car.
-- Safe and idempotent for existing databases; skips constraint rebuild if already updated.

DO $$
BEGIN
  IF to_regclass('journeys') IS NULL THEN
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'journeys_mode_check'
      AND conrelid = 'journeys'::regclass
      AND pg_get_constraintdef(oid) NOT LIKE '%bicycle%'
  ) THEN
    ALTER TABLE journeys DROP CONSTRAINT journeys_mode_check;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'journeys_mode_check' AND conrelid = 'journeys'::regclass
  ) THEN
    ALTER TABLE journeys
      ADD CONSTRAINT journeys_mode_check
      CHECK (mode IN ('walk', 'bicycle', 'bike', 'scooter', 'car'));
  END IF;
END $$;
