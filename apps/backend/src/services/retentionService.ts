import { db } from "../config/database";

export interface RetentionPurgeOptions {
  dryRun?: boolean;
  retentionDays?: number;
}

export interface RetentionPurgeResult {
  dryRun: boolean;
  retentionDays: number;
  breadcrumbsMatched: number;
  breadcrumbsDeleted: number;
  executedAt: string;
}

export interface RetentionFullPurgeResult extends RetentionPurgeResult {
  otpCodesMatched: number;
  otpCodesDeleted: number;
  refreshTokensMatched: number;
  refreshTokensDeleted: number;
  emailOutboxMatched: number;
  emailOutboxDeleted: number;
  trackingLinksMatched: number;
  trackingLinksDeleted: number;
  sosAlertsAnonymizedMatched: number;
  sosAlertsAnonymized: number;
}

export class RetentionService {
  static async purgeExpiredBreadcrumbs(
    options: RetentionPurgeOptions = {},
  ): Promise<RetentionPurgeResult> {
    const rawDays =
      options.retentionDays !== undefined
        ? Number(options.retentionDays)
        : Number(process.env.RETENTION_DAYS);
    const retentionDays =
      Number.isFinite(rawDays) && rawDays >= 1 ? Math.floor(rawDays) : 30;

    const dryRun =
      options.dryRun !== undefined
        ? Boolean(options.dryRun)
        : process.env.RETENTION_DRY_RUN !== "false";

    const executedAt = new Date().toISOString();

    if (dryRun) {
      const result = await db.query(
        `SELECT COUNT(*)::int AS count
         FROM journey_breadcrumbs
         WHERE recorded_at < NOW() - make_interval(days => $1);`,
        [retentionDays],
      );
      const matched = parseInt(String(result.rows[0]?.count ?? 0), 10) || 0;
      return {
        dryRun: true,
        retentionDays,
        breadcrumbsMatched: matched,
        breadcrumbsDeleted: 0,
        executedAt,
      };
    }

    const result = await db.query(
      `DELETE FROM journey_breadcrumbs
       WHERE recorded_at < NOW() - make_interval(days => $1);`,
      [retentionDays],
    );
    const deleted = result.rowCount ?? 0;

    return {
      dryRun: false,
      retentionDays,
      breadcrumbsMatched: deleted,
      breadcrumbsDeleted: deleted,
      executedAt,
    };
  }

  /**
   * Runs all database retention & anonymization policies (respecting dryRun):
   * - journey_breadcrumbs: > retentionDays (default 30d)
   * - otp_codes: expired or used > 1 day ago
   * - refresh_tokens: expired or revoked > 7 days ago
   * - email_outbox: sent/skipped > 30 days ago, failed > 90 days ago
   * - tracking_links: expired or revoked > 7 days ago
   * - sos_alerts: resolved > 90 days ago -> anonymize user_id/responder PII & round coords (~100m)
   *
   * Note: Cloudinary SOS audio binary deletion & 24-month inactive-account deletion are
   * intentionally NOT run automatically here until legal retention rules (PUB-4) are finalized.
   */
  static async purgeAllExpired(
    options: RetentionPurgeOptions = {},
  ): Promise<RetentionFullPurgeResult> {
    const base = await this.purgeExpiredBreadcrumbs(options);
    const dryRun = base.dryRun;

    const runCountOrDelete = async (
      countSql: string,
      mutateSql: string,
    ): Promise<{ matched: number; affected: number }> => {
      try {
        if (dryRun) {
          const r = await db.query(countSql);
          const matched = parseInt(String(r.rows[0]?.count ?? 0), 10) || 0;
          return { matched, affected: 0 };
        }
        const r = await db.query(mutateSql);
        const affected = r.rowCount ?? 0;
        return { matched: affected, affected };
      } catch (err: any) {
        if (err?.code === "42P01" || err?.code === "42703") {
          console.warn("[Retention] Skipping unmigrated table/column:", err?.code);
          return { matched: 0, affected: 0 };
        }
        throw err;
      }
    };

    const [otp, refresh, outbox, links, sosAnon] = await Promise.all([
      runCountOrDelete(
        `SELECT COUNT(*)::int AS count FROM otp_codes
         WHERE expires_at < NOW() - INTERVAL '1 day'
            OR (used_at IS NOT NULL AND used_at < NOW() - INTERVAL '1 day');`,
        `DELETE FROM otp_codes
         WHERE expires_at < NOW() - INTERVAL '1 day'
            OR (used_at IS NOT NULL AND used_at < NOW() - INTERVAL '1 day');`,
      ),
      runCountOrDelete(
        `SELECT COUNT(*)::int AS count FROM refresh_tokens
         WHERE expires_at < NOW() - INTERVAL '7 days'
            OR (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '7 days');`,
        `DELETE FROM refresh_tokens
         WHERE expires_at < NOW() - INTERVAL '7 days'
            OR (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '7 days');`,
      ),
      runCountOrDelete(
        `SELECT COUNT(*)::int AS count FROM email_outbox
         WHERE (status IN ('sent', 'skipped') AND created_at < NOW() - INTERVAL '30 days')
            OR (status = 'failed' AND created_at < NOW() - INTERVAL '90 days');`,
        `DELETE FROM email_outbox
         WHERE (status IN ('sent', 'skipped') AND created_at < NOW() - INTERVAL '30 days')
            OR (status = 'failed' AND created_at < NOW() - INTERVAL '90 days');`,
      ),
      runCountOrDelete(
        `SELECT COUNT(*)::int AS count FROM tracking_links
         WHERE expires_at < NOW() - INTERVAL '7 days'
            OR (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '7 days');`,
        `DELETE FROM tracking_links
         WHERE expires_at < NOW() - INTERVAL '7 days'
            OR (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '7 days');`,
      ),
      runCountOrDelete(
        `SELECT COUNT(*)::int AS count FROM sos_alerts
         WHERE status = 'resolved'
           AND resolved_at IS NOT NULL
           AND resolved_at < NOW() - INTERVAL '90 days'
           AND (
             user_id IS NOT NULL
             OR journey_id IS NOT NULL
             OR assigned_responder_name IS NOT NULL
             OR assigned_responder_phone IS NOT NULL
           );`,
        `UPDATE sos_alerts
         SET user_id = NULL,
             journey_id = NULL,
             assigned_responder_name = NULL,
             assigned_responder_phone = NULL,
             latitude = ROUND(latitude::numeric, 3)::double precision,
             longitude = ROUND(longitude::numeric, 3)::double precision,
             location = ST_SetSRID(
               ST_MakePoint(
                 ROUND(longitude::numeric, 3)::double precision,
                 ROUND(latitude::numeric, 3)::double precision
               ),
               4326
             )::geography
         WHERE status = 'resolved'
           AND resolved_at IS NOT NULL
           AND resolved_at < NOW() - INTERVAL '90 days'
           AND (
             user_id IS NOT NULL
             OR journey_id IS NOT NULL
             OR assigned_responder_name IS NOT NULL
             OR assigned_responder_phone IS NOT NULL
           );`,
      ),
    ]);

    return {
      ...base,
      otpCodesMatched: otp.matched,
      otpCodesDeleted: otp.affected,
      refreshTokensMatched: refresh.matched,
      refreshTokensDeleted: refresh.affected,
      emailOutboxMatched: outbox.matched,
      emailOutboxDeleted: outbox.affected,
      trackingLinksMatched: links.matched,
      trackingLinksDeleted: links.affected,
      sosAlertsAnonymizedMatched: sosAnon.matched,
      sosAlertsAnonymized: sosAnon.affected,
    };
  }
}
