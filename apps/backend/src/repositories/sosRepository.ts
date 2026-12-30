import { db } from "../config/database";
import { SosAlertRow } from "../models/SosAlert";
import { TrustedContactRow } from "../models/TrustedContact";
import { NotificationRow } from "../models/Notification";
import { UserRepository } from "./userRepository";
import { ChatService } from "../services/chatService";

export interface CreateAlertData {
  userId: string | number;
  journeyId?: string | number | null;
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  batteryPercentage?: number | null;
  audioUrl?: string | null;
  isTest?: boolean;
  source?: string | null;
  escalationReason?: string | null;
}

export class SosRepository {
  static async createAlert(data: CreateAlertData): Promise<SosAlertRow> {
    const result = await db.query(
      `INSERT INTO sos_alerts (
         user_id, journey_id, latitude, longitude,
         location, accuracy, battery_percentage, audio_url, is_test, source, escalation_reason, status
       )
       VALUES (
         $1, $2, $3, $4,
         ST_SetSRID(ST_MakePoint($4, $3), 4326)::geography,
         $5, $6, $7, $8, COALESCE($9, 'user'), $10, 'dispatched'
       )
       RETURNING *;`,
      [
        data.userId,
        data.journeyId ?? null,
        data.latitude,
        data.longitude,
        data.accuracy ?? null,
        data.batteryPercentage ?? null,
        data.audioUrl ?? null,
        Boolean(data.isTest),
        data.source ?? "user",
        data.escalationReason ?? null,
      ],
    );
    return result.rows[0];
  }

  static async findContactsByUserId(
    userId: string | number,
  ): Promise<TrustedContactRow[]> {
    const result = await db.query(
      `SELECT * FROM trusted_contacts
       WHERE user_id = $1
         AND status <> 'revoked'
       ORDER BY priority_tier ASC, created_at DESC;`,
      [userId],
    );
    return result.rows;
  }

  static async findPendingRequestsForGuardian(
    guardianUserId: string | number,
  ): Promise<any[]> {
    const result = await db.query(
      `SELECT tc.id, tc.user_id as ward_user_id, tc.relationship, tc.priority_tier, tc.created_at, tc.status,
              u.name as ward_name
       FROM trusted_contacts tc
       JOIN users u ON tc.user_id = u.id
       WHERE tc.guardian_user_id = $1 AND tc.status = 'pending'
       ORDER BY tc.created_at DESC;`,
      [guardianUserId],
    );
    return result.rows;
  }

  static async findWardsForGuardian(
    guardianUserId: string | number,
  ): Promise<any[]> {
    const result = await db.query(
      `SELECT tc.id, tc.user_id as ward_user_id, tc.relationship, tc.priority_tier, tc.accepted_at, tc.created_at, tc.status,
              u.name as ward_name, u.email as ward_email, u.phone as ward_phone
       FROM trusted_contacts tc
       JOIN users u ON tc.user_id = u.id
       WHERE tc.guardian_user_id = $1 AND tc.status = 'accepted'
       ORDER BY tc.created_at DESC;`,
      [guardianUserId],
    );
    return result.rows;
  }

  static async respondToGuardianRequest(
    contactId: string | number,
    guardianUserId: string | number,
    action: "accept" | "decline",
  ): Promise<TrustedContactRow | null> {
    const status = action === "accept" ? "accepted" : "declined";
    const result =
      action === "accept"
        ? await db.query(
            `UPDATE trusted_contacts
             SET status = 'accepted',
                 accepted_at = NOW(),
                 revoked_at = NULL
             WHERE id = $1
               AND guardian_user_id = $2
               AND status = 'pending'
             RETURNING *;`,
            [contactId, guardianUserId],
          )
        : await db.query(
            `UPDATE trusted_contacts
             SET status = 'declined',
                 revoked_at = NOW()
             WHERE id = $1
               AND guardian_user_id = $2
               AND status IN ('pending', 'accepted')
             RETURNING *;`,
            [contactId, guardianUserId],
          );
    const updated = result.rows[0] || null;
    if (updated) {
      await db
        .query(
          `UPDATE guardian_invites
           SET used_at = NOW()
           WHERE contact_id = $1 AND used_at IS NULL;`,
          [contactId],
        )
        .catch(() => {});
    }
    if (updated && status === "declined") {
      await db.query(
        `UPDATE journeys
         SET trusted_contact_ids = array_remove(trusted_contact_ids, $2::int)
         WHERE user_id = $1
           AND status IN ('active', 'deviated')
           AND trusted_contact_ids IS NOT NULL;`,
        [updated.user_id, guardianUserId],
      );
    }
    return updated;
  }

