-- SAFORA V2 Completion Migration (idempotent)
-- Covers: LOC-4 (place_audits), MAP-9e (reports EXIF sanity columns), 11th category (damaged_bridge)

-- 1. LOC-4: SafetiPin-style 9-factor place safety audits
CREATE TABLE IF NOT EXISTS place_audits (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  lighting SMALLINT NOT NULL CHECK (lighting BETWEEN 1 AND 5),
  openness SMALLINT NOT NULL CHECK (openness BETWEEN 1 AND 5),
  visibility SMALLINT NOT NULL CHECK (visibility BETWEEN 1 AND 5),
  crowd SMALLINT NOT NULL CHECK (crowd BETWEEN 1 AND 5),
  security SMALLINT NOT NULL CHECK (security BETWEEN 1 AND 5),
  walkpath SMALLINT NOT NULL CHECK (walkpath BETWEEN 1 AND 5),
  public_transport SMALLINT NOT NULL CHECK (public_transport BETWEEN 1 AND 5),
  gender_usage SMALLINT NOT NULL CHECK (gender_usage BETWEEN 1 AND 5),
  feeling SMALLINT NOT NULL CHECK (feeling BETWEEN 1 AND 5),
  overall_score NUMERIC(3,2) NOT NULL CHECK (overall_score >= 1 AND overall_score <= 5),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_place_audits_location_gist
  ON place_audits USING GIST (location);

CREATE INDEX IF NOT EXISTS idx_place_audits_created_desc
  ON place_audits (created_at DESC);

-- 2. MAP-9e: Non-blocking photo EXIF sanity check flags & metadata on reports
ALTER TABLE reports
  ADD COLUMN IF NOT EXISTS exif_flagged BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS exif_metadata JSONB;

-- 3. Ensure no stale CHECK constraint on reports.category blocks 'damaged_bridge'
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname, pg_get_constraintdef(oid) AS def
    FROM pg_constraint
    WHERE conrelid = 'reports'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%category%'
      AND pg_get_constraintdef(oid) NOT ILIKE '%damaged_bridge%'
  LOOP
    EXECUTE format('ALTER TABLE reports DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
