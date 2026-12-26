-- SAFORA V2 Phase 7 Migration (idempotent)
-- Covers: CHT-1 (journey/SOS threads), CHT-2 (mutual-consent 1:1 contacts & text), CHT-3 (signed media metadata)

-- 1. Mutual-consent chat contacts
CREATE TABLE IF NOT EXISTS contacts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'blocked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, contact_user_id),
  CONSTRAINT contacts_no_self_check CHECK (user_id <> contact_user_id)
);

CREATE INDEX IF NOT EXISTS idx_contacts_contact_status
  ON contacts (contact_user_id, status);

-- 2. Chat threads (journey, sos, or direct 1:1)
CREATE TABLE IF NOT EXISTS threads (
  id UUID PRIMARY KEY,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('journey', 'sos', 'direct')),
  ref_id INTEGER,
  user_a INTEGER REFERENCES users(id) ON DELETE CASCADE,
  user_b INTEGER REFERENCES users(id) ON DELETE CASCADE,
  muted_by INTEGER[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_message_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  CONSTRAINT threads_shape_check CHECK (
    (kind IN ('journey', 'sos') AND ref_id IS NOT NULL AND user_a IS NULL AND user_b IS NULL)
    OR (kind = 'direct' AND ref_id IS NULL AND user_a IS NOT NULL AND user_b IS NOT NULL AND user_a < user_b)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_threads_kind_ref_unique
  ON threads (kind, ref_id)
  WHERE kind IN ('journey', 'sos') AND ref_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_threads_direct_pair_unique
  ON threads (LEAST(user_a, user_b), GREATEST(user_a, user_b))
  WHERE kind = 'direct' AND user_a IS NOT NULL AND user_b IS NOT NULL;

-- 3. Chat messages (idempotent per thread via client_id)
CREATE TABLE IF NOT EXISTS messages (
  id BIGSERIAL PRIMARY KEY,
  thread_id UUID NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  client_id UUID NOT NULL,
  kind VARCHAR(12) NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'quick', 'system', 'voice', 'image')),
  body VARCHAR(2000),
  media_url TEXT,
  media_public_id TEXT,
  media_resource_type VARCHAR(16),
  media_format VARCHAR(16),
  media_seconds SMALLINT,
  media_bytes INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  delivered_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  UNIQUE (thread_id, client_id)
);

CREATE INDEX IF NOT EXISTS idx_messages_thread_created
  ON messages (thread_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_messages_sender_created
  ON messages (sender_id, created_at DESC)
  WHERE media_bytes IS NOT NULL;

-- Track SOS resolution time for accurate 24h chat thread close calculation
ALTER TABLE sos_alerts
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;
