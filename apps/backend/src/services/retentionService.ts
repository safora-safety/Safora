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
}