  static async addContact(
    userId: string | number,
    data: {
      name: string;
      phone: string;
      email?: string;
      relationship?: string;
      priorityTier?: 1 | 2 | 3;
    },
  ): Promise<TrustedContactRow> {
    const targetEmail = data.email?.trim().toLowerCase() || null;
    const targetPhone = data.phone.trim();
    const priorityTier: 1 | 2 | 3 =
      data.priorityTier === 2 ? 2 : data.priorityTier === 3 ? 3 : 1;
    let guardianUser: any = null;

    // ACC-5: Only match accounts with VERIFIED email addresses to prevent alert interception!
    if (targetEmail) {
      guardianUser = await this.findUserByEmail(targetEmail);
    } else if (targetPhone) {
      guardianUser = await this.findUserByPhone(targetPhone);
    }

    // Never self-link as own guardian
    if (guardianUser && String(guardianUser.id) === String(userId)) {
      guardianUser = null;
    }

    // Respect guardian "I don't know this person" blocks
    if (guardianUser) {
      const blockedRes = await db.query(
        `SELECT 1 FROM guardian_blocks
         WHERE guardian_user_id = $1 AND blocked_user_id = $2
         LIMIT 1;`,
        [guardianUser.id, userId],
      );
      if (blockedRes.rows.length > 0) {
        guardianUser = null;
      }
    }

    const status = "pending";
    const guardianUserId = guardianUser ? guardianUser.id : null;

    const result = await db.query(
      `INSERT INTO trusted_contacts (user_id, name, phone, email, relationship, status, guardian_user_id, priority_tier)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *;`,
      [
        userId,
        data.name.trim(),
        targetPhone,
        targetEmail,
        data.relationship || null,
        status,
        guardianUserId,
        priorityTier,
      ],
    );

    // If verified guardianUser is on Safora, notify them immediately
    if (guardianUser) {
      const sender = await UserRepository.findById(userId);
      const senderName = sender?.name || "A family member";
      await this.createNotification({
        userId: guardianUser.id,
        senderId: userId,
        senderName,
        senderPhone: sender?.phone,
        type: "guardian_request" as any,
        title: "Safety Guardian Request",
        body: `${senderName} added you as their trusted Safety Guardian. You will receive live location during Safe Walks they start, and SOS alerts.`,
      }).catch(() => {});
    }

    return result.rows[0];
  }

  static async deleteContact(
    userId: string | number,
    contactId: string | number,
  ): Promise<boolean> {
    // ACC-5: Soft-revoke so removed guardians are immediately excluded from fan-out while keeping audit trail
    const result = await db.query(
      `UPDATE trusted_contacts
       SET status = 'revoked',
           revoked_at = NOW()
       WHERE id = $1 AND user_id = $2 AND status <> 'revoked'
       RETURNING id, guardian_user_id;`,
      [contactId, userId],
    );
    if (result.rows.length === 0) return false;

    await db
      .query(
        `UPDATE guardian_invites
         SET used_at = NOW()
         WHERE contact_id = $1 AND used_at IS NULL;`,
        [contactId],
      )
      .catch(() => {});

    const deletedGuardianId = result.rows[0].guardian_user_id;
    if (deletedGuardianId != null) {
      await db
        .query(
          `UPDATE journeys
           SET trusted_contact_ids = array_remove(trusted_contact_ids, $2::int)
           WHERE user_id = $1 AND status IN ('active', 'deviated') AND trusted_contact_ids IS NOT NULL;`,
          [userId, Number(deletedGuardianId)],
        )
        .catch(() => {});
      await ChatService.removeMutualContactForGuardian(
        userId,
        deletedGuardianId,
      ).catch(() => {});
    }

    return true;
  }

