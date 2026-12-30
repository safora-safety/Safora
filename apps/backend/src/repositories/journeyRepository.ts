import { db } from "../config/database";
import { JourneyRow } from "../models/Journey";

export interface CreateJourneyData {
  userId: string | number;
  origin: { latitude: number; longitude: number };
  destination: { latitude: number; longitude: number };
  plannedRoute?: [number, number][];
  expectedDurationMinutes: number;
  trustedContactIds: (string | number)[] | null;
  type?: "safe_walk" | "walk_with_me";
  mode?: "walk" | "bicycle" | "bike" | "scooter" | "car";
}

export class JourneyRepository {
  static async create(data: CreateJourneyData): Promise<JourneyRow> {
    const result = await db.query(
      `INSERT INTO journeys (
         user_id, origin_lat, origin_lng, dest_lat, dest_lng,
         origin, destination, planned_route, trusted_contact_ids,
         type, mode,
         status, started_at, expected_arrival_at
       )
       VALUES (
         $1, $2, $3, $4, $5,
         ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography,
         ST_SetSRID(ST_MakePoint($5, $4), 4326)::geography,
         $6, $7, $8, $9, 'active', CURRENT_TIMESTAMP,
         CURRENT_TIMESTAMP + make_interval(mins => $10::int)
       )
       RETURNING *;`,
      [
        data.userId,
        data.origin.latitude,
        data.origin.longitude,
        data.destination.latitude,
        data.destination.longitude,
        JSON.stringify(data.plannedRoute || []),
        data.trustedContactIds,
        data.type || "safe_walk",
        data.mode || "walk",
        data.expectedDurationMinutes,
      ],
    );
    return result.rows[0];
  }

  static async findByIdAndUser(
    journeyId: string | number,
    userId: string | number,
  ): Promise<JourneyRow | null> {
    const result = await db.query(
      `SELECT * FROM journeys WHERE id = $1 AND user_id = $2 LIMIT 1;`,
      [journeyId, userId],
    );
    return result.rows[0] || null;
  }

  static async findById(
    journeyId: string | number,
  ): Promise<JourneyRow | null> {
    const result = await db.query(
      `SELECT *,
              ST_Y(last_location::geometry) AS last_lat,
              ST_X(last_location::geometry) AS last_lng
       FROM journeys
       WHERE id = $1
       LIMIT 1;`,
      [journeyId],
    );
    return result.rows[0] || null;
  }

  static async updateStatus(
    journeyId: string | number,
    userId: string | number,
    status: string,
    isEnd = false,
  ): Promise<JourneyRow | null> {
    const query = isEnd
      ? `UPDATE journeys
         SET status = $1, ended_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND user_id = $3 AND status IN ('active', 'deviated')
         RETURNING *;`
      : `UPDATE journeys
         SET status = $1
         WHERE id = $2 AND user_id = $3
         RETURNING *;`;

    const result = await db.query(query, [status, journeyId, userId]);
    return result.rows[0] || null;
  }

  static async setStatus(
    journeyId: string | number,
    status: string,
  ): Promise<JourneyRow | null> {
    const result = await db.query(
      `UPDATE journeys
       SET status = $1
       WHERE id = $2 AND status IN ('active', 'deviated')
       RETURNING *;`,
      [status, journeyId],
    );
    return result.rows[0] || null;
  }

  // --- Breadcrumb persistence ---

  static async insertBreadcrumb(
    journeyId: number,
    lat: number,
    lng: number,
    speed?: number | null,
    battery?: number | null,
  ): Promise<void> {
    await db.query(
      `INSERT INTO journey_breadcrumbs (journey_id, location, speed, battery)
       VALUES ($1, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography, $4, $5);`,
      [journeyId, lat, lng, speed ?? null, battery ?? null],
    );
  }

  static async updateLastLocation(
    journeyId: number,
    lat: number,
    lng: number,
  ): Promise<{ id: number } | null> {
    const result = await db.query(
      `UPDATE journeys
       SET last_location = ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography,
           last_seen_at = now(),
           lost_contact_warned_at = NULL,
           lost_contact_soft_notified_at = NULL
       WHERE id = $1 AND status IN ('active', 'deviated')
       RETURNING id;`,
      [journeyId, lat, lng],
    );
    return result.rows[0] || null;
  }

