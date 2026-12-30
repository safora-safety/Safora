import crypto from "crypto";
import {
  ChatContact,
  ChatMessage,
  ChatMessageKind,
  ChatThread,
  ChatThreadKind,
} from "@safora/shared-types";
import { db } from "../config/database";
import { AppError } from "../errors/AppError";
import { SosRepository } from "../repositories/sosRepository";
import { JourneyRepository } from "../repositories/journeyRepository";
import { CloudinaryService } from "./cloudinaryService";
import { FirebaseService } from "./firebaseService";

export const CHT1_QUICK_REPLIES = [
  "On my way",
  "Call me",
  "Share ETA",
  "I'm safe",
  "Need help",
] as const;

const DAILY_MEDIA_QUOTA = 20;
const MAX_VOICE_SECONDS = 120;

function mapMessageRow(row: any): ChatMessage {
  let mediaUrl: string | null = null;
  if (!row.deleted_at && row.media_public_id) {
    mediaUrl = CloudinaryService.getSignedChatMediaUrl(
      row.media_public_id,
      row.media_resource_type === "video" ? "video" : "image",
      row.media_format || undefined,
    );
  } else if (!row.deleted_at && row.media_url) {
    mediaUrl = row.media_url;
  }

  return {
    id: Number(row.id),
    threadId: row.thread_id,
    senderId: row.sender_id != null ? Number(row.sender_id) : null,
    senderName: row.sender_name || null,
    clientId: row.client_id,
    kind: (row.kind as ChatMessageKind) || "text",
    body: row.deleted_at ? "[Message deleted]" : row.body ?? null,
    mediaUrl,
    mediaSeconds:
      row.media_seconds != null ? Number(row.media_seconds) : null,
    mediaBytes: row.media_bytes != null ? Number(row.media_bytes) : null,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at),
    deliveredAt: row.delivered_at
      ? row.delivered_at instanceof Date
        ? row.delivered_at.toISOString()
        : String(row.delivered_at)
      : null,
    readAt: row.read_at
      ? row.read_at instanceof Date
        ? row.read_at.toISOString()
        : String(row.read_at)
      : null,
    deletedAt: row.deleted_at
      ? row.deleted_at instanceof Date
        ? row.deleted_at.toISOString()
        : String(row.deleted_at)
      : null,
  };
}

function mapThreadRow(row: any, viewerId: number): ChatThread {
  const mutedBy: number[] = Array.isArray(row.muted_by)
    ? row.muted_by.map((x: any) => Number(x))
    : [];
  return {
    id: row.id,
    kind: row.kind as ChatThreadKind,
    refId: row.ref_id != null ? Number(row.ref_id) : null,
    userA: row.user_a != null ? Number(row.user_a) : null,
    userB: row.user_b != null ? Number(row.user_b) : null,
    peerName: row.peer_name || null,
    isMuted: mutedBy.includes(Number(viewerId)),
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at),
    lastMessageAt: row.last_message_at
      ? row.last_message_at instanceof Date
        ? row.last_message_at.toISOString()
        : String(row.last_message_at)
      : null,
    closedAt: row.closed_at
      ? row.closed_at instanceof Date
        ? row.closed_at.toISOString()
        : String(row.closed_at)
      : null,
  };
}

export class ChatService {
  // ---- Contacts (CHT-2 mutual consent) ----

  static async requestContact(
    userId: number,
    targetUserId: number,
  ): Promise<{ status: string; mutual: boolean }> {
    if (Number(userId) === Number(targetUserId)) {
      throw new AppError("You cannot add yourself as a chat contact", 400);
    }

    const userCheck = await db.query(
      `SELECT id FROM users WHERE id = $1 AND is_active IS NOT FALSE LIMIT 1;`,
      [targetUserId],
    );
    if (userCheck.rows.length === 0) {
      throw new AppError("User not found", 404);
    }

    const existing = await db.query(
      `SELECT user_id, contact_user_id, status
       FROM contacts
       WHERE (user_id = $1 AND contact_user_id = $2)
          OR (user_id = $2 AND contact_user_id = $1);`,
      [userId, targetUserId],
    );
    if (existing.rows.some((r: any) => r.status === "blocked")) {
      throw new AppError("Cannot send contact request", 403);
    }

    const outgoing = existing.rows.find(
      (r: any) => Number(r.user_id) === Number(userId),
    );
    const incoming = existing.rows.find(
      (r: any) => Number(r.user_id) === Number(targetUserId),
    );
    if (outgoing?.status === "accepted" && incoming?.status === "accepted") {
      return { status: "accepted", mutual: true };
    }

    await db.query(
      `INSERT INTO contacts (user_id, contact_user_id, status)
       VALUES ($1, $2, 'pending')
       ON CONFLICT (user_id, contact_user_id) DO NOTHING;`,
      [userId, targetUserId],
    );

    return {
      status: outgoing?.status || "pending",
      mutual: false,
    };
  }