  static async updateContact(
    userId: string | number,
    contactId: string | number,
    data: {
      name: string;
      phone: string;
      email?: string;
      relationship?: string;
      priorityTier?: 1 | 2 | 3;
    },
  ): Promise<TrustedContactRow | null> {
    const existingRes = await db.query(
      `SELECT * FROM trusted_contacts WHERE id = $1 AND user_id = $2 AND status <> 'revoked' LIMIT 1;`,
      [contactId, userId],
    );
    const existing = existingRes.rows[0];
    if (!existing) return null;

    const targetEmail = data.email?.trim().toLowerCase() || null;
    const targetPhone = data.phone.trim();
    const priorityTier: 1 | 2 | 3 =
      data.priorityTier === 2
        ? 2
        : data.priorityTier === 3
          ? 3
          : data.priorityTier === 1
            ? 1
            : (existing.priority_tier as 1 | 2 | 3) || 1;
    const emailChanged = (existing.email || null) !== targetEmail;
    const phoneChanged = existing.phone !== targetPhone;
    const oldGuardianId = existing.guardian_user_id;

    let guardianUserId = oldGuardianId;
    let status = existing.status;
    let newlyMatchedGuardian: any = null;

    if (emailChanged || phoneChanged) {
      let guardianUser: any = null;
      if (targetEmail) {
        guardianUser = await this.findUserByEmail(targetEmail);
      } else if (targetPhone) {
        guardianUser = await this.findUserByPhone(targetPhone);
      }
      if (guardianUser && String(guardianUser.id) === String(userId)) {
        guardianUser = null;
      }
      if (guardianUser) {
        const blockedRes = await db.query(
          `SELECT 1 FROM guardian_blocks
           WHERE guardian_user_id = $1 AND blocked_user_id = $2
           LIMIT 1;`,
          [guardianUser.id, userId],
        );
        if (blockedRes.rows.length > 0) {
          guardianUser = null;
        }
      }
      const resolvedId = guardianUser ? guardianUser.id : null;
      if (String(resolvedId ?? "") !== String(oldGuardianId ?? "")) {
        guardianUserId = resolvedId;
        status = "pending";
        newlyMatchedGuardian = guardianUser;
      }
    }

    const result = await db.query(
      `UPDATE trusted_contacts
       SET name = $1, phone = $2, email = $3, relationship = $4, guardian_user_id = $5, status = $6, priority_tier = $7,
           accepted_at = CASE WHEN $6::text = 'accepted' THEN accepted_at ELSE NULL END
       WHERE id = $8 AND user_id = $9
       RETURNING *;`,
      [
        data.name.trim(),
        targetPhone,
        targetEmail,
        data.relationship || null,
        guardianUserId,
        status,
        priorityTier,
        contactId,
        userId,
      ],
    );
    const updatedRow = result.rows[0] || null;
    if (!updatedRow) return null;

    if (emailChanged || phoneChanged) {
      await db
        .query(
          `UPDATE guardian_invites
           SET used_at = NOW()
           WHERE contact_id = $1 AND used_at IS NULL;`,
          [contactId],
        )
        .catch(() => {});
    }

    if (String(guardianUserId ?? "") !== String(oldGuardianId ?? "")) {
      if (oldGuardianId != null) {
        await db
          .query(
            `UPDATE journeys
             SET trusted_contact_ids = array_remove(trusted_contact_ids, $2::int)
             WHERE user_id = $1 AND status IN ('active', 'deviated') AND trusted_contact_ids IS NOT NULL;`,
            [userId, Number(oldGuardianId)],
          )
          .catch(() => {});
      }
      if (newlyMatchedGuardian) {
        const sender = await UserRepository.findById(userId);
        const senderName = sender?.name || "A family member";
        await this.createNotification({
          userId: newlyMatchedGuardian.id,
          senderId: userId,
          senderName,
          senderPhone: sender?.phone,
          type: "guardian_request" as any,
          title: "Safety Guardian Request",
          body: `${senderName} added you as their trusted Safety Guardian. You will receive live location during Safe Walks they start, and SOS alerts.`,
        }).catch(() => {});
      }
    }

    return updatedRow;
  }

