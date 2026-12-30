import { AbuseFlag, AbuseFlagStatus, UserRole } from "@safora/shared-types";
import { db } from "../config/database";

export interface AbuseFlagRow {
  id: number | string;
  flagged_user_id: number;
  flagged_user_name?: string | null;
  flagged_user_email?: string | null;
  flagged_user_role?: UserRole | null;
  flagged_user_is_active?: boolean | null;
  flagged_by?: number | null;
  flagged_by_name?: string | null;
  flagged_by_email?: string | null;
  reason: string;
  evidence_report_ids?: number[] | null;
  status: AbuseFlagStatus;
  reviewed_by?: number | null;
  reviewed_by_name?: string | null;
  reviewed_at?: Date | string | null;
  total_open_flags_for_user?: number | string | null;
  created_at: Date | string;
}

export interface ReportedChatMessageContext {
  id: number;
  threadKind: "journey" | "sos" | "direct";
  kind: string;
  body: string | null;
  hasMedia: boolean;
  mediaSeconds: number | null;
  deleted: boolean;
  createdAt: string;
}

export interface GlobalBlockSummary {
  chatBlocks: Array<{
    blockerId: number;
    blockerName: string | null;
    blockerEmail: string | null;
    blockedId: number;
    blockedName: string | null;
    blockedEmail: string | null;
    createdAt: string;
  }>;
  guardianBlocks: Array<{
    id: number;
    blockerId: number;
    blockerName: string | null;
    blockerEmail: string | null;
    blockedId: number;
    blockedName: string | null;
    blockedEmail: string | null;
    reason: string | null;
    createdAt: string;
  }>;
}

export type AbuseFlagWithContext = AbuseFlag & {
  reportedMessage?: ReportedChatMessageContext | null;
};

const CHAT_MSG_PREFIX_RE = /\[chat_msg:(\d+)\]/;

function toAbuseFlag(row: AbuseFlagRow): AbuseFlag {
  return {
    id: Number(row.id),
    flaggedUserId: row.flagged_user_id,
    flaggedUserName: row.flagged_user_name || undefined,
    flaggedUserEmail: row.flagged_user_email || undefined,
    flaggedUserRole: row.flagged_user_role || undefined,
    flaggedUserIsActive:
      row.flagged_user_is_active !== null &&
      row.flagged_user_is_active !== undefined
        ? Boolean(row.flagged_user_is_active)
        : undefined,
    flaggedBy: row.flagged_by ?? null,
    flaggedByName: row.flagged_by_name || undefined,
    flaggedByEmail: row.flagged_by_email || undefined,
    reason: row.reason,
    evidenceReportIds: Array.isArray(row.evidence_report_ids)
      ? row.evidence_report_ids
      : [],
    status: row.status,
    reviewedBy: row.reviewed_by ?? null,
    reviewedByName: row.reviewed_by_name || undefined,
    reviewedAt: row.reviewed_at
      ? row.reviewed_at instanceof Date
        ? row.reviewed_at.toISOString()
        : String(row.reviewed_at)
      : null,
    totalOpenFlagsForUser:
      row.total_open_flags_for_user !== null &&
      row.total_open_flags_for_user !== undefined
        ? Number(row.total_open_flags_for_user)
        : undefined,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at),
  };
}

export class AbuseFlagRepository {
  static async create(data: {
    flaggedUserId: number;
    flaggedBy: number;
    reason: string;
    evidenceReportIds?: number[];
  }): Promise<AbuseFlag> {
    const result = await db.query(
      `INSERT INTO abuse_flags (flagged_user_id, flagged_by, reason, evidence_report_ids, status)
       VALUES ($1, $2, $3, $4::int[], 'open')
       RETURNING *;`,
      [
        data.flaggedUserId,
        data.flaggedBy,
        data.reason,
        data.evidenceReportIds || [],
      ],
    );
    return toAbuseFlag(result.rows[0]);
  }