  static async acceptContact(
    userId: number,
    requesterUserId: number,
  ): Promise<{ mutual: boolean }> {
    if (Number(userId) === Number(requesterUserId)) {
      throw new AppError("Invalid contact", 400);
    }

    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const pairRes = await client.query(
        `SELECT user_id, contact_user_id, status
         FROM contacts
         WHERE (user_id = $1 AND contact_user_id = $2)
            OR (user_id = $2 AND contact_user_id = $1)
         ORDER BY user_id, contact_user_id
         FOR UPDATE;`,
        [userId, requesterUserId],
      );
      if (pairRes.rows.some((r: any) => r.status === "blocked")) {
        throw new AppError("Contact is blocked", 403);
      }
      const hasRequest = pairRes.rows.some(
        (r: any) =>
          Number(r.user_id) === Number(requesterUserId) &&
          Number(r.contact_user_id) === Number(userId) &&
          (r.status === "pending" || r.status === "accepted"),
      );
      if (!hasRequest) {
        throw new AppError("No pending contact request found", 404);
      }

      await client.query(
        `UPDATE contacts
         SET status = 'accepted'
         WHERE user_id = $1 AND contact_user_id = $2 AND status = 'pending';`,
        [requesterUserId, userId],
      );
      await client.query(
        `INSERT INTO contacts (user_id, contact_user_id, status)
         VALUES ($1, $2, 'accepted')
         ON CONFLICT (user_id, contact_user_id)
         DO UPDATE SET status = 'accepted'
         WHERE contacts.status <> 'blocked';`,
        [userId, requesterUserId],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    return { mutual: true };
  }

  static async blockContact(
    userId: number,
    targetUserId: number,
  ): Promise<void> {
    if (Number(userId) === Number(targetUserId)) {
      throw new AppError("Invalid contact", 400);
    }
    const userCheck = await db.query(
      `SELECT id FROM users WHERE id = $1 LIMIT 1;`,
      [targetUserId],
    );
    if (userCheck.rows.length === 0) {
      throw new AppError("User not found", 404);
    }
    await db.query(
      `INSERT INTO contacts (user_id, contact_user_id, status)
       VALUES ($1, $2, 'blocked')
       ON CONFLICT (user_id, contact_user_id)
       DO UPDATE SET status = 'blocked';`,
      [userId, targetUserId],
    );
  }

  /**
   * Ensures an accepted guardian pair exists as mutual 'accepted' chat contacts.
   * Respects both chat blocks (contacts.status = 'blocked') and guardian blocks
   * in either direction, and never unblocks a blocked relationship.
   */
  static async ensureMutualContactForGuardian(
    userA: number | string,
    userB: number | string,
  ): Promise<void> {
    const a = Number(userA);
    const b = Number(userB);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a <= 0 || b <= 0 || a === b) {
      return;
    }

    await db.query(
      `INSERT INTO contacts (user_id, contact_user_id, status)
       SELECT pair.uid, pair.cid, 'accepted'
       FROM (VALUES ($1::int, $2::int), ($2::int, $1::int)) AS pair(uid, cid)
       WHERE EXISTS (
           SELECT 1 FROM users u1 WHERE u1.id = $1::int AND u1.is_active IS NOT FALSE
         )
         AND EXISTS (
           SELECT 1 FROM users u2 WHERE u2.id = $2::int AND u2.is_active IS NOT FALSE
         )
         AND NOT EXISTS (
           SELECT 1 FROM contacts cb
           WHERE cb.status = 'blocked'
             AND (
               (cb.user_id = $1::int AND cb.contact_user_id = $2::int)
               OR (cb.user_id = $2::int AND cb.contact_user_id = $1::int)
             )
         )
         AND NOT EXISTS (
           SELECT 1 FROM guardian_blocks gb
           WHERE (gb.guardian_user_id = $1::int AND gb.blocked_user_id = $2::int)
              OR (gb.guardian_user_id = $2::int AND gb.blocked_user_id = $1::int)
         )
       ON CONFLICT (user_id, contact_user_id)
       DO UPDATE SET status = 'accepted'
       WHERE contacts.status = 'pending';`,
      [a, b],
    );
  }

