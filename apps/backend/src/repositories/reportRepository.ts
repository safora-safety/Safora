import { db } from "../config/database";
import { ReportRow } from "../models/Report";
import { AppError } from "../errors/AppError";

export type ReportVote = "present" | "cleared";

export interface ConfirmReportResult {
  report: ReportRow;
  alreadyConfirmed: boolean;
  vote: ReportVote;
  clearedCount: number;
  autoResolved: boolean;
}

export interface CreateReportData {
  userId?: string | number | null;
  category: string;
  title: string;
  description?: string | null;
  severity: number;
  latitude: number;
  longitude: number;
  photoUrl?: string | null;
  source?: string | null;
  duplicateOf?: number | null;
  exifFlagged?: boolean;
  exifMetadata?: Record<string, unknown> | null;
  showReporterName?: boolean;
}

export class ReportRepository {
  static async countAll(
    status?: string,
    category?: string,
    includeDuplicates = false,
  ): Promise<number> {
    let query = "SELECT COUNT(*) FROM reports WHERE 1=1";
    const params: any[] = [];
    let idx = 1;
    if (!includeDuplicates) {
      query += ` AND duplicate_of IS NULL`;
    }
    if (status) {
      query += ` AND status = $${idx++}`;
      params.push(status);
    }
    if (category) {
      query += ` AND category = $${idx++}`;
      params.push(category);
    }
    const result = await db.query(query, params);
    return parseInt(result.rows[0]?.count || "0", 10);
  }

  static async findAll(
    limit = 500,
    status?: string,
    offset = 0,
    category?: string,
    includeDuplicates = false,
  ): Promise<ReportRow[]> {
    let query = `SELECT r.*, u.name as reporter_name, u.email as reporter_email
         FROM reports r
         LEFT JOIN users u ON r.user_id = u.id
         WHERE 1=1`;
    const params: any[] = [];
    let idx = 1;
    if (!includeDuplicates) {
      query += ` AND r.duplicate_of IS NULL`;
    }
    if (status) {
      query += ` AND r.status = $${idx++}`;
      params.push(status);
    }
    if (category) {
      query += ` AND r.category = $${idx++}`;
      params.push(category);
    }
    query += ` ORDER BY r.created_at DESC LIMIT $${idx++} OFFSET $${idx++};`;
    params.push(limit, offset);

    const result = await db.query(query, params);
    return result.rows;
  }

  static async findNearby(
    lat: number,
    lng: number,
    radiusMeters: number,
    limit = 500,
  ): Promise<ReportRow[]> {
    const result = await db.query(
      `SELECT
         r.*,
         u.name as reporter_name,
         u.email as reporter_email,
         COALESCE(u.trust_score, 1.0) as reporter_trust_score,
         ST_Distance(r.location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography) as distance_meters
       FROM reports r
       LEFT JOIN users u ON r.user_id = u.id
       WHERE ST_DWithin(r.location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3)
         AND r.status = 'active'
         AND r.duplicate_of IS NULL
       ORDER BY distance_meters ASC
       LIMIT $4;`,
      [lat, lng, radiusMeters, limit],
    );
    return result.rows;
  }

  static async findRecentDuplicate(
    category: string,
    lat: number,
    lng: number,
    radiusMeters = 30,
    windowHours = 2,
  ): Promise<{ id: number; user_id: number | null } | null> {
    const result = await db.query(
      `SELECT id, user_id
       FROM reports
       WHERE category = $1
         AND status = 'active'
         AND duplicate_of IS NULL
         AND created_at >= NOW() - make_interval(hours => $5::int)
         AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography, $4)
       ORDER BY created_at ASC
       LIMIT 1;`,
      [category, lat, lng, radiusMeters, Math.round(windowHours)],
    );
    return result.rows[0] || null;
  }

  static async recomputeUserTrustScore(userId: string | number): Promise<number> {
    const result = await db.query(
      `WITH stats AS (
         SELECT
           COUNT(*) FILTER (WHERE r.confirmations_count >= 1 AND r.status IN ('active', 'resolved') AND r.duplicate_of IS NULL)::int AS confirmed_reports,
           COUNT(*) FILTER (WHERE r.status IN ('duplicate', 'fake'))::int AS disputed_reports
         FROM reports r
         WHERE r.user_id = $1
       )
       UPDATE users u
       SET trust_score = GREATEST(0.5, LEAST(2.0, 1.0 + 0.1 * (stats.confirmed_reports - stats.disputed_reports)))
       FROM stats
       WHERE u.id = $1
       RETURNING u.trust_score;`,
      [userId],
    );
    return Number(result.rows[0]?.trust_score ?? 1.0);
  }