  static async findUserByEmail(email: string): Promise<any | null> {
    // ACC-5: Only verified-email accounts can be matched as guardians
    const result = await db.query(
      `SELECT id, name, email, phone, fcm_token, email_verified_at
       FROM users
       WHERE LOWER(email) = LOWER($1)
         AND is_active IS NOT FALSE
         AND email_verified_at IS NOT NULL;`,
      [email.trim()],
    );
    return result.rows[0] || null;
  }

  static async findUserByPhone(phone: string): Promise<any | null> {
    const digitsOnly = phone.replace(/[^0-9]/g, "");
    if (!digitsOnly || digitsOnly.length < 7) return null;

    // 1. Prefer exact normalized digits match (verified email required for ACC-5)
    const exactResult = await db.query(
      `SELECT id, name, email, phone, fcm_token, email_verified_at
       FROM users
       WHERE phone IS NOT NULL
         AND is_active IS NOT FALSE
         AND email_verified_at IS NOT NULL
         AND REGEXP_REPLACE(phone, '[^0-9]', '', 'g') = $1
       LIMIT 2;`,
      [digitsOnly],
    );
    if (exactResult.rows.length === 1) return exactResult.rows[0];
    if (exactResult.rows.length > 1) return null;

    // 2. Fallback to last-10 match ONLY when caller supplied a local 10-digit number (no country code)
    if (digitsOnly.length === 10) {
      const fallbackResult = await db.query(
        `SELECT id, name, email, phone, fcm_token, email_verified_at
         FROM users
         WHERE phone IS NOT NULL
           AND is_active IS NOT FALSE
           AND email_verified_at IS NOT NULL
           AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) = $1
         LIMIT 2;`,
        [digitsOnly],
      );
      if (fallbackResult.rows.length === 1) return fallbackResult.rows[0];
    }

    return null;
  }

  static async createNotification(data: {
    userId: string | number;
    senderId?: string | number | null;
    senderName: string;
    senderPhone?: string | null;
    type?: string;
    title: string;
    body: string;
    latitude?: number | null;
    longitude?: number | null;
    batteryPercentage?: number | null;
    audioUrl?: string | null;
    sosAlertId?: string | number | null;
    journeyId?: string | number | null;
    isTest?: boolean;
  }): Promise<NotificationRow> {
    const result = await db.query(
      `INSERT INTO notifications (
         user_id, sender_id, sender_name, sender_phone,
         type, title, body, latitude, longitude,
         battery_percentage, audio_url, is_test, sos_alert_id, journey_id, is_read
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, FALSE)
       RETURNING *;`,
      [
        data.userId,
        data.senderId ?? null,
        data.senderName,
        data.senderPhone ?? null,
        data.type || "sos_alert",
        data.title,
        data.body,
        data.latitude ?? null,
        data.longitude ?? null,
        data.batteryPercentage ?? null,
        data.audioUrl ?? null,
        Boolean(data.isTest),
        data.sosAlertId ?? null,
        data.journeyId != null ? Number(data.journeyId) : null,
      ],
    );
    return result.rows[0];
  }

  static async countNotificationsByUserId(
    userId: string | number,
  ): Promise<number> {
    const result = await db.query(
      `SELECT COUNT(*) FROM notifications WHERE user_id = $1;`,
      [userId],
    );
    return parseInt(result.rows[0]?.count || "0", 10);
  }

  static async findNotificationsByUserId(
    userId: string | number,
    limit = 50,
    offset = 0,
  ): Promise<NotificationRow[]> {
    const result = await db.query(
      `SELECT n.*,
              sa.status AS sos_status,
              CASE
                WHEN n.sos_alert_id IS NOT NULL THEN EXISTS (
                  SELECT 1
                  FROM alert_deliveries ad
                  JOIN trusted_contacts tc ON tc.id = ad.contact_id
                  WHERE ad.sos_id = n.sos_alert_id
                    AND ad.status = 'acked'
                    AND tc.guardian_user_id = $1
                )
                ELSE FALSE
              END AS acked_by_me
       FROM notifications n
       LEFT JOIN sos_alerts sa ON sa.id = n.sos_alert_id
       WHERE n.user_id = $1
       ORDER BY n.created_at DESC
       LIMIT $2 OFFSET $3;`,
      [userId, limit, offset],
    );
    return result.rows;
  }