  static async extendExpectedArrival(
    journeyId: number,
    minutes: number,
  ): Promise<JourneyRow | null> {
    const result = await db.query(
      `UPDATE journeys
       SET expected_arrival_at = GREATEST(COALESCE(expected_arrival_at, CURRENT_TIMESTAMP), CURRENT_TIMESTAMP) + make_interval(mins => $2::int),
           overdue_warned_at = NULL,
           overdue_soft_notified_at = NULL
       WHERE id = $1 AND status IN ('active', 'deviated') AND escalated_at IS NULL
       RETURNING *;`,
      [journeyId, Math.round(minutes)],
    );
    return result.rows[0] || null;
  }

  // --- Watchdog state ---

  static async setDeviatedAt(journeyId: number, date: Date): Promise<boolean> {
    const result = await db.query(
      `UPDATE journeys
       SET deviated_at = $2
       WHERE id = $1
         AND deviated_at IS NULL
         AND status IN ('active', 'deviated')
       RETURNING id;`,
      [journeyId, date],
    );
    return (result.rowCount ?? 0) > 0;
  }

  static async clearDeviatedAt(journeyId: number): Promise<void> {
    await db.query(`UPDATE journeys SET deviated_at = NULL WHERE id = $1;`, [
      journeyId,
    ]);
  }

  static async setEscalatedAt(journeyId: number, date: Date): Promise<void> {
    await db.query(`UPDATE journeys SET escalated_at = $2 WHERE id = $1;`, [
      journeyId,
      date,
    ]);
  }

  static async claimEscalation(
    journeyId: number,
    reason: "deviation" | "lost_contact" | "overdue" = "deviation",
  ): Promise<boolean> {
    const extraClause =
      reason === "deviation"
        ? "AND deviated_at IS NOT NULL AND deviated_at <= NOW() - INTERVAL '60 seconds'"
        : reason === "lost_contact"
          ? "AND COALESCE(last_seen_at, started_at) <= NOW() - INTERVAL '12 minutes'"
          : "AND expected_arrival_at IS NOT NULL AND expected_arrival_at <= NOW() - INTERVAL '20 minutes'";
    const result = await db.query(
      `UPDATE journeys
       SET escalated_at = CURRENT_TIMESTAMP,
           escalation_reason = $2
       WHERE id = $1
         AND escalated_at IS NULL
         AND status IN ('active', 'deviated')
         AND COALESCE(type, 'safe_walk') = 'safe_walk'
         ${extraClause}
       RETURNING id;`,
      [journeyId, reason],
    );
    return (result.rowCount ?? 0) > 0;
  }

  static async releaseEscalation(journeyId: number): Promise<void> {
    await db.query(
      `UPDATE journeys SET escalated_at = NULL, escalation_reason = NULL WHERE id = $1;`,
      [journeyId],
    );
  }