  /**
   * Atomically detect a recent same-category duplicate within 30m/2h (using advisory lock)
   * and insert the report with duplicate_of set if found.
   */
  static async createWithDuplicateCheck(
    data: CreateReportData,
    radiusMeters = 30,
    windowHours = 2,
  ): Promise<{ report: ReportRow; duplicateParent: { id: number; user_id: number | null } | null }> {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const lockKey = `${data.category}:${data.latitude.toFixed(3)}:${data.longitude.toFixed(3)}`;
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1));`, [lockKey]);

      const dupRes = await client.query(
        `SELECT id, user_id
         FROM reports
         WHERE category = $1
           AND status = 'active'
           AND duplicate_of IS NULL
           AND created_at >= NOW() - make_interval(secs => $5::int)
           AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography, $4)
         ORDER BY created_at ASC
         LIMIT 1;`,
        [data.category, data.latitude, data.longitude, radiusMeters, Math.round(windowHours * 3600)],
      );
      const duplicateParent = dupRes.rows[0] || null;

      const insertRes = await client.query(
        `INSERT INTO reports (
           user_id, category, title, description,
           severity, latitude, longitude, location,
           photo_url, source, duplicate_of, exif_flagged, exif_metadata, show_reporter_name, confirmations_count, status
         )
         VALUES (
           $1, $2, $3, $4,
           $5, $6, $7, ST_SetSRID(ST_MakePoint($7, $6), 4326)::geography,
           $8, COALESCE($9, 'community_crowdsource'), $10, $11, $12::jsonb, $13, 0, 'active'
         )
         RETURNING *;`,
        [
          data.userId || null,
          data.category,
          data.title,
          data.description || null,
          data.severity,
          data.latitude,
          data.longitude,
          data.photoUrl || null,
          data.source || null,
          duplicateParent ? Number(duplicateParent.id) : data.duplicateOf ?? null,
          Boolean(data.exifFlagged),
          data.exifMetadata ? JSON.stringify(data.exifMetadata) : null,
          data.category === "harassment" ? false : Boolean(data.showReporterName),
        ],
      );

      await client.query("COMMIT");
      return { report: insertRes.rows[0], duplicateParent };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  static async create(data: CreateReportData): Promise<ReportRow> {
    const result = await db.query(
      `INSERT INTO reports (
         user_id, category, title, description,
         severity, latitude, longitude, location,
         photo_url, source, duplicate_of, exif_flagged, exif_metadata, show_reporter_name, confirmations_count, status
       )
       VALUES (
         $1, $2, $3, $4,
         $5, $6, $7, ST_SetSRID(ST_MakePoint($7, $6), 4326)::geography,
         $8, COALESCE($9, 'community_crowdsource'), $10, $11, $12::jsonb, $13, 0, 'active'
       )
       RETURNING *;`,
      [
        data.userId || null,
        data.category,
        data.title,
        data.description || null,
        data.severity,
        data.latitude,
        data.longitude,
        data.photoUrl || null,
        data.source || null,
        data.duplicateOf ?? null,
        Boolean(data.exifFlagged),
        data.exifMetadata ? JSON.stringify(data.exifMetadata) : null,
        data.category === "harassment" ? false : Boolean(data.showReporterName),
      ],
    );
    return result.rows[0];
  }

  static async findById(id: string | number): Promise<ReportRow | null> {
    const result = await db.query(
      `SELECT r.*, u.name as reporter_name, u.email as reporter_email
       FROM reports r
       LEFT JOIN users u ON r.user_id = u.id
       WHERE r.id = $1;`,
      [id],
    );
    return result.rows[0] || null;
  }

  static async confirmReport(
    reportId: string | number,
    userId: string | number,
    vote: ReportVote = "present",
  ): Promise<ConfirmReportResult | null> {
    const client = await db.connect();
    try {
      await client.query("BEGIN");

      const reportRes = await client.query(
        `SELECT id, user_id, status, duplicate_of FROM reports WHERE id = $1 FOR UPDATE;`,
        [reportId],
      );
      if (reportRes.rows.length === 0) {
        await client.query("ROLLBACK");
        return null;
      }

      const report = reportRes.rows[0];
      if (report.duplicate_of != null) {
        await client.query("ROLLBACK");
        throw new AppError(
          `This report is linked as a duplicate of report #${report.duplicate_of}. Please vote on the primary report instead.`,
          409,
        );
      }
      if (report.status !== "active") {
        await client.query("ROLLBACK");
        throw new AppError(
          `Cannot vote on hazard report with status '${report.status}'`,
          409,
        );
      }

      if (report.user_id != null && String(report.user_id) === String(userId)) {
        await client.query("ROLLBACK");
        throw new AppError("You cannot confirm your own hazard report", 403);
      }

      const existingVoteRes = await client.query(
        `SELECT vote FROM report_confirmations WHERE report_id = $1 AND user_id = $2;`,
        [reportId, userId],
      );
      const previousVote = existingVoteRes.rows[0]?.vote as
        ReportVote | undefined;
      const sameVoteAlreadyRecorded = previousVote === vote;

      await client.query(
        `INSERT INTO report_confirmations (report_id, user_id, vote)
         VALUES ($1, $2, $3)
         ON CONFLICT (report_id, user_id) DO UPDATE SET vote = EXCLUDED.vote;`,
        [reportId, userId, vote],
      );

      const countsRes = await client.query(
        `SELECT
           COUNT(*) FILTER (WHERE vote = 'present')::int AS present_count,
           COUNT(*) FILTER (WHERE vote = 'cleared')::int AS cleared_count
         FROM report_confirmations
         WHERE report_id = $1;`,
        [reportId],
      );
      const presentCount = Number(countsRes.rows[0]?.present_count ?? 0);
      const clearedCount = Number(countsRes.rows[0]?.cleared_count ?? 0);
      const autoResolved = clearedCount >= 2;

      const updatedRes = await client.query(
        `UPDATE reports
         SET confirmations_count = GREATEST(
               $1,
               confirmations_count + CASE
                 WHEN $4 = 'present' AND NOT $5 THEN 1
                 WHEN $4 = 'cleared' AND $6 = 'present' THEN -1
                 ELSE 0
               END
             ),
             status = CASE WHEN $2 THEN 'resolved' ELSE status END
         WHERE id = $3
         RETURNING *;`,
        [
          presentCount,
          autoResolved,
          reportId,
          vote,
          sameVoteAlreadyRecorded,
          previousVote ?? null,
        ],
      );

      await client.query("COMMIT");

      return {
        report: updatedRes.rows[0],
        alreadyConfirmed: sameVoteAlreadyRecorded,
        vote,
        clearedCount,
        autoResolved,
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  static async updateStatus(
    id: string | number,
    status: string,
    resolutionNotes?: string,
  ): Promise<boolean> {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      // When reopening a report to 'active', clear prior 'cleared' votes so the
      // very next community vote does not immediately auto-resolve it again.
      if (status === "active") {
        await client.query(
          `DELETE FROM report_confirmations WHERE report_id = $1 AND vote = 'cleared';`,
          [id],
        );
      }
      const result =
        resolutionNotes !== undefined
          ? await client.query(
              `UPDATE reports SET status = $1, resolution_notes = $2 WHERE id = $3 RETURNING id;`,
              [status, resolutionNotes, id],
            )
          : await client.query(
              `UPDATE reports SET status = $1 WHERE id = $2 RETURNING id;`,
              [status, id],
            );
      await client.query("COMMIT");
      return result.rows.length > 0;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  static async findClusterCandidates(
    lat: number,
    lng: number,
    radiusMeters: number,
  ): Promise<
    Array<{ id: number; latitude: number; longitude: number; severity: number }>
  > {
    const result = await db.query(
      `SELECT id, latitude, longitude, severity
       FROM reports
       WHERE ST_DWithin(location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3)
         AND status = 'active'
         AND duplicate_of IS NULL;`,
      [lat, lng, radiusMeters],
    );
    return result.rows.map((r: any) => ({
      id: r.id,
      latitude: Number(r.latitude),
      longitude: Number(r.longitude),
      severity: Number(r.severity),
    }));
  }

  /**
   * PostGIS density-based spatial clustering of active hazards
   * @param epsDistanceDegrees Epsilon neighborhood (~0.003 is ~330 meters)
   * @param minPoints Minimum points to form a cluster core
   */
  static async findDbscanClusters(
    epsDistanceDegrees = 0.003,
    minPoints = 2,
  ): Promise<
    Array<{
      clusterId: number;
      pointCount: number;
      avgSeverity: number;
      centerLatitude: number;
      centerLongitude: number;
      reportIds: number[];
    }>
  > {
    const result = await db.query(
      `SELECT
         cid as cluster_id,
         COUNT(*)::int as point_count,
         ROUND(AVG(severity)::numeric, 1)::float as avg_severity,
         ST_Y(ST_Centroid(ST_Collect(location::geometry))) as center_lat,
         ST_X(ST_Centroid(ST_Collect(location::geometry))) as center_lng,
         ARRAY_AGG(id) as report_ids
       FROM (
         SELECT
           id,
           severity,
           location,
           ST_ClusterDBSCAN(location::geometry, eps := $1, minpoints := $2::int) OVER () as cid
         FROM reports
         WHERE status = 'active'
           AND duplicate_of IS NULL
       ) sub
       WHERE cid IS NOT NULL
       GROUP BY cid
       HAVING COUNT(*) >= $2::int
       ORDER BY point_count DESC;`,
      [epsDistanceDegrees, minPoints],
    );

    return result.rows.map((r: any) => ({
      clusterId: Number(r.cluster_id),
      pointCount: Number(r.point_count),
      avgSeverity: Number(r.avg_severity),
      centerLatitude: Number(r.center_lat),
      centerLongitude: Number(r.center_lng),
      reportIds: r.report_ids || [],
    }));
  }

  private static getTimeRangeInterval(timeRange?: string): string | null {
    switch (timeRange) {
      case "24h":
        return "24 hours";
      case "7d":
        return "7 days";
      case "30d":
        return "30 days";
      default:
        return null;
    }
  }

  static async getCategoryCounts(
    timeRange?: string,
  ): Promise<Array<{ category: string; count: number }>> {
    const interval = this.getTimeRangeInterval(timeRange);
    const result = interval
      ? await db.query(
          `SELECT category, COUNT(*)::int as count
           FROM reports
           WHERE duplicate_of IS NULL AND created_at >= NOW() - $1::interval
           GROUP BY category
           ORDER BY count DESC;`,
          [interval],
        )
      : await db.query(`
          SELECT category, COUNT(*)::int as count
          FROM reports
          WHERE duplicate_of IS NULL
          GROUP BY category
          ORDER BY count DESC;
        `);
    return result.rows;
  }

  static async getSeverityCounts(
    timeRange?: string,
  ): Promise<Array<{ severity: number; count: number }>> {
    const interval = this.getTimeRangeInterval(timeRange);
    const result = interval
      ? await db.query(
          `SELECT severity, COUNT(*)::int as count
           FROM reports
           WHERE duplicate_of IS NULL AND created_at >= NOW() - $1::interval
           GROUP BY severity
           ORDER BY severity ASC;`,
          [interval],
        )
      : await db.query(`
          SELECT severity, COUNT(*)::int as count
          FROM reports
          WHERE duplicate_of IS NULL
          GROUP BY severity
          ORDER BY severity ASC;
        `);
    return result.rows;
  }

  static async getHourlyDistribution(
    timeRange?: string,
  ): Promise<Array<{ hour: number; count: number }>> {
    const interval = this.getTimeRangeInterval(timeRange);
    const result = interval
      ? await db.query(
          `SELECT EXTRACT(HOUR FROM created_at AT TIME ZONE 'Asia/Kolkata')::int as hour, COUNT(*)::int as count
           FROM reports
           WHERE duplicate_of IS NULL AND created_at >= NOW() - $1::interval
           GROUP BY hour
           ORDER BY hour ASC;`,
          [interval],
        )
      : await db.query(`
          SELECT EXTRACT(HOUR FROM created_at AT TIME ZONE 'Asia/Kolkata')::int as hour, COUNT(*)::int as count
          FROM reports
          WHERE duplicate_of IS NULL
          GROUP BY hour
          ORDER BY hour ASC;
        `);
    return result.rows;
  }

  static async getAnalyticsSummary(timeRange?: string): Promise<{
    totalReports: number;
    activeReports: number;
    resolvedReports: number;
    totalSos: number;
    activeJourneys: number;
    totalUsers: number;
  }> {
    const interval = this.getTimeRangeInterval(timeRange);
    const [reportsRes, sosRes, journeyRes, usersRes] = await Promise.all([
      interval
        ? db.query(
            `SELECT 
               COUNT(*)::int as total,
               COUNT(CASE WHEN status = 'active' THEN 1 END)::int as active,
               COUNT(CASE WHEN status = 'resolved' THEN 1 END)::int as resolved
             FROM reports
             WHERE duplicate_of IS NULL AND created_at >= NOW() - $1::interval;`,
            [interval],
          )
        : db.query(`
            SELECT 
              COUNT(*)::int as total,
              COUNT(CASE WHEN status = 'active' THEN 1 END)::int as active,
              COUNT(CASE WHEN status = 'resolved' THEN 1 END)::int as resolved
            FROM reports
            WHERE duplicate_of IS NULL;
          `),
      interval
        ? db.query(
            `SELECT COUNT(*)::int as total FROM sos_alerts WHERE is_test IS NOT TRUE AND created_at >= NOW() - $1::interval;`,
            [interval],
          )
        : db.query(
            `SELECT COUNT(*)::int as total FROM sos_alerts WHERE is_test IS NOT TRUE;`,
          ),
      db.query(
        `SELECT COUNT(*)::int as active FROM journeys WHERE status = 'active' OR status = 'deviated';`,
      ),
      db.query(`SELECT COUNT(*)::int as total FROM users;`),
    ]);

    return {
      totalReports: reportsRes.rows[0]?.total || 0,
      activeReports: reportsRes.rows[0]?.active || 0,
      resolvedReports: reportsRes.rows[0]?.resolved || 0,
      totalSos: sosRes.rows[0]?.total || 0,
      activeJourneys: journeyRes.rows[0]?.active || 0,
      totalUsers: usersRes.rows[0]?.total || 0,
    };
  }
}