  static async markNotificationAsRead(
    userId: string | number,
    notificationId: string | number,
  ): Promise<boolean> {
    const result = await db.query(
      `UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2 RETURNING id;`,
      [notificationId, userId],
    );
    return result.rows.length > 0;
  }

  static async markAllNotificationsAsRead(
    userId: string | number,
  ): Promise<number> {
    const result = await db.query(
      `UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND is_read = FALSE RETURNING id;`,
      [userId],
    );
    return result.rowCount || 0;
  }

  static async deleteNotification(
    userId: string | number,
    notificationId: string | number,
  ): Promise<boolean> {
    const result = await db.query(
      `DELETE FROM notifications WHERE id = $1::bigint AND user_id = $2::integer RETURNING id;`,
      [notificationId, userId],
    );
    return result.rows.length > 0;
  }

  static async deleteNotificationsBatch(
    userId: string | number,
    notificationIds: number[],
  ): Promise<number> {
    if (notificationIds.length === 0) return 0;
    const result = await db.query(
      `DELETE FROM notifications
       WHERE user_id = $1::integer
         AND id = ANY($2::bigint[])
       RETURNING id;`,
      [userId, notificationIds],
    );
    return result.rowCount || 0;
  }

  static async clearAllNotifications(
    userId: string | number,
  ): Promise<number> {
    const result = await db.query(
      `DELETE FROM notifications WHERE user_id = $1::integer;`,
      [userId],
    );
    return result.rowCount || 0;
  }

