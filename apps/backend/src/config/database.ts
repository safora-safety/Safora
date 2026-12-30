// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Pool } = require("pg");
import dns from "dns";
import dotenv from "dotenv";
import { seedRealAdminData } from "./seedService";
import { SystemLogService } from "../services/systemLogService";
dotenv.config();

const connectionString =
  process.env.DATABASE_URL || process.env.DATABASE_URL_DIRECT || "";

function parseConnectionString(connStr: string) {
  try {
    const url = new URL(connStr);
    return {
      host: url.hostname,
      port: url.port ? parseInt(url.port, 10) : 5432,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname ? url.pathname.replace(/^\//, "") : undefined,
    };
  } catch {
    return null;
  }
}

const publicDnsResolver =
  process.env.USE_PUBLIC_DNS_FALLBACK === "true" &&
  process.env.NODE_ENV !== "test" &&
  !process.env.JEST_WORKER_ID
    ? (() => {
        const resolver = new dns.promises.Resolver();
        resolver.setServers(["8.8.8.8", "1.1.1.1", "8.8.4.4"]);
        return resolver;
      })()
    : null;

export async function resolveHostWithFallback(host: string): Promise<string> {
  if (
    !publicDnsResolver ||
    !host ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
    !/^[a-zA-Z0-9.-]+$/.test(host)
  ) {
    return host;
  }

  let timeoutId: NodeJS.Timeout | undefined;
  try {
    const addresses = await Promise.race([
      publicDnsResolver.resolve4(host),
      new Promise<string[]>((_resolve, reject) => {
        timeoutId = setTimeout(() => reject(new Error("DNS timeout")), 3000);
      }),
    ]);
    if (addresses.length > 0) {
      return addresses[0];
    }
  } catch {
    // Fall back to system DNS resolution
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }

  return host;
}

function createDatabasePool(): InstanceType<typeof Pool> {
  const parsed = parseConnectionString(connectionString);

  const rejectUnauthorized = process.env.DB_SSL_REJECT_UNAUTHORIZED !== "false";

  if (parsed && parsed.host) {
    const originalHost = parsed.host;

    return new Pool({
      host: originalHost,
      port: parsed.port,
      user: parsed.user,
      password: parsed.password,
      database: parsed.database,
      ssl: {
        rejectUnauthorized,
        servername: originalHost,
      },
      connectionTimeoutMillis: 25000,
      idleTimeoutMillis: 30000,
    });
  }

  return new Pool({
    connectionString,
    ssl: { rejectUnauthorized },
    connectionTimeoutMillis: 25000,
    idleTimeoutMillis: 30000,
  });
}

export const db = createDatabasePool();
export const pool = db;

// Handle idle connection drops gracefully (Neon serverless scales down to 0)
db.on("error", (err: any) => {
  const msg = `Neon database idle client disconnected: ${err?.message || err}`;
  console.warn(`[WARN] ${msg}`);
  SystemLogService.recordLog("WARN", "database.idle", msg);
});

export async function initDatabase(): Promise<void> {
  let client;
  try {
    client = await db.connect();
  } catch (connErr: unknown) {
    const errMsg = connErr instanceof Error ? connErr.message : String(connErr);
    console.warn(`[WARN] Database initial connection deferred: ${errMsg}`);
    SystemLogService.recordLog(
      "WARN",
      "database.init",
      `Database connection deferred: ${errMsg}`,
    );
    throw connErr;
  }

  try {
    // 1. PostGIS Extension
    try {
      await client.query("CREATE EXTENSION IF NOT EXISTS postgis;");
      console.log("[INFO] PostGIS spatial extension enabled");
    } catch {
      console.log(
        "[WARN] Non-superuser environment; continuing with database initialization",
      );
    }

    // 2. Users Table
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        name VARCHAR(150) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        phone VARCHAR(50),
        password VARCHAR(255) NOT NULL,
        role VARCHAR(50) DEFAULT 'user',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
      ALTER TABLE users ALTER COLUMN password DROP NOT NULL;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS blood_group VARCHAR(10);
      ALTER TABLE users ADD COLUMN IF NOT EXISTS emergency_notes TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS fcm_token TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_provider VARCHAR(50) DEFAULT 'local';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id VARCHAR(255) UNIQUE;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;
    `);

    // 3. Hazard Reports Table (with PostGIS location column & GiST spatial index)
    await client.query(`
      CREATE TABLE IF NOT EXISTS reports (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        category VARCHAR(100) NOT NULL,
        title VARCHAR(200) NOT NULL,
        description TEXT,
        severity INTEGER NOT NULL CHECK (severity >= 1 AND severity <= 5),
        latitude DOUBLE PRECISION NOT NULL,
        longitude DOUBLE PRECISION NOT NULL,
        photo_url TEXT,
        confirmations_count INTEGER DEFAULT 0,
        status VARCHAR(50) DEFAULT 'active',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Ensure location column & confirmations_count exist on reports
    try {
      await client.query(`
        ALTER TABLE reports ADD COLUMN IF NOT EXISTS location GEOGRAPHY(Point, 4326);
        ALTER TABLE reports ADD COLUMN IF NOT EXISTS confirmations_count INTEGER DEFAULT 0;
        ALTER TABLE reports ADD COLUMN IF NOT EXISTS source VARCHAR(50) DEFAULT 'admin_dispatch';
        ALTER TABLE reports ADD COLUMN IF NOT EXISTS resolution_notes TEXT;
      `);

      // Backfill location geography points from lat/lng
      await client.query(`
        UPDATE reports
        SET location = ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography
        WHERE location IS NULL AND longitude IS NOT NULL AND latitude IS NOT NULL;
      `);

      // Create GiST spatial index for O(log N) radius and corridor lookups
      await client.query(`
        CREATE INDEX IF NOT EXISTS reports_location_gist_idx ON reports USING GIST (location);
        CREATE INDEX IF NOT EXISTS reports_status_idx ON reports (status);
      `);
      console.log(
        "[INFO] PostGIS geography column and GiST index verified on reports table",
      );
    } catch (spatialErr) {
      console.log("[WARN] PostGIS spatial column setup warning:", spatialErr);
    }

    // 4. Trusted Contacts Table
    await client.query(`
      CREATE TABLE IF NOT EXISTS trusted_contacts (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name VARCHAR(150) NOT NULL,
        phone VARCHAR(50) NOT NULL,
        relationship VARCHAR(50),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
      ALTER TABLE trusted_contacts ADD COLUMN IF NOT EXISTS email VARCHAR(255);
      ALTER TABLE trusted_contacts ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'pending';
      ALTER TABLE trusted_contacts ALTER COLUMN status SET DEFAULT 'pending';
      ALTER TABLE trusted_contacts ADD COLUMN IF NOT EXISTS guardian_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_trusted_contacts_user_id ON trusted_contacts(user_id);
      CREATE INDEX IF NOT EXISTS idx_trusted_contacts_guardian ON trusted_contacts(guardian_user_id);
    `);

    // 5. Safe Walk Journeys Table
    await client.query(`
      CREATE TABLE IF NOT EXISTS journeys (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        origin_lat DOUBLE PRECISION NOT NULL,
        origin_lng DOUBLE PRECISION NOT NULL,
        dest_lat DOUBLE PRECISION NOT NULL,
        dest_lng DOUBLE PRECISION NOT NULL,
        origin GEOGRAPHY(Point, 4326),
        destination GEOGRAPHY(Point, 4326),
        planned_route JSONB,
        trusted_contact_ids INTEGER[] DEFAULT '{}',
        status VARCHAR(50) DEFAULT 'active',
        started_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        expected_arrival_at TIMESTAMP WITH TIME ZONE,
        ended_at TIMESTAMP WITH TIME ZONE
      );
      CREATE INDEX IF NOT EXISTS idx_journeys_user_status ON journeys(user_id, status);
    `);

    // 6. SOS Alerts Table
    await client.query(`
      CREATE TABLE IF NOT EXISTS sos_alerts (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        journey_id INTEGER REFERENCES journeys(id) ON DELETE SET NULL,
        latitude DOUBLE PRECISION NOT NULL,
        longitude DOUBLE PRECISION NOT NULL,
        location GEOGRAPHY(Point, 4326),
        accuracy DOUBLE PRECISION,
        battery_percentage INTEGER,
        status VARCHAR(50) DEFAULT 'dispatched',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
      ALTER TABLE sos_alerts ADD COLUMN IF NOT EXISTS audio_url TEXT;
      ALTER TABLE sos_alerts ADD COLUMN IF NOT EXISTS is_test BOOLEAN DEFAULT FALSE;
    `);

    // 7. Safety Notifications Table (for Guardians & First Responders)
    await client.query(`
      CREATE TABLE IF NOT EXISTS notifications (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        sender_name VARCHAR(150) NOT NULL,
        sender_phone VARCHAR(50),
        type VARCHAR(50) DEFAULT 'sos_alert',
        title VARCHAR(200) NOT NULL,
        body TEXT NOT NULL,
        latitude DOUBLE PRECISION,
        longitude DOUBLE PRECISION,
        battery_percentage INTEGER,
        audio_url TEXT,
        journey_id INTEGER REFERENCES journeys(id) ON DELETE SET NULL,
        is_test BOOLEAN DEFAULT FALSE,
        is_read BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
      ALTER TABLE notifications ADD COLUMN IF NOT EXISTS sos_alert_id INTEGER;
      ALTER TABLE notifications ADD COLUMN IF NOT EXISTS journey_id INTEGER REFERENCES journeys(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_notifications_sos_alert_id ON notifications(sos_alert_id);
      CREATE INDEX IF NOT EXISTS idx_notifications_journey_id ON notifications(journey_id) WHERE journey_id IS NOT NULL;
    `);

    // 8. V1 — Journey Breadcrumbs Table (live tracking, architecture.md §3)
    await client.query(`
      CREATE TABLE IF NOT EXISTS journey_breadcrumbs (
        id BIGSERIAL PRIMARY KEY,
        journey_id INTEGER NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
        location GEOGRAPHY(Point, 4326) NOT NULL,
        speed REAL,
        battery SMALLINT,
        recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_breadcrumbs_journey
        ON journey_breadcrumbs (journey_id, recorded_at DESC);
    `);

    // 9. V1 — Watchdog state columns on journeys (architecture.md §4/§6)
    await client.query(`
      ALTER TABLE journeys
        ADD COLUMN IF NOT EXISTS last_location GEOGRAPHY(Point, 4326),
        ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS deviated_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMPTZ;
      CREATE INDEX IF NOT EXISTS idx_journeys_active
        ON journeys (status) WHERE status IN ('active', 'deviated');
    `);

    // 10. V1 — Age notice + terms columns on users (tasks.md #10, #11)
    await client.query(`
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS age SMALLINT,
        ADD COLUMN IF NOT EXISTS age_notice_ack BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
    `);

    // 11. V1 — Optional per-report name visibility (anonymous by default)
    await client.query(`
      ALTER TABLE reports
        ADD COLUMN IF NOT EXISTS show_reporter_name BOOLEAN NOT NULL DEFAULT false;
      ALTER TABLE reports
        ALTER COLUMN show_reporter_name SET DEFAULT false;
    `);

    // 12. V1 — SOS alerts source column for watchdog-triggered alerts
    await client.query(`
      ALTER TABLE sos_alerts
        ADD COLUMN IF NOT EXISTS source VARCHAR(50) DEFAULT 'manual';
    `);

    console.log(
      "[INFO] V1 schema extensions applied (breadcrumbs, watchdog, age/terms)",
    );

    // 12b. V2 Phase 0 — Unique report confirmations & abuse-flag moderation queue
    await client.query(`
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
    `);

    console.log(
      "[INFO] V2 Phase 0 tables verified (report_confirmations, abuse_flags)",
    );

    // 12c. V2 Phase 1 — Brevo E-mail, OTP, Refresh Tokens & SOS anonymization FK
    await client.query(`
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS email_bounced_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS language VARCHAR(5) NOT NULL DEFAULT 'en';

      UPDATE users
      SET email_verified_at = COALESCE(email_verified_at, created_at, CURRENT_TIMESTAMP)
      WHERE auth_provider = 'google'
        AND google_id IS NOT NULL
        AND email_verified_at IS NULL;

      CREATE TABLE IF NOT EXISTS otp_codes (
        id BIGSERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        email VARCHAR(255) NOT NULL,
        purpose VARCHAR(20) NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
        code_hash TEXT NOT NULL,
        attempts SMALLINT NOT NULL DEFAULT 0,
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_otp_codes_email_purpose_created
        ON otp_codes (email, purpose, created_at DESC);

      CREATE TABLE IF NOT EXISTS email_outbox (
        id BIGSERIAL PRIMARY KEY,
        to_email VARCHAR(255) NOT NULL,
        template VARCHAR(40) NOT NULL,
        vars JSONB NOT NULL DEFAULT '{}'::jsonb,
        priority SMALLINT NOT NULL DEFAULT 2,
        status VARCHAR(12) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
        attempts SMALLINT NOT NULL DEFAULT 0,
        last_error TEXT,
        provider_id TEXT,
        scheduled_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        sent_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_email_outbox_status_sched
        ON email_outbox (status, priority ASC, scheduled_at ASC);
      CREATE INDEX IF NOT EXISTS idx_email_outbox_sent_at
        ON email_outbox (sent_at)
        WHERE status = 'sent';

      CREATE TABLE IF NOT EXISTS refresh_tokens (
        id BIGSERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        family_id UUID NOT NULL,
        token_hash CHAR(64) NOT NULL UNIQUE,
        expires_at TIMESTAMPTZ NOT NULL,
        revoked_at TIMESTAMPTZ,
        replaced_by BIGINT REFERENCES refresh_tokens(id) ON DELETE SET NULL,
        user_agent TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_active
        ON refresh_tokens (user_id)
        WHERE revoked_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family
        ON refresh_tokens (family_id);

      ALTER TABLE sos_alerts ALTER COLUMN user_id DROP NOT NULL;

      DO $$
      DECLARE
        fk_name text;
        fk_del_type text;
      BEGIN
        SELECT tc.constraint_name, rc.delete_rule INTO fk_name, fk_del_type
        FROM information_schema.table_constraints tc
        JOIN information_schema.referential_constraints rc
          ON tc.constraint_name = rc.constraint_name
         AND tc.table_schema = rc.constraint_schema
        JOIN information_schema.key_column_usage kcu
          ON tc.constraint_name = kcu.constraint_name
         AND tc.table_schema = kcu.table_schema
        JOIN information_schema.constraint_column_usage ccu
          ON tc.constraint_name = ccu.constraint_name
         AND tc.table_schema = ccu.table_schema
        WHERE tc.table_schema = current_schema()
          AND tc.table_name = 'sos_alerts'
          AND tc.constraint_type = 'FOREIGN KEY'
          AND kcu.column_name = 'user_id'
          AND ccu.table_name = 'users'
        LIMIT 1;

        IF fk_name IS NOT NULL AND fk_del_type IS DISTINCT FROM 'SET NULL' THEN
          EXECUTE format('ALTER TABLE sos_alerts DROP CONSTRAINT %I', fk_name);
          ALTER TABLE sos_alerts
            ADD CONSTRAINT sos_alerts_user_id_fkey
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
        ELSIF fk_name IS NULL THEN
          ALTER TABLE sos_alerts
            ADD CONSTRAINT sos_alerts_user_id_fkey
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
        END IF;
      END $$;
    `);

    console.log(
      "[INFO] V2 Phase 1 schema verified (otp_codes, email_outbox, refresh_tokens, users auth cols)",
    );

    // 12d. V2 Phase 2 — Verified Guardian Handshake (invites, revocation, priority tiers, blocks)
    await client.query(`
      ALTER TABLE trusted_contacts
        ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS language VARCHAR(5) NOT NULL DEFAULT 'en',
        ADD COLUMN IF NOT EXISTS priority_tier SMALLINT NOT NULL DEFAULT 1;

      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conname = 'trusted_contacts_priority_tier_check'
            AND conrelid = 'trusted_contacts'::regclass
        ) THEN
          ALTER TABLE trusted_contacts
            ADD CONSTRAINT trusted_contacts_priority_tier_check
            CHECK (priority_tier IN (1, 2, 3));
        END IF;
      END $$;

      UPDATE trusted_contacts
      SET accepted_at = COALESCE(accepted_at, created_at, CURRENT_TIMESTAMP)
      WHERE status = 'accepted' AND accepted_at IS NULL;

      CREATE INDEX IF NOT EXISTS idx_trusted_contacts_guardian_status
        ON trusted_contacts (guardian_user_id, status)
        WHERE guardian_user_id IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_trusted_contacts_user_status
        ON trusted_contacts (user_id, status);

      CREATE TABLE IF NOT EXISTS guardian_invites (
        id UUID PRIMARY KEY,
        contact_id INTEGER NOT NULL REFERENCES trusted_contacts(id) ON DELETE CASCADE,
        channel VARCHAR(20) NOT NULL CHECK (channel IN ('app', 'email')),
        token_hash CHAR(64) NOT NULL UNIQUE,
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_guardian_invites_contact_created
        ON guardian_invites (contact_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS guardian_blocks (
        id BIGSERIAL PRIMARY KEY,
        guardian_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        blocked_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (guardian_user_id, blocked_user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_guardian_blocks_guardian
        ON guardian_blocks (guardian_user_id);
    `);

    console.log(
      "[INFO] V2 Phase 2 tables verified (guardian_invites, guardian_blocks, trusted_contacts cols)",
    );

    // 12e. V2 Phase 3 — Escalation Engine, Ladder, Check-Ins, Battery Switch, Walk-With-Me, Scheduled Walks
    await client.query(`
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
            ADD CONSTRAINT journeys_mode_check CHECK (mode IN ('walk', 'bicycle', 'bike', 'scooter', 'car'));
        END IF;
      END $$;

      ALTER TABLE sos_alerts
        ADD COLUMN IF NOT EXISTS escalation_reason VARCHAR(30);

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

      CREATE TABLE IF NOT EXISTS battery_warnings (
        id BIGSERIAL PRIMARY KEY,
        journey_id INTEGER NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
        battery_level SMALLINT NOT NULL CHECK (battery_level >= 0 AND battery_level <= 100),
        sent BOOLEAN NOT NULL DEFAULT false,
        cancelled BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (journey_id, battery_level)
      );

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
    `);

    console.log(
      "[INFO] V2 Phase 3 tables verified (alert_deliveries, sos_escalation_state, checkins, battery_warnings, scheduled_walks)",
    );

    // 12f. V2 Phase 4 — Reporter Trust Score (MAP-9c) & Duplicate Detection (MAP-9d)
    await client.query(`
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
    `);

    console.log(
      "[INFO] V2 Phase 4 columns verified (users.trust_score, reports.duplicate_of)",
    );

    // 12g. V2 Phase 6 — Encrypted Medical Cards, Staff Audit Log, AGE-1 & dormant parent_links
    await client.query(`
      CREATE TABLE IF NOT EXISTS medical_cards (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        payload_enc TEXT NOT NULL,
        iv TEXT NOT NULL,
        tag TEXT NOT NULL,
        key_version SMALLINT NOT NULL DEFAULT 1,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS staff_audit_log (
        id BIGSERIAL PRIMARY KEY,
        actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        action VARCHAR(60) NOT NULL,
        target_type VARCHAR(40) NOT NULL,
        target_id INTEGER,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_staff_audit_log_target
        ON staff_audit_log (target_type, target_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_staff_audit_log_actor
        ON staff_audit_log (actor_id, created_at DESC);

      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS age_confirmed_18_plus BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS age_confirmed_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS consents JSONB NOT NULL DEFAULT '{}'::jsonb;

      CREATE TABLE IF NOT EXISTS parent_links (
        id SERIAL PRIMARY KEY,
        child_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        parent_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        consent_method VARCHAR(40),
        consented_at TIMESTAMPTZ,
        revoked_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_parent_links_child
        ON parent_links (child_user_id);
      CREATE INDEX IF NOT EXISTS idx_parent_links_parent
        ON parent_links (parent_user_id)
        WHERE revoked_at IS NULL;
    `);

    console.log(
      "[INFO] V2 Phase 6 tables verified (medical_cards, staff_audit_log, parent_links)",
    );

    // 12h. V2 Phase 7 — Staged Chat (contacts, threads, messages)
    await client.query(`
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

      ALTER TABLE messages
        ADD COLUMN IF NOT EXISTS media_format VARCHAR(16);

      ALTER TABLE sos_alerts
        ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;

      CREATE INDEX IF NOT EXISTS idx_messages_sender_created
        ON messages (sender_id, created_at DESC)
        WHERE media_bytes IS NOT NULL;
    `);

    console.log(
      "[INFO] V2 Phase 7 tables verified (contacts, threads, messages)",
    );

    // 12i. V2 Phase 8 — Weather Cache, Advisories, Safe Places/Stops & SOS Dispatch Events
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS weather_cache (
        grid_cell TEXT PRIMARY KEY,
        conditions JSONB NOT NULL,
        fetched_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_weather_cache_fetched_at
        ON weather_cache (fetched_at);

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

      DO $$
      BEGIN
        ALTER TABLE advisories
          ADD CONSTRAINT advisories_coords_pair_check CHECK ((center_lat IS NULL) = (center_lng IS NULL));
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
      DO $$
      BEGIN
        ALTER TABLE advisories
          ADD CONSTRAINT advisories_radius_pos_check CHECK (radius_km IS NULL OR radius_km > 0);
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
      DO $$
      BEGIN
        ALTER TABLE advisories
          ADD CONSTRAINT advisories_window_check CHECK (expires_at > effective_at);
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_advisories_source_external_unique
        ON advisories (source, external_id)
        WHERE external_id IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_advisories_active_expires
        ON advisories (expires_at DESC);

      CREATE INDEX IF NOT EXISTS idx_advisories_created_desc
        ON advisories (created_at DESC);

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
    `);

    console.log(
      "[INFO] V2 Phase 8 tables verified (weather_cache, advisories, safe_places, safe_stops, sos_events)",
    );

    // 12j. V2 Completion — place_audits (LOC-4), EXIF columns (MAP-9e), damaged_bridge category guard
    await client.query(`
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

      ALTER TABLE reports
        ADD COLUMN IF NOT EXISTS exif_flagged BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS exif_metadata JSONB;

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
    `);

    console.log(
      "[INFO] V2 Completion schema verified (place_audits, reports.exif_flagged/exif_metadata)",
    );

    // 12k. V2 Completion — Profile avatars & 7-day admin-approved account deletion requests
    await client.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_public_id TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_requested_at TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_scheduled_for TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_reason TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_status VARCHAR(24) NOT NULL DEFAULT 'none' CHECK (deletion_status IN ('none', 'pending_review', 'cancelled'));

      CREATE INDEX IF NOT EXISTS idx_users_deletion_status_scheduled
        ON users (deletion_scheduled_for ASC)
        WHERE deletion_status = 'pending_review';
    `);

    console.log(
      "[INFO] V2 Completion schema verified (users avatar_public_id & deletion request columns)",
    );

    // 12l. V2 Completion — Encrypted per-user Calculator Duress PIN & Chat Duress Codeword backup
    await client.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS duress_pin_enc TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS duress_codeword_enc TEXT;
    `);

    console.log(
      "[INFO] V2 Completion schema verified (encrypted safety code backup columns)",
    );

    // 12m. V2 Phase 9 — Support Reports (PUB-5) & Guardian Web Tracking Links (TRK-6)
    await client.query(`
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
    `);
    console.log(
      "[INFO] V2 Phase 9 schema verified (support_reports, tracking_links)",
    );

    // 13. Seed verified safety dataset ONLY on a fresh, completely empty database (never purge or overwrite user data)
    try {
      const countCheck = await client.query("SELECT COUNT(*) FROM reports;");
      const reportCount = parseInt(countCheck.rows[0].count, 10);
      if (shouldSeedDatabase(reportCount)) {
        await seedRealAdminData();
      } else {
        console.log(
          `[INFO] Database already contains ${reportCount} reports; skipping seed.`,
        );
      }
    } catch (seedErr) {
      console.warn("[WARN] Background dataset seeding warning:", seedErr);
    }

    console.log("[INFO] PostgreSQL + PostGIS schema and GiST indexes ready");
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error(`[ERROR] Database initialization failed: ${errorMsg}`);
    throw err;
  } finally {
    if (client) {
      client.release();
    }
  }
}

export function shouldSeedDatabase(reportCount: number): boolean {
  return reportCount === 0;
}