  static async findAll(status?: AbuseFlagStatus): Promise<AbuseFlagWithContext[]> {
    const params: any[] = [];
    let whereClause = "";
    if (status) {
      whereClause = "WHERE af.status = $1";
      params.push(status);
    }

    const result = await db.query(
      `SELECT
         af.*,
         fu.name AS flagged_user_name,
         fu.email AS flagged_user_email,
         fu.role AS flagged_user_role,
         fu.is_active AS flagged_user_is_active,
         fb.name AS flagged_by_name,
         fb.email AS flagged_by_email,
         rv.name AS reviewed_by_name,
         (
           SELECT COUNT(*)::int
           FROM abuse_flags af2
           WHERE af2.flagged_user_id = af.flagged_user_id
             AND af2.status = 'open'
         ) AS total_open_flags_for_user
       FROM abuse_flags af
       LEFT JOIN users fu ON af.flagged_user_id = fu.id
       LEFT JOIN users fb ON af.flagged_by = fb.id
       LEFT JOIN users rv ON af.reviewed_by = rv.id
       ${whereClause}
       ORDER BY
         CASE WHEN af.status = 'open' THEN 0 ELSE 1 END ASC,
         af.created_at DESC;`,
      params,
    );

    const flags: AbuseFlagWithContext[] = result.rows.map((row: AbuseFlagRow) =>
      toAbuseFlag(row),
    );

    // Enrich [chat_msg:<id>] flags with safe message context for admin review
    const msgIdByFlagIndex = new Map<number, number>();
    const uniqueMsgIds = new Set<number>();
    flags.forEach((flag, idx) => {
      const m = CHAT_MSG_PREFIX_RE.exec(flag.reason || "");
      if (m) {
        const msgId = Number(m[1]);
        if (Number.isSafeInteger(msgId) && msgId > 0) {
          msgIdByFlagIndex.set(idx, msgId);
          uniqueMsgIds.add(msgId);
        }
      }
    });

    if (uniqueMsgIds.size > 0) {
      try {
        const msgRes = await db.query(
          `SELECT m.id, m.kind, m.body, m.media_url, m.media_public_id, m.media_seconds,
                  m.deleted_at, m.created_at, t.kind AS thread_kind
           FROM messages m
           JOIN threads t ON t.id = m.thread_id
           WHERE m.id = ANY($1::bigint[]);`,
          [Array.from(uniqueMsgIds)],
        );
        const byId = new Map<number, ReportedChatMessageContext>();
        for (const r of msgRes.rows || []) {
          const isDeleted = Boolean(r.deleted_at);
          byId.set(Number(r.id), {
            id: Number(r.id),
            threadKind: r.thread_kind,
            kind: r.kind,
            body: isDeleted ? null : r.body || null,
            hasMedia: !isDeleted && Boolean(r.media_public_id || r.media_url),
            mediaSeconds:
              !isDeleted && r.media_seconds != null
                ? Number(r.media_seconds)
                : null,
            deleted: isDeleted,
            createdAt:
              r.created_at instanceof Date
                ? r.created_at.toISOString()
                : String(r.created_at),
          });
        }
        msgIdByFlagIndex.forEach((msgId, idx) => {
          flags[idx].reportedMessage = byId.get(msgId) || null;
        });
      } catch {
        // Non-fatal: still return flags even if message context lookup fails
      }
    }

    return flags;
  }