  /**
   * Cleans up auto-linked mutual chat contacts when a guardian link ends,
   * is declined, or is deleted. Never deletes explicit 'blocked' rows or
   * pairs that still share another accepted guardian link in either direction.
   */
  static async removeMutualContactForGuardian(
    userA: number | string,
    userB: number | string,
  ): Promise<void> {
    const a = Number(userA);
    const b = Number(userB);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a <= 0 || b <= 0 || a === b) {
      return;
    }
    await db.query(
      `DELETE FROM contacts
       WHERE status <> 'blocked'
         AND (
           (user_id = $1::int AND contact_user_id = $2::int)
           OR (user_id = $2::int AND contact_user_id = $1::int)
         )
         AND NOT EXISTS (
           SELECT 1 FROM trusted_contacts tc
           WHERE tc.status = 'accepted'
             AND (
               (tc.user_id = $1::int AND tc.guardian_user_id = $2::int)
               OR (tc.user_id = $2::int AND tc.guardian_user_id = $1::int)
             )
         );`,
      [a, b],
    );
  }

  /**
   * Lazily backfills any already-accepted trusted_contacts pairs involving userId
   * into mutual 'accepted' chat contacts (skipping blocked or inactive users).
   */
  static async syncAcceptedGuardiansForUser(userId: number): Promise<void> {
    const uid = Number(userId);
    if (!Number.isInteger(uid) || uid <= 0) return;

    await db.query(
      `WITH accepted_pairs AS (
         SELECT DISTINCT
           LEAST(tc.user_id, tc.guardian_user_id)::int AS user_a,
           GREATEST(tc.user_id, tc.guardian_user_id)::int AS user_b
         FROM trusted_contacts tc
         JOIN users ua ON ua.id = tc.user_id AND ua.is_active IS NOT FALSE
         JOIN users ub ON ub.id = tc.guardian_user_id AND ub.is_active IS NOT FALSE
         WHERE tc.status = 'accepted'
           AND tc.guardian_user_id IS NOT NULL
           AND tc.user_id <> tc.guardian_user_id
           AND (tc.user_id = $1::int OR tc.guardian_user_id = $1::int)
           AND NOT EXISTS (
             SELECT 1 FROM contacts cb
             WHERE cb.status = 'blocked'
               AND (
                 (cb.user_id = tc.user_id AND cb.contact_user_id = tc.guardian_user_id)
                 OR (cb.user_id = tc.guardian_user_id AND cb.contact_user_id = tc.user_id)
               )
           )
           AND NOT EXISTS (
             SELECT 1 FROM guardian_blocks gb
             WHERE (gb.guardian_user_id = tc.user_id AND gb.blocked_user_id = tc.guardian_user_id)
                OR (gb.guardian_user_id = tc.guardian_user_id AND gb.blocked_user_id = tc.user_id)
           )
       )
       INSERT INTO contacts (user_id, contact_user_id, status)
       SELECT user_a, user_b, 'accepted' FROM accepted_pairs
       UNION ALL
       SELECT user_b, user_a, 'accepted' FROM accepted_pairs
       ON CONFLICT (user_id, contact_user_id)
       DO UPDATE SET status = 'accepted'
       WHERE contacts.status = 'pending';`,
      [uid],
    );
  }

  /**
   * C1 privacy fix: only expose peer email when contacts are mutually accepted;
   * mask incoming 'blocked' rows so blocked users cannot infer block state.
   */
  static async listContacts(userId: number): Promise<ChatContact[]> {
    const res = await db.query(
      `SELECT u.id AS peer_id, u.name, u.email,
              out_c.status AS outgoing_status,
              in_c.status AS incoming_status,
              GREATEST(COALESCE(out_c.created_at, 'epoch'::timestamptz), COALESCE(in_c.created_at, 'epoch'::timestamptz)) AS created_at
       FROM users u
       LEFT JOIN contacts out_c ON out_c.user_id = $1 AND out_c.contact_user_id = u.id
       LEFT JOIN contacts in_c ON in_c.user_id = u.id AND in_c.contact_user_id = $1
       WHERE (out_c.user_id IS NOT NULL OR (in_c.user_id IS NOT NULL AND in_c.status <> 'blocked'))
         AND u.is_active IS NOT FALSE
       ORDER BY created_at DESC;`,
      [userId],
    );
    return res.rows.map((r: any) => {
      const isMutual =
        r.outgoing_status === "accepted" && r.incoming_status === "accepted";
      const safeIncoming =
        r.incoming_status === "blocked" ? null : r.incoming_status || null;
      return {
        userId: Number(r.peer_id),
        name: r.name,
        email: isMutual ? r.email : undefined,
        outgoingStatus: r.outgoing_status || null,
        incomingStatus: safeIncoming,
        isMutual,
        createdAt:
          r.created_at instanceof Date
            ? r.created_at.toISOString()
            : String(r.created_at),
      };
    });
  }

  static async areMutualContacts(
    userA: number,
    userB: number,
  ): Promise<boolean> {
    const res = await db.query(
      `SELECT BOOL_OR(status = 'blocked') AS has_block,
              COUNT(*) FILTER (WHERE status = 'accepted')::int AS accepted_cnt
       FROM contacts
       WHERE ((user_id = $1 AND contact_user_id = $2)
          OR (user_id = $2 AND contact_user_id = $1))
         AND NOT EXISTS (
           SELECT 1 FROM guardian_blocks gb
           WHERE (gb.guardian_user_id = $1 AND gb.blocked_user_id = $2)
              OR (gb.guardian_user_id = $2 AND gb.blocked_user_id = $1)
         );`,
      [userA, userB],
    );
    if (res.rows[0]?.has_block) return false;
    return Number(res.rows[0]?.accepted_cnt || 0) === 2;
  }

  /**
   * H2: Close any open CHT-1 thread 24 hours after its walk or SOS ends.
   */
  static async closeThreadForRef(
    kind: "journey" | "sos",
    refId: number,
  ): Promise<void> {
    await db
      .query(
        `UPDATE threads
         SET closed_at = COALESCE(closed_at, NOW() + INTERVAL '24 hours')
         WHERE kind = $1 AND ref_id = $2;`,
        [kind, refId],
      )
      .catch(() => {});
  }

  private static isGuardianAllowedOnJourney(
    journey: any,
    guardianId: number,
  ): boolean {
    if (!Array.isArray(journey?.trusted_contact_ids)) return true;
    return journey.trusted_contact_ids.map(String).includes(String(guardianId));
  }

  private static async isGuardianOnSosAlert(
    sosId: number,
    ownerId: number,
    guardianId: number,
    isTest: boolean,
  ): Promise<boolean> {
    if (isTest) {
      const res = await db.query(
        `SELECT 1
         FROM alert_deliveries ad
         JOIN trusted_contacts tc ON tc.id = ad.contact_id
         JOIN users u ON u.id = tc.guardian_user_id
         WHERE ad.sos_id = $1
           AND tc.guardian_user_id = $2
           AND tc.status = 'accepted'
           AND tc.user_id = $3
           AND u.is_active IS NOT FALSE
           AND u.email_verified_at IS NOT NULL
         LIMIT 1;`,
        [sosId, guardianId, ownerId],
      );
      return res.rows.length > 0;
    }
    return SosRepository.isUserGuardian(ownerId, guardianId);
  }

  // ---- Threads & Access Control (CHT-1 & CHT-2) ----

  static async openOrGetThread(params: {
    kind: ChatThreadKind;
    refId?: number | null;
    peerUserId?: number | null;
    requesterId: number;
    requesterRole?: string;
  }): Promise<ChatThread> {
    if (params.kind === "direct") {
      const peerId = Number(params.peerUserId);
      if (!Number.isInteger(peerId) || peerId <= 0 || peerId === params.requesterId) {
        throw new AppError("Valid peerUserId is required for direct chat", 400);
      }
      const mutual = await this.areMutualContacts(params.requesterId, peerId);
      if (!mutual) {
        throw new AppError(
          "Both users must accept each other as contacts before chatting",
          403,
        );
      }
      const a = Math.min(params.requesterId, peerId);
      const b = Math.max(params.requesterId, peerId);
      const existing = await db.query(
        `SELECT * FROM threads WHERE kind = 'direct' AND LEAST(user_a, user_b) = $1 AND GREATEST(user_a, user_b) = $2 LIMIT 1;`,
        [a, b],
      );
      if (existing.rows[0]) {
        return mapThreadRow(existing.rows[0], params.requesterId);
      }
      const id = crypto.randomUUID();
      const inserted = await db.query(
        `INSERT INTO threads (id, kind, user_a, user_b)
         VALUES ($1::uuid, 'direct', $2, $3)
         ON CONFLICT (LEAST(user_a, user_b), GREATEST(user_a, user_b))
           WHERE kind = 'direct' AND user_a IS NOT NULL AND user_b IS NOT NULL
         DO UPDATE SET kind = EXCLUDED.kind
         RETURNING *;`,
        [id, a, b],
      );
      return mapThreadRow(inserted.rows[0], params.requesterId);
    }

    const refId = Number(params.refId);
    if (!Number.isInteger(refId) || refId <= 0) {
      throw new AppError(`Valid refId is required for ${params.kind} thread`, 400);
    }

    let closedAt: Date | null = null;
    if (params.kind === "journey") {
      const journey = await JourneyRepository.findById(refId);
      if (!journey) throw new AppError("Journey not found", 404);
      const ownerId = Number(journey.user_id);
      const isOwner = ownerId === Number(params.requesterId);
      const isGuardian =
        !isOwner &&
        this.isGuardianAllowedOnJourney(journey, params.requesterId) &&
        (await SosRepository.isUserGuardian(ownerId, params.requesterId));
      // Per CHT-1 spec: staff cannot read journey threads
      if (!isOwner && !isGuardian) {
        throw new AppError("Forbidden: Not a participant in this journey thread", 403);
      }
      if (journey.ended_at) {
        closedAt = new Date(new Date(journey.ended_at).getTime() + 24 * 3600 * 1000);
      }
    } else {
      const alert = await SosRepository.findById(refId);
      if (!alert || !alert.user_id) throw new AppError("SOS alert not found", 404);
      const ownerId = Number(alert.user_id);
      const isOwner = ownerId === Number(params.requesterId);
      const isStaff =
        params.requesterRole === "admin" || params.requesterRole === "moderator";
      if (isStaff && alert.is_test) {
        throw new AppError("Forbidden: Staff cannot join drill SOS threads", 403);
      }
      const isGuardian =
        isOwner || isStaff
          ? false
          : await this.isGuardianOnSosAlert(
              refId,
              ownerId,
              params.requesterId,
              Boolean(alert.is_test),
            );
      if (!isOwner && !isStaff && !isGuardian) {
        throw new AppError("Forbidden: Not a participant in this SOS thread", 403);
      }
      if (alert.status === "resolved") {
        const baseTime = (alert as any).resolved_at
          ? new Date((alert as any).resolved_at).getTime()
          : Date.now();
        closedAt = new Date(baseTime + 24 * 3600 * 1000);
      }
      if (isStaff && !isOwner) {
        await db
          .query(
            `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
             VALUES ($1, 'sos_thread_view', 'sos_alert', $2, $3::jsonb);`,
            [
              params.requesterId,
              refId,
              JSON.stringify({
                subjectUserId: ownerId,
                actorRole: params.requesterRole,
              }),
            ],
          )
          .catch(() => {});
      }
    }

    const existing = await db.query(
      `SELECT * FROM threads WHERE kind = $1 AND ref_id = $2 LIMIT 1;`,
      [params.kind, refId],
    );
    if (existing.rows[0]) {
      return mapThreadRow(existing.rows[0], params.requesterId);
    }

    const id = crypto.randomUUID();
    const inserted = await db.query(
      `INSERT INTO threads (id, kind, ref_id, closed_at)
       VALUES ($1::uuid, $2, $3, $4)
       ON CONFLICT (kind, ref_id)
         WHERE kind IN ('journey', 'sos') AND ref_id IS NOT NULL
       DO UPDATE SET kind = EXCLUDED.kind
       RETURNING *;`,
      [id, params.kind, refId, closedAt],
    );
    return mapThreadRow(inserted.rows[0], params.requesterId);
  }

  static async assertThreadAccess(
    threadId: string,
    requesterId: number,
    requesterRole?: string,
  ): Promise<{ thread: any; recipientIds: number[] }> {
    const res = await db.query(`SELECT * FROM threads WHERE id = $1::uuid LIMIT 1;`, [
      threadId,
    ]);
    const thread = res.rows[0];
    if (!thread) throw new AppError("Chat thread not found", 404);

    if (thread.kind === "direct") {
      const a = Number(thread.user_a);
      const b = Number(thread.user_b);
      if (requesterId !== a && requesterId !== b) {
        throw new AppError("Forbidden: Not a participant in this chat", 403);
      }
      const mutual = await this.areMutualContacts(a, b);
      if (!mutual) {
        throw new AppError("Chat unavailable: mutual contact required", 403);
      }
      const other = requesterId === a ? b : a;
      return { thread, recipientIds: [other] };
    }

    if (thread.kind === "journey") {
      const journey = await JourneyRepository.findById(Number(thread.ref_id));
      if (!journey) throw new AppError("Journey not found", 404);
      const ownerId = Number(journey.user_id);
      const isOwner = requesterId === ownerId;
      const isGuardian =
        !isOwner &&
        this.isGuardianAllowedOnJourney(journey, requesterId) &&
        (await SosRepository.isUserGuardian(ownerId, requesterId));
      if (!isOwner && !isGuardian) {
        throw new AppError("Forbidden: Not authorized for this journey thread", 403);
      }
      const guardianIds = (await SosRepository.findGuardianUserIds(ownerId))
        .map(Number)
        .filter((gid) => this.isGuardianAllowedOnJourney(journey, gid));
      const recipients = [ownerId, ...guardianIds].filter(
        (id) => id !== requesterId,
      );
      return { thread, recipientIds: Array.from(new Set(recipients)) };
    }

    // SOS thread
    const alert = await SosRepository.findById(Number(thread.ref_id));
    if (!alert || !alert.user_id) throw new AppError("SOS alert not found", 404);
    const ownerId = Number(alert.user_id);
    const isOwner = requesterId === ownerId;
    const isStaff =
      requesterRole === "admin" || requesterRole === "moderator";
    if (isStaff && alert.is_test) {
      throw new AppError("Forbidden: Staff cannot access drill SOS threads", 403);
    }
    const isGuardian =
      isOwner || isStaff
        ? false
        : await this.isGuardianOnSosAlert(
            Number(thread.ref_id),
            ownerId,
            requesterId,
            Boolean(alert.is_test),
          );
    if (!isOwner && !isStaff && !isGuardian) {
      throw new AppError("Forbidden: Not authorized for this SOS thread", 403);
    }
    // H5: Only push chat notifications to guardians actually paged in alert_deliveries (or owner)
    const pagedRes = await db.query(
      `SELECT DISTINCT tc.guardian_user_id AS id
       FROM alert_deliveries ad
       JOIN trusted_contacts tc ON tc.id = ad.contact_id
       JOIN users u ON u.id = tc.guardian_user_id
       WHERE ad.sos_id = $1
         AND tc.status = 'accepted'
         AND tc.guardian_user_id IS NOT NULL
         AND u.is_active IS NOT FALSE
         AND u.email_verified_at IS NOT NULL;`,
      [thread.ref_id],
    );
    const pagedIds = (pagedRes.rows || []).map((r: any) => Number(r.id));
    const fallbackGuardians =
      pagedIds.length > 0 || alert.is_test
        ? pagedIds
        : (await SosRepository.findGuardianUserIds(ownerId)).map(Number);
    const recipients = [ownerId, ...fallbackGuardians].filter(
      (id) => id !== requesterId,
    );
    return { thread, recipientIds: Array.from(new Set(recipients)) };
  }

  static async listMessages(params: {
    threadId: string;
    requesterId: number;
    requesterRole?: string;
    limit?: number;
  }): Promise<ChatMessage[]> {
    await this.assertThreadAccess(
      params.threadId,
      params.requesterId,
      params.requesterRole,
    );
    const safeLimit = Math.min(Math.max(1, params.limit || 100), 200);
    const res = await db.query(
      `SELECT m.*, u.name AS sender_name
       FROM messages m
       LEFT JOIN users u ON u.id = m.sender_id
       WHERE m.thread_id = $1::uuid
       ORDER BY m.created_at ASC
       LIMIT $2;`,
      [params.threadId, safeLimit],
    );
    return res.rows.map(mapMessageRow);
  }

  static async sendMessage(params: {
    threadId: string;
    senderId: number;
    senderRole?: string;
    clientId: string;
    kind: ChatMessageKind;
    body?: string | null;
    media?: {
      publicId: string;
      resourceType: "image" | "video";
      format?: string | null;
      url: string;
      bytes: number;
      seconds?: number | null;
    } | null;
  }): Promise<{ message: ChatMessage; duplicate: boolean; recipientIds: number[] }> {
    const { thread, recipientIds } = await this.assertThreadAccess(
      params.threadId,
      params.senderId,
      params.senderRole,
    );

    if (thread.closed_at && new Date(thread.closed_at).getTime() <= Date.now()) {
      throw new AppError(
        "This thread is closed (24 hours after the walk/SOS ended).",
        403,
      );
    }

    if (
      (thread.kind === "journey" || thread.kind === "sos") &&
      params.body &&
      params.body.length > 500
    ) {
      throw new AppError(
        "Walk/SOS thread messages are limited to 500 characters.",
        400,
      );
    }

    // M6: Atomic insert with ON CONFLICT DO NOTHING + sender ownership check on duplicate
    const insertRes = await db.query(
      `INSERT INTO messages
         (thread_id, sender_id, client_id, kind, body, media_url, media_public_id, media_resource_type, media_format, media_seconds, media_bytes)
       VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (thread_id, client_id) DO NOTHING
       RETURNING *;`,
      [
        params.threadId,
        params.senderId,
        params.clientId,
        params.kind,
        params.body ?? null,
        null, // regenerate signed URL from media_public_id + media_format on read
        params.media?.publicId ?? null,
        params.media?.resourceType ?? null,
        params.media?.format ?? null,
        params.media?.seconds ?? null,
        params.media?.bytes ?? null,
      ],
    );

    if (insertRes.rows.length === 0) {
      const dupRes = await db.query(
        `SELECT m.*, u.name AS sender_name
         FROM messages m
         LEFT JOIN users u ON u.id = m.sender_id
         WHERE m.thread_id = $1::uuid AND m.client_id = $2::uuid
         LIMIT 1;`,
        [params.threadId, params.clientId],
      );
      const existing = dupRes.rows[0];
      if (!existing) {
        throw new AppError("Message conflict; please retry.", 409);
      }
      if (Number(existing.sender_id) !== Number(params.senderId)) {
        throw new AppError("clientId already used by another participant", 409);
      }
      return {
        message: mapMessageRow(existing),
        duplicate: true,
        recipientIds,
      };
    }

    await db.query(
      `UPDATE threads SET last_message_at = CURRENT_TIMESTAMP WHERE id = $1::uuid;`,
      [params.threadId],
    );

    const senderRes = await db.query(
      `SELECT name FROM users WHERE id = $1 LIMIT 1;`,
      [params.senderId],
    );
    const senderName = senderRes.rows[0]?.name || "Safora user";
    const message = mapMessageRow({
      ...insertRes.rows[0],
      sender_name: senderName,
    });

    if (recipientIds.length > 0) {
      const mutedBy: number[] = Array.isArray(thread.muted_by)
        ? thread.muted_by.map((x: any) => Number(x))
        : [];
      const notifyIds = recipientIds.filter((id) => !mutedBy.includes(id));
      if (notifyIds.length > 0) {
        const tokRes = await db.query(
          `SELECT fcm_token FROM users WHERE id = ANY($1::int[]) AND fcm_token IS NOT NULL AND is_active IS NOT FALSE;`,
          [notifyIds],
        );
        const tokens = tokRes.rows.map((r: any) => r.fcm_token).filter(Boolean);
        if (tokens.length > 0) {
          FirebaseService.sendSafetyAlert(tokens, {
            title: `Message from ${senderName}`,
            body:
              params.kind === "voice"
                ? "Voice note"
                : params.kind === "image"
                  ? "Photo"
                  : (params.body || "New message").slice(0, 120),
            data: {
              type: "CHAT_MESSAGE",
              threadId: params.threadId,
              kind: thread.kind,
              senderName,
              ...(thread.kind === "direct"
                ? { peerUserId: String(params.senderId) }
                : thread.ref_id != null
                  ? { refId: String(thread.ref_id) }
                  : {}),
            },
          }).catch(() => {});
        }
      }
    }

    return { message, duplicate: false, recipientIds };
  }

  static async assertMediaQuota(
    userId: number,
    voiceSeconds?: number | null,
  ): Promise<void> {
    if (voiceSeconds != null) {
      if (voiceSeconds < 0 || voiceSeconds > MAX_VOICE_SECONDS) {
        throw new AppError(
          "Voice notes must be between 0 and 120 seconds.",
          400,
        );
      }
    }
    const res = await db.query(
      `SELECT COUNT(*)::int AS cnt
       FROM messages
       WHERE sender_id = $1
         AND media_bytes IS NOT NULL
         AND created_at > NOW() - INTERVAL '24 hours';`,
      [userId],
    );
    if (Number(res.rows[0]?.cnt || 0) >= DAILY_MEDIA_QUOTA) {
      throw new AppError(
        `Daily chat media quota reached (${DAILY_MEDIA_QUOTA}/day).`,
        429,
      );
    }
  }

  static async markThreadRead(
    threadId: string,
    readerId: number,
    readerRole?: string,
  ): Promise<number> {
    await this.assertThreadAccess(threadId, readerId, readerRole);
    const res = await db.query(
      `UPDATE messages
       SET delivered_at = COALESCE(delivered_at, CURRENT_TIMESTAMP),
           read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
       WHERE thread_id = $1::uuid
         AND sender_id IS DISTINCT FROM $2
         AND read_at IS NULL;`,
      [threadId, readerId],
    );
    return res.rowCount ?? 0;
  }

  static async muteThread(
    threadId: string,
    userId: number,
    muted: boolean,
    role?: string,
  ): Promise<void> {
    await this.assertThreadAccess(threadId, userId, role);
    if (muted) {
      await db.query(
        `UPDATE threads
         SET muted_by = CASE WHEN $2 = ANY(muted_by) THEN muted_by ELSE array_append(muted_by, $2) END
         WHERE id = $1::uuid;`,
        [threadId, userId],
      );
    } else {
      await db.query(
        `UPDATE threads SET muted_by = array_remove(muted_by, $2) WHERE id = $1::uuid;`,
        [threadId, userId],
      );
    }
  }

  static async deleteMessage(
    messageId: number,
    requesterId: number,
  ): Promise<{ threadId: string; deleted: boolean }> {
    const res = await db.query(
      `UPDATE messages
       SET deleted_at = CURRENT_TIMESTAMP,
           body = NULL,
           media_url = NULL
       WHERE id = $1 AND sender_id = $2 AND deleted_at IS NULL
       RETURNING thread_id, media_public_id, media_resource_type;`,
      [messageId, requesterId],
    );
    const row = res.rows[0];
    if (!row) throw new AppError("Message not found or not authorized", 404);
    if (row.media_public_id) {
      CloudinaryService.deleteChatMedia(
        row.media_public_id,
        row.media_resource_type === "video" ? "video" : "image",
      ).catch((err) => {
        console.warn(
          `[Chat] Failed deleting Cloudinary media ${row.media_public_id}:`,
          err,
        );
      });
    }
    return { threadId: row.thread_id, deleted: true };
  }

  static async reportMessage(
    messageId: number,
    reporterId: number,
    reason: string,
    reporterRole?: string,
  ): Promise<{ flagId: number; duplicate?: boolean }> {
    const res = await db.query(
      `SELECT id, thread_id, sender_id, deleted_at FROM messages WHERE id = $1 LIMIT 1;`,
      [messageId],
    );
    const msg = res.rows[0];
    if (!msg) throw new AppError("Message not found", 404);
    await this.assertThreadAccess(msg.thread_id, reporterId, reporterRole);
    if (!msg.sender_id) {
      throw new AppError("Cannot report a system or deleted-user message", 400);
    }
    if (Number(msg.sender_id) === Number(reporterId)) {
      throw new AppError("You cannot report your own message", 400);
    }

    const prefix = `[chat_msg:${messageId}]`;
    const dupFlag = await db.query(
      `SELECT id FROM abuse_flags
       WHERE flagged_by = $1 AND status = 'open' AND reason LIKE $2
       LIMIT 1;`,
      [reporterId, `${prefix}%`],
    );
    if (dupFlag.rows[0]) {
      return { flagId: Number(dupFlag.rows[0].id), duplicate: true };
    }

    const flagRes = await db.query(
      `INSERT INTO abuse_flags (flagged_user_id, flagged_by, reason, evidence_report_ids, status)
       VALUES ($1, $2, $3, '{}'::int[], 'open')
       RETURNING id;`,
      [msg.sender_id, reporterId, `${prefix} ${reason.trim()}`],
    );
    return { flagId: Number(flagRes.rows[0].id) };
  }

  /**
   * 30-day retention helper (wired into POST /api/internal/retention).
   */
  static async purgeExpiredMessages(dryRun = false): Promise<{
    deletedMessages: number;
    deletedThreads: number;
    mediaDeleted: number;
  }> {
    if (dryRun) {
      const countRes = await db.query(
        `SELECT COUNT(*)::int AS cnt
         FROM messages
         WHERE thread_id IN (
           SELECT id FROM threads
           WHERE COALESCE(last_message_at, created_at) < NOW() - INTERVAL '30 days'
         );`,
      );
      return {
        deletedMessages: Number(countRes.rows[0]?.cnt || 0),
        deletedThreads: 0,
        mediaDeleted: 0,
      };
    }

    const delMsgs = await db.query(
      `DELETE FROM messages
       WHERE thread_id IN (
         SELECT id FROM threads
         WHERE COALESCE(last_message_at, created_at) < NOW() - INTERVAL '30 days'
       )
       RETURNING media_public_id, media_resource_type;`,
    );

    const mediaAssets = (delMsgs.rows || []).filter(
      (r: any) => Boolean(r.media_public_id),
    );
    let mediaDeleted = 0;
    if (mediaAssets.length > 0) {
      const results = await Promise.allSettled(
        mediaAssets.map((m: any) =>
          CloudinaryService.deleteChatMedia(
            String(m.media_public_id),
            m.media_resource_type === "video" ? "video" : "image",
          ),
        ),
      );
      mediaDeleted = results.filter(
        (r) => r.status === "fulfilled" && r.value,
      ).length;
    }

    const delThreads = await db.query(
      `DELETE FROM threads t
       WHERE COALESCE(t.last_message_at, t.created_at) < NOW() - INTERVAL '30 days'
         AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id);`,
    );

    return {
      deletedMessages: delMsgs.rowCount ?? 0,
      deletedThreads: delThreads.rowCount ?? 0,
      mediaDeleted,
    };
  }
}
