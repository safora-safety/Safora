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
}

export class ReportRepository {
  static async countAll(status?: string, category?: string): Promise<number> {
    let query = "SELECT COUNT(*) FROM reports WHERE 1=1";
    const params: any[] = [];
    let idx = 1;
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
  ): Promise<ReportRow[]> {
    let query = `SELECT r.*, u.name as reporter_name, u.email as reporter_email
         FROM reports r
         LEFT JOIN users u ON r.user_id = u.id
         WHERE 1=1`;
    const params: any[] = [];
    let idx = 1;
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
         ST_Distance(r.location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography) as distance_meters
       FROM reports r
       LEFT JOIN users u ON r.user_id = u.id
       WHERE ST_DWithin(r.location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3)
         AND r.status = 'active'
       ORDER BY distance_meters ASC
       LIMIT $4;`,
      [lat, lng, radiusMeters, limit],
    );
    return result.rows;
  }

  static async create(data: CreateReportData): Promise<ReportRow> {
    const result = await db.query(
      `INSERT INTO reports (
         user_id, category, title, description,
         severity, latitude, longitude, location,
         photo_url, source, confirmations_count, status
       )
       VALUES (
         $1, $2, $3, $4,
         $5, $6, $7, ST_SetSRID(ST_MakePoint($7, $6), 4326)::geography,
         $8, COALESCE($9, 'community_crowdsource'), 0, 'active'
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
        `SELECT id, user_id, status FROM reports WHERE id = $1 FOR UPDATE;`,
        [reportId],
      );
      if (reportRes.rows.length === 0) {
        await client.query("ROLLBACK");
        return null;
      }

      const report = reportRes.rows[0];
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
    // When reopening a report to 'active', clear prior 'cleared' votes so the
    // very next community vote does not immediately auto-resolve it again.
    if (status === "active") {
      await db.query(
        `DELETE FROM report_confirmations WHERE report_id = $1 AND vote = 'cleared';`,
        [id],
      );
    }
    if (resolutionNotes !== undefined) {
      const result = await db.query(
        `UPDATE reports SET status = $1, resolution_notes = $2 WHERE id = $3 RETURNING id;`,
        [status, resolutionNotes, id],
      );
      return result.rows.length > 0;
    }
    const result = await db.query(
      `UPDATE reports SET status = $1 WHERE id = $2 RETURNING id;`,
      [status, id],
    );
    return result.rows.length > 0;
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
         AND status = 'active';`,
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
           ST_ClusterDBSCAN(location::geometry, eps := $1, minpoints := $2) OVER () as cid
         FROM reports
         WHERE status = 'active'
       ) sub
       WHERE cid IS NOT NULL
       GROUP BY cid
       HAVING COUNT(*) >= $2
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
           WHERE created_at >= NOW() - $1::interval
           GROUP BY category
           ORDER BY count DESC;`,
          [interval],
        )
      : await db.query(`
          SELECT category, COUNT(*)::int as count
          FROM reports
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
           WHERE created_at >= NOW() - $1::interval
           GROUP BY severity
           ORDER BY severity ASC;`,
          [interval],
        )
      : await db.query(`
          SELECT severity, COUNT(*)::int as count
          FROM reports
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
           WHERE created_at >= NOW() - $1::interval
           GROUP BY hour
           ORDER BY hour ASC;`,
          [interval],
        )
      : await db.query(`
          SELECT EXTRACT(HOUR FROM created_at AT TIME ZONE 'Asia/Kolkata')::int as hour, COUNT(*)::int as count
          FROM reports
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
             WHERE created_at >= NOW() - $1::interval;`,
            [interval],
          )
        : db.query(`
            SELECT 
              COUNT(*)::int as total,
              COUNT(CASE WHEN status = 'active' THEN 1 END)::int as active,
              COUNT(CASE WHEN status = 'resolved' THEN 1 END)::int as resolved
            FROM reports;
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