  static async claimWatchdogFlag(
    journeyId: number,
    column:
      | "lost_contact_warned_at"
      | "lost_contact_soft_notified_at"
      | "overdue_warned_at"
      | "overdue_soft_notified_at",
  ): Promise<boolean> {
    const timeGuards: Record<typeof column, string> = {
      lost_contact_warned_at:
        "AND COALESCE(last_seen_at, started_at) <= NOW() - INTERVAL '3 minutes'",
      lost_contact_soft_notified_at:
        "AND COALESCE(last_seen_at, started_at) <= NOW() - INTERVAL '6 minutes'",
      overdue_warned_at:
        "AND expected_arrival_at IS NOT NULL AND expected_arrival_at <= NOW() - INTERVAL '10 minutes'",
      overdue_soft_notified_at:
        "AND expected_arrival_at IS NOT NULL AND expected_arrival_at <= NOW() - INTERVAL '15 minutes'",
    };
    const guard = timeGuards[column];
    if (!guard) return false;
    const result = await db.query(
      `UPDATE journeys
       SET ${column} = CURRENT_TIMESTAMP
       WHERE id = $1
         AND ${column} IS NULL
         AND escalated_at IS NULL
         AND status IN ('active', 'deviated')
         AND COALESCE(type, 'safe_walk') = 'safe_walk'
         ${guard}
       RETURNING id;`,
      [journeyId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  /**
   * Lightweight query for watchdog boot — returns active/deviated journeys with timing flags.
   */
  static async findActiveForWatchdog(): Promise<
    Array<{
      id: number;
      user_id?: number;
      type?: string | null;
      deviated_at: Date | null;
      last_seen_at?: Date | null;
      started_at?: Date | null;
      expected_arrival_at?: Date | null;
      lost_contact_warned_at?: Date | null;
      lost_contact_soft_notified_at?: Date | null;
      overdue_warned_at?: Date | null;
      overdue_soft_notified_at?: Date | null;
      last_lat: number | null;
      last_lng: number | null;
    }>
  > {
    const result = await db.query(
      `SELECT id, user_id, type, deviated_at, last_seen_at, started_at, expected_arrival_at,
              lost_contact_warned_at, lost_contact_soft_notified_at,
              overdue_warned_at, overdue_soft_notified_at,
              ST_Y(last_location::geometry) AS last_lat,
              ST_X(last_location::geometry) AS last_lng
       FROM journeys
       WHERE status IN ('active', 'deviated') AND escalated_at IS NULL;`,
    );
    return result.rows;
  }

  // --- V1: Updated active journeys for admin radar (returns real last_location) ---

  static async findActiveJourneys(): Promise<
    Array<
      JourneyRow & {
        user_name?: string;
        user_phone?: string;
        user_email?: string;
        last_lat?: number;
        last_lng?: number;
        last_seen_at?: Date | string | null;
        deviated_at?: Date | string | null;
        battery?: number | null;
        speed?: number | null;
      }
    >
  > {
    const result = await db.query(
      `SELECT j.*,
              u.name as user_name, u.phone as user_phone, u.email as user_email,
              ST_Y(j.last_location::geometry) as last_lat,
              ST_X(j.last_location::geometry) as last_lng,
              lb.battery,
              lb.speed
       FROM journeys j
       LEFT JOIN users u ON j.user_id = u.id
       LEFT JOIN LATERAL (
         SELECT jb.battery, jb.speed
         FROM journey_breadcrumbs jb
         WHERE jb.journey_id = j.id
         ORDER BY jb.recorded_at DESC
         LIMIT 1
       ) lb ON TRUE
       WHERE j.status IN ('active', 'deviated')
       ORDER BY j.started_at DESC;`,
    );
    return result.rows;
  }

  static async countAll(status?: string): Promise<number> {
    const query = status
      ? "SELECT COUNT(*) FROM journeys WHERE status = $1;"
      : "SELECT COUNT(*) FROM journeys;";
    const params = status ? [status] : [];
    const result = await db.query(query, params);
    return parseInt(result.rows[0]?.count || "0", 10);
  }

  static async findAll(
    limit = 100,
    status?: string,
    offset = 0,
  ): Promise<
    Array<
      JourneyRow & {
        user_name?: string;
        user_phone?: string;
        user_email?: string;
        last_lat?: number;
        last_lng?: number;
        battery?: number | null;
        speed?: number | null;
      }
    >
  > {
    const query = status
      ? `SELECT j.*, u.name as user_name, u.phone as user_phone, u.email as user_email,
                ST_Y(j.last_location::geometry) as last_lat,
                ST_X(j.last_location::geometry) as last_lng,
                lb.battery,
                lb.speed
         FROM journeys j
         LEFT JOIN users u ON j.user_id = u.id
         LEFT JOIN LATERAL (
           SELECT jb.battery, jb.speed
           FROM journey_breadcrumbs jb
           WHERE jb.journey_id = j.id
           ORDER BY jb.recorded_at DESC
           LIMIT 1
         ) lb ON TRUE
         WHERE j.status = $2
         ORDER BY j.started_at DESC
         LIMIT $1 OFFSET $3;`
      : `SELECT j.*, u.name as user_name, u.phone as user_phone, u.email as user_email,
                ST_Y(j.last_location::geometry) as last_lat,
                ST_X(j.last_location::geometry) as last_lng,
                lb.battery,
                lb.speed
         FROM journeys j
         LEFT JOIN users u ON j.user_id = u.id
         LEFT JOIN LATERAL (
           SELECT jb.battery, jb.speed
           FROM journey_breadcrumbs jb
           WHERE jb.journey_id = j.id
           ORDER BY jb.recorded_at DESC
           LIMIT 1
         ) lb ON TRUE
         ORDER BY j.started_at DESC
         LIMIT $1 OFFSET $2;`;
    const params: any[] = status ? [limit, status, offset] : [limit, offset];
    const result = await db.query(query, params);
    return result.rows;
  }

  static async updateStatusByStaff(
    journeyId: string | number,
    status: string,
  ): Promise<
    | (JourneyRow & {
        user_name?: string;
        user_phone?: string;
        user_email?: string;
        last_lat?: number;
        last_lng?: number;
      })
    | null
  > {
    const isEnd = status === "completed" || status === "cancelled";
    const query = isEnd
      ? `WITH updated AS (
           UPDATE journeys
           SET status = $1, ended_at = CURRENT_TIMESTAMP
           WHERE id = $2
           RETURNING *
         )
         SELECT j.*, u.name as user_name, u.phone as user_phone, u.email as user_email,
                ST_Y(j.last_location::geometry) as last_lat,
                ST_X(j.last_location::geometry) as last_lng
         FROM updated j
         LEFT JOIN users u ON j.user_id = u.id;`
      : `WITH updated AS (
           UPDATE journeys
           SET status = $1, ended_at = NULL
           WHERE id = $2
           RETURNING *
         )
         SELECT j.*, u.name as user_name, u.phone as user_phone, u.email as user_email,
                ST_Y(j.last_location::geometry) as last_lat,
                ST_X(j.last_location::geometry) as last_lng
         FROM updated j
         LEFT JOIN users u ON j.user_id = u.id;`;
    const result = await db.query(query, [status, journeyId]);
    return result.rows[0] || null;
  }

  static async findActiveEscortForGuardian(
    guardianUserId: string | number,
    journeyId?: string | number | null,
  ): Promise<any | null> {
    const hasJourneyFilter = journeyId != null;
    const params: any[] = hasJourneyFilter
      ? [guardianUserId, Number(journeyId)]
      : [guardianUserId];
    const journeyFilter = hasJourneyFilter ? "AND j.id = $2" : "";
    const result = await db.query(
      `SELECT j.*,
              u.name as walker_name, u.phone as walker_phone, u.email as walker_email,
              ST_Y(j.last_location::geometry) as last_lat,
              ST_X(j.last_location::geometry) as last_lng,
              lb.battery,
              lb.speed
       FROM journeys j
       JOIN users u ON j.user_id = u.id
       LEFT JOIN LATERAL (
         SELECT jb.battery, jb.speed
         FROM journey_breadcrumbs jb
         WHERE jb.journey_id = j.id
         ORDER BY jb.recorded_at DESC
         LIMIT 1
       ) lb ON TRUE
       WHERE j.status IN ('active', 'deviated')
         ${journeyFilter}
         AND (
           j.trusted_contact_ids IS NULL
           OR $1 = ANY(j.trusted_contact_ids)
         )
         AND EXISTS (
           SELECT 1
           FROM trusted_contacts tc
           JOIN users gu ON gu.id = tc.guardian_user_id
           WHERE tc.user_id = j.user_id
             AND tc.guardian_user_id = $1
             AND tc.status = 'accepted'
             AND gu.is_active IS NOT FALSE
             AND gu.email_verified_at IS NOT NULL
         )
       ORDER BY j.started_at DESC
       LIMIT 1;`,
      params,
    );
    return result.rows[0] || null;
  }

  static async delete(
    journeyId: string | number,
    userId: string | number,
  ): Promise<boolean> {
    const result = await db.query(
      `DELETE FROM journeys WHERE id = $1 AND user_id = $2 RETURNING id;`,
      [journeyId, userId],
    );
    return (result.rowCount ?? 0) > 0;
  }
}