  static async listGlobalBlocks(): Promise<GlobalBlockSummary> {
    const [chatRes, guardianRes] = await Promise.all([
      db.query(
        `SELECT c.user_id AS blocker_id,
                u1.name AS blocker_name,
                u1.email AS blocker_email,
                c.contact_user_id AS blocked_id,
                u2.name AS blocked_name,
                u2.email AS blocked_email,
                c.created_at
         FROM contacts c
         LEFT JOIN users u1 ON u1.id = c.user_id
         LEFT JOIN users u2 ON u2.id = c.contact_user_id
         WHERE c.status = 'blocked'
         ORDER BY c.created_at DESC
         LIMIT 200;`,
      ),
      db.query(
        `SELECT gb.id,
                gb.guardian_user_id AS blocker_id,
                u1.name AS blocker_name,
                u1.email AS blocker_email,
                gb.blocked_user_id AS blocked_id,
                u2.name AS blocked_name,
                u2.email AS blocked_email,
                gb.reason,
                gb.created_at
         FROM guardian_blocks gb
         LEFT JOIN users u1 ON u1.id = gb.guardian_user_id
         LEFT JOIN users u2 ON u2.id = gb.blocked_user_id
         ORDER BY gb.created_at DESC
         LIMIT 200;`,
      ),
    ]);

    return {
      chatBlocks: (chatRes.rows || []).map((r: any) => ({
        blockerId: Number(r.blocker_id),
        blockerName: r.blocker_name || null,
        blockerEmail: r.blocker_email || null,
        blockedId: Number(r.blocked_id),
        blockedName: r.blocked_name || null,
        blockedEmail: r.blocked_email || null,
        createdAt:
          r.created_at instanceof Date
            ? r.created_at.toISOString()
            : String(r.created_at),
      })),
      guardianBlocks: (guardianRes.rows || []).map((r: any) => ({
        id: Number(r.id),
        blockerId: Number(r.blocker_id),
        blockerName: r.blocker_name || null,
        blockerEmail: r.blocker_email || null,
        blockedId: Number(r.blocked_id),
        blockedName: r.blocked_name || null,
        blockedEmail: r.blocked_email || null,
        reason: r.reason || null,
        createdAt:
          r.created_at instanceof Date
            ? r.created_at.toISOString()
            : String(r.created_at),
      })),
    };
  }

  static async findByFlagger(
    flaggerUserId: number,
    status?: AbuseFlagStatus,
  ): Promise<AbuseFlag[]> {
    const params: any[] = [flaggerUserId];
    let statusClause = "";
    if (status) {
      statusClause = "AND af.status = $2";
      params.push(status);
    }

    const result = await db.query(
      `SELECT
         af.id,
         af.flagged_user_id,
         fu.name AS flagged_user_name,
         fu.role AS flagged_user_role,
         af.flagged_by,
         af.reason,
         af.evidence_report_ids,
         af.status,
         af.reviewed_at,
         af.created_at
       FROM abuse_flags af
       LEFT JOIN users fu ON af.flagged_user_id = fu.id
       WHERE af.flagged_by = $1 ${statusClause}
       ORDER BY
         CASE WHEN af.status = 'open' THEN 0 ELSE 1 END ASC,
         af.created_at DESC
       LIMIT 100;`,
      params,
    );

    return result.rows.map((row: AbuseFlagRow) => toAbuseFlag(row));
  }

  static async countByStatus(): Promise<{
    open: number;
    actioned: number;
    dismissed: number;
  }> {
    const result = await db.query(
      `SELECT status, COUNT(*)::int AS count
       FROM abuse_flags
       GROUP BY status;`,
    );
    const counts = { open: 0, actioned: 0, dismissed: 0 };
    for (const row of result.rows) {
      if (row.status === "open") counts.open = Number(row.count) || 0;
      else if (row.status === "actioned") counts.actioned = Number(row.count) || 0;
      else if (row.status === "dismissed") counts.dismissed = Number(row.count) || 0;
    }
    return counts;
  }

  static async findById(id: number): Promise<AbuseFlag | null> {
    const result = await db.query(
      `SELECT * FROM abuse_flags WHERE id = $1 LIMIT 1;`,
      [id],
    );
    if (result.rows.length === 0) return null;
    return toAbuseFlag(result.rows[0]);
  }

  static async updateStatus(
    id: number,
    status: "actioned" | "dismissed",
    reviewedBy: number,
  ): Promise<AbuseFlag | null> {
    const result = await db.query(
      `UPDATE abuse_flags
       SET status = $1,
           reviewed_by = $2,
           reviewed_at = CURRENT_TIMESTAMP
       WHERE id = $3 AND status = 'open'
       RETURNING *;`,
      [status, reviewedBy, id],
    );
    if (result.rows.length === 0) return null;
    return toAbuseFlag(result.rows[0]);
  }
}
