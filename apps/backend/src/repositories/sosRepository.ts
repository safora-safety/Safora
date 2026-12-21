import { db } from "../config/database";
import { SosAlertRow } from "../models/SosAlert";
import { TrustedContactRow } from "../models/TrustedContact";
import { NotificationRow } from "../models/Notification";
import { UserRepository } from "./userRepository";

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
}

export class SosRepository {
  static async createAlert(data: CreateAlertData): Promise<SosAlertRow> {
    const result = await db.query(
      `INSERT INTO sos_alerts (
         user_id, journey_id, latitude, longitude,
         location, accuracy, battery_percentage, audio_url, is_test, source, status
       )
       VALUES (
         $1, $2, $3, $4,
         ST_SetSRID(ST_MakePoint($4, $3), 4326)::geography,
         $5, $6, $7, $8, COALESCE($9, 'user'), 'dispatched'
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
      ],
    );
    return result.rows[0];
  }

  static async findContactsByUserId(
    userId: string | number,
  ): Promise<TrustedContactRow[]> {
    const result = await db.query(
      `SELECT * FROM trusted_contacts WHERE user_id = $1 ORDER BY created_at DESC;`,
      [userId],
    );
    return result.rows;
  }

  static async findPendingRequestsForGuardian(
    guardianUserId: string | number,
  ): Promise<any[]> {
    const result = await db.query(
      `SELECT tc.id, tc.user_id as ward_user_id, tc.relationship, tc.created_at, tc.status,
              u.name as ward_name, u.email as ward_email, u.phone as ward_phone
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
      `SELECT tc.id, tc.user_id as ward_user_id, tc.relationship, tc.created_at, tc.status,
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
    const result = await db.query(
      `UPDATE trusted_contacts
       SET status = $1
       WHERE id = $2 AND guardian_user_id = $3
       RETURNING *;`,
      [status, contactId, guardianUserId],
    );
    const updated = result.rows[0] || null;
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
    },
  ): Promise<TrustedContactRow> {
    const targetEmail = data.email?.trim().toLowerCase();
    const targetPhone = data.phone.trim();
    let guardianUser: any = null;

    if (targetEmail) {
      guardianUser = await this.findUserByEmail(targetEmail);
    }
    if (!guardianUser && targetPhone) {
      guardianUser = await this.findUserByPhone(targetPhone);
    }

    const status = "pending";
    const guardianUserId = guardianUser ? guardianUser.id : null;

    const result = await db.query(
      `INSERT INTO trusted_contacts (user_id, name, phone, email, relationship, status, guardian_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *;`,
      [
        userId,
        data.name.trim(),
        targetPhone,
        targetEmail || null,
        data.relationship || null,
        status,
        guardianUserId,
      ],
    );

    // If guardianUser is on Safora, notify them immediately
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
        body: `${senderName} added you as their trusted Safety Guardian for Safe Walk escorts.`,
      }).catch(() => {});
    }

    return result.rows[0];
  }

  static async deleteContact(
    userId: string | number,
    contactId: string | number,
  ): Promise<boolean> {
    const result = await db.query(
      `DELETE FROM trusted_contacts WHERE id = $1 AND user_id = $2 RETURNING id, guardian_user_id;`,
      [contactId, userId],
    );
    if (result.rows.length === 0) return false;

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
    },
  ): Promise<TrustedContactRow | null> {
    const existingRes = await db.query(
      `SELECT * FROM trusted_contacts WHERE id = $1 AND user_id = $2 LIMIT 1;`,
      [contactId, userId],
    );
    const existing = existingRes.rows[0];
    if (!existing) return null;

    const targetEmail = data.email?.trim().toLowerCase() || null;
    const targetPhone = data.phone.trim();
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
      }
      if (!guardianUser && targetPhone) {
        guardianUser = await this.findUserByPhone(targetPhone);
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
       SET name = $1, phone = $2, email = $3, relationship = $4, guardian_user_id = $5, status = $6
       WHERE id = $7 AND user_id = $8
       RETURNING *;`,
      [
        data.name.trim(),
        targetPhone,
        targetEmail,
        data.relationship || null,
        guardianUserId,
        status,
        contactId,
        userId,
      ],
    );
    const updatedRow = result.rows[0] || null;
    if (!updatedRow) return null;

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
          body: `${senderName} added you as their trusted Safety Guardian for Safe Walk escorts.`,
        }).catch(() => {});
      }
    }

    return updatedRow;
  }

  static async findUserByEmail(email: string): Promise<any | null> {
    const result = await db.query(
      `SELECT id, name, email, phone, fcm_token FROM users WHERE LOWER(email) = LOWER($1);`,
      [email.trim()],
    );
    return result.rows[0] || null;
  }

  static async findUserByPhone(phone: string): Promise<any | null> {
    const digitsOnly = phone.replace(/[^0-9]/g, "");
    if (!digitsOnly || digitsOnly.length < 7) return null;

    // 1. Prefer exact normalized digits match (preserves country code / E.164)
    const exactResult = await db.query(
      `SELECT id, name, email, phone, fcm_token
       FROM users
       WHERE phone IS NOT NULL
         AND REGEXP_REPLACE(phone, '[^0-9]', '', 'g') = $1
       LIMIT 2;`,
      [digitsOnly],
    );
    if (exactResult.rows.length === 1) return exactResult.rows[0];
    if (exactResult.rows.length > 1) return null;

    // 2. Fallback to last-10 match ONLY when caller supplied a local 10-digit number (no country code)
    if (digitsOnly.length === 10) {
      const fallbackResult = await db.query(
        `SELECT id, name, email, phone, fcm_token
         FROM users
         WHERE phone IS NOT NULL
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
    isTest?: boolean;
  }): Promise<NotificationRow> {
    const result = await db.query(
      `INSERT INTO notifications (
         user_id, sender_id, sender_name, sender_phone,
         type, title, body, latitude, longitude,
         battery_percentage, audio_url, is_test, sos_alert_id, is_read
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, FALSE)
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
      `SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3;`,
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

  static async countAllAlerts(status?: string): Promise<number> {
    const query = status
      ? "SELECT COUNT(*) FROM sos_alerts WHERE status = $1;"
      : "SELECT COUNT(*) FROM sos_alerts;";
    const params = status ? [status] : [];
    const result = await db.query(query, params);
    return parseInt(result.rows[0]?.count || "0", 10);
  }

  static async findAllAlerts(
    limit = 100,
    offset = 0,
    status?: string,
  ): Promise<
    Array<
      SosAlertRow & {
        user_name?: string;
        user_phone?: string;
        user_email?: string;
      }
    >
  > {
    const query = status
      ? `SELECT 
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
           s.created_at
         FROM sos_alerts s
         LEFT JOIN users u ON s.user_id = u.id
         WHERE s.status = $2
         ORDER BY s.created_at DESC
         LIMIT $1 OFFSET $3;`
      : `SELECT 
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
           s.created_at
         FROM sos_alerts s
         LEFT JOIN users u ON s.user_id = u.id
         ORDER BY s.created_at DESC
         LIMIT $1 OFFSET $2;`;
    const params: any[] = status ? [limit, status, offset] : [limit, offset];
    const result = await db.query(query, params);
    return result.rows;
  }

  static async updateAlertStatus(
    alertId: string | number,
    status: string,
  ): Promise<SosAlertRow | null> {
    const result = await db.query(
      `UPDATE sos_alerts
       SET status = $1
       WHERE id = $2
       RETURNING *;`,
      [status, alertId],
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
         AND tc.guardian_user_id IS NOT NULL;`,
      [userId],
    );
    return result.rows;
  }

  static async findGuardianUserIds(
    userId: string | number,
  ): Promise<(string | number)[]> {
    const result = await db.query(
      `SELECT DISTINCT tc.guardian_user_id AS id
       FROM trusted_contacts tc
       WHERE tc.user_id = $1
         AND tc.status = 'accepted'
         AND tc.guardian_user_id IS NOT NULL;`,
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
