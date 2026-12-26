-- SAFORA V2 Phase 8 Migration (idempotent)
-- Covers: WX-1 (weather_cache), WX-2 / LOC-3 (advisories), MAP-7 / 7b (safe_places, safe_stops), ADM-1 (sos_events)

-- 1. WX-1: Open-Meteo 15-min weather cache (~1 km grid cell)
CREATE TABLE IF NOT EXISTS weather_cache (
  grid_cell TEXT PRIMARY KEY,
  conditions JSONB NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_weather_cache_fetched_at
  ON weather_cache (fetched_at);

-- 2. WX-2 / LOC-3: Time-limited advisories (USGS earthquakes, Sachet CAP, manual admin)
CREATE TABLE IF NOT EXISTS advisories (
  id BIGSERIAL PRIMARY KEY,
  source VARCHAR(20) NOT NULL CHECK (source IN ('usgs', 'sachet', 'manual')),
  external_id TEXT,
  event VARCHAR(60),
  severity VARCHAR(12) NOT NULL DEFAULT 'moderate' CHECK (severity IN ('minor', 'moderate', 'severe', 'extreme')),
  urgency VARCHAR(12) NOT NULL DEFAULT 'expected' CHECK (urgency IN ('past', 'future', 'expected', 'immediate')),
  headline TEXT NOT NULL,
  description TEXT,
  center_lat DOUBLE PRECISION,
  center_lng DOUBLE PRECISION,
  radius_km DOUBLE PRECISION,
  effective_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT advisories_coords_pair_check CHECK ((center_lat IS NULL) = (center_lng IS NULL)),
  CONSTRAINT advisories_radius_pos_check CHECK (radius_km IS NULL OR radius_km > 0),
  CONSTRAINT advisories_window_check CHECK (expires_at > effective_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_advisories_source_external_unique
  ON advisories (source, external_id)
  WHERE external_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_advisories_active_expires
  ON advisories (expires_at DESC);

CREATE INDEX IF NOT EXISTS idx_advisories_created_desc
  ON advisories (created_at DESC);

-- 3. MAP-7: OSM-sourced safe places (police, hospitals, clinics, pharmacies, 24h shops)
CREATE TABLE IF NOT EXISTS safe_places (
  id BIGSERIAL PRIMARY KEY,
  osm_id TEXT UNIQUE,
  type VARCHAR(24) NOT NULL CHECK (type IN ('police', 'hospital', 'clinic', 'pharmacy', 'shop_24h')),
  name TEXT NOT NULL,
  phone TEXT,
  opening_hours TEXT,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_safe_places_location_gist
  ON safe_places USING GIST (location);

-- 4. MAP-7b: Physically verified local "Safe Stop" venues
CREATE TABLE IF NOT EXISTS safe_stops (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  category VARCHAR(40),
  address TEXT,
  phone TEXT,
  opening_hours TEXT,
  help_note TEXT,
  verified_at TIMESTAMPTZ,
  verified_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE safe_stops
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX IF NOT EXISTS idx_safe_stops_location_gist
  ON safe_stops USING GIST (location);

-- 5. ADM-1: SOS dispatch timeline events & responder assignment metadata
ALTER TABLE sos_alerts
  ADD COLUMN IF NOT EXISTS assigned_responder_name VARCHAR(150),
  ADD COLUMN IF NOT EXISTS assigned_responder_phone VARCHAR(40),
  ADD COLUMN IF NOT EXISTS is_false_alarm BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  ALTER TABLE sos_alerts
    ADD CONSTRAINT sos_alerts_status_check CHECK (status IN ('dispatched', 'acknowledged', 'resolved'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS sos_events (
  id BIGSERIAL PRIMARY KEY,
  sos_id INTEGER NOT NULL REFERENCES sos_alerts(id) ON DELETE CASCADE,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  event_type VARCHAR(30) NOT NULL CHECK (event_type IN ('assigned', 'note', 'callback_attempt', 'false_alarm', 'status_change')),
  note TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sos_events_sos_created
  ON sos_events (sos_id, created_at ASC);