  static async updateAudioUrl(
    alertId: string | number,
    userId: string | number,
    audioUrl: string,
  ): Promise<SosAlertRow | null> {
    const client = await db.connect();
    try {
      await client.query("BEGIN;");
      const result = await client.query(
        `UPDATE sos_alerts
         SET audio_url = $1
         WHERE id = $2 AND user_id = $3
         RETURNING *;`,
        [audioUrl, alertId, userId],
      );

      if (result.rows.length > 0) {
        await client.query(
          `UPDATE notifications
           SET audio_url = $1
           WHERE sos_alert_id = $2;`,
          [audioUrl, alertId],
        );
      }

      await client.query("COMMIT;");
      return result.rows[0] || null;
    } catch (err) {
      await client.query("ROLLBACK;").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  static async countAllAlerts(
    status?: string,
    includeTests = false,
  ): Promise<number> {
    const conditions: string[] = [];
    const params: any[] = [];
    if (!includeTests) {
      conditions.push("COALESCE(is_test, FALSE) = FALSE");
    }
    if (status) {
      params.push(status);
      conditions.push(`status = $${params.length}`);
    }
    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await db.query(
      `SELECT COUNT(*) FROM sos_alerts ${whereClause};`,
      params,
    );
    return parseInt(result.rows[0]?.count || "0", 10);
  }

  static async findAllAlerts(
    limit = 100,
    offset = 0,
    status?: string,
    includeTests = false,
  ): Promise<
    Array<
      SosAlertRow & {
        user_name?: string;
        user_phone?: string;
        user_email?: string;
      }
    >
  > {
    const conditions: string[] = [];
    const params: any[] = [limit, offset];
    if (!includeTests) {
      conditions.push("COALESCE(s.is_test, FALSE) = FALSE");
    }
    if (status) {
      params.push(status);
      conditions.push(`s.status = $${params.length}`);
    }
    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const query = `SELECT 
           s.id,
           s.user_id,
           u.name AS user_name,
           u.phone AS user_phone,
           u.email AS user_email,
           s.journey_id,
           s.latitude,
           s.longitude,
           s.accuracy,
           s.battery_percentage,
           s.status,
           s.audio_url,
           s.is_test,
           s.source,
           s.escalation_reason,
           s.resolved_at,
           s.assigned_responder_name,
           s.assigned_responder_phone,
           s.is_false_alarm,
           s.created_at
         FROM sos_alerts s
         LEFT JOIN users u ON s.user_id = u.id
         ${whereClause}
         ORDER BY s.created_at DESC
         LIMIT $1 OFFSET $2;`;
    const result = await db.query(query, params);
    return result.rows;
  }

  static async updateAlertStatus(
    alertId: string | number,
    status: string,
    expectedCurrentStatus?: string,
  ): Promise<SosAlertRow | null> {
    const isResolved = status === "resolved";
    if (expectedCurrentStatus) {
      const result = await db.query(
        `UPDATE sos_alerts
         SET status = $1,
             resolved_at = CASE WHEN $4::boolean THEN COALESCE(resolved_at, NOW()) ELSE resolved_at END
         WHERE id = $2 AND status = $3
         RETURNING *;`,
        [status, alertId, expectedCurrentStatus, isResolved],
      );
      return result.rows[0] || null;
    }
    const result = await db.query(
      `UPDATE sos_alerts
       SET status = $1,
           resolved_at = CASE WHEN $3::boolean THEN COALESCE(resolved_at, NOW()) ELSE resolved_at END
       WHERE id = $2
       RETURNING *;`,
      [status, alertId, isResolved],
    );
    return result.rows[0] || null;
  }

  static async findById(alertId: string | number): Promise<
    | (SosAlertRow & {
        user_name?: string;
        user_phone?: string;
        user_email?: string;
      })
    | null
  > {
    const result = await db.query(
      `SELECT 
         s.*,
         u.name AS user_name,
         u.phone AS user_phone,
         u.email AS user_email
       FROM sos_alerts s
       LEFT JOIN users u ON s.user_id = u.id
       WHERE s.id = $1;`,
      [alertId],
    );
    return result.rows[0] || null;
  }

  static async findAcceptedGuardiansForSos(
    userId: string | number,
  ): Promise<Array<{ id: number; fcm_token: string | null }>> {
    const result = await db.query(
      `SELECT DISTINCT u.id, u.fcm_token
       FROM trusted_contacts tc
       JOIN users u ON u.id = tc.guardian_user_id
       WHERE tc.user_id = $1
         AND tc.status = 'accepted'
         AND tc.guardian_user_id IS NOT NULL
         AND u.is_active IS NOT FALSE
         AND u.email_verified_at IS NOT NULL;`,
      [userId],
    );
    return result.rows;
  }

  static async findAcceptedGuardiansWithTier(
    userId: string | number,
  ): Promise<
    Array<{
      id: number;
      contact_id: number;
      priority_tier: 1 | 2 | 3;
      fcm_token: string | null;
      name: string;
      email?: string | null;
    }>
  > {
    const result = await db.query(
      `SELECT tc.id AS contact_id,
              u.id,
              COALESCE(tc.priority_tier, 1) AS priority_tier,
              u.fcm_token,
              COALESCE(tc.name, u.name) AS name,
              u.email
       FROM trusted_contacts tc
       JOIN users u ON u.id = tc.guardian_user_id
       WHERE tc.user_id = $1
         AND tc.status = 'accepted'
         AND tc.guardian_user_id IS NOT NULL
         AND u.is_active IS NOT FALSE
         AND u.email_verified_at IS NOT NULL
       ORDER BY COALESCE(tc.priority_tier, 1) ASC, tc.id ASC;`,
      [userId],
    );
    return result.rows.map((r: any) => ({
      id: Number(r.id),
      contact_id: Number(r.contact_id),
      priority_tier:
        Number(r.priority_tier) === 2
          ? 2
          : Number(r.priority_tier) === 3
            ? 3
            : 1,
      fcm_token: r.fcm_token || null,
      name: r.name || "Guardian",
      email: r.email || null,
    }));
  }

  static async findGuardianUserIds(
    userId: string | number,
  ): Promise<(string | number)[]> {
    const result = await db.query(
      `SELECT DISTINCT tc.guardian_user_id AS id
       FROM trusted_contacts tc
       JOIN users u ON u.id = tc.guardian_user_id
       WHERE tc.user_id = $1
         AND tc.status = 'accepted'
         AND tc.guardian_user_id IS NOT NULL
         AND u.is_active IS NOT FALSE
         AND u.email_verified_at IS NOT NULL;`,
      [userId],
    );
    return result.rows.map((r: any) => r.id);
  }

  static async isUserGuardian(
    ownerId: string | number,
    candidateUserId: string | number,
  ): Promise<boolean> {
    const guardianIds = await this.findGuardianUserIds(ownerId);
    return guardianIds.map(String).includes(String(candidateUserId));
  }
}
