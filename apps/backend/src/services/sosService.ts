import { AppError } from "../errors/AppError";
import {
  SosAlert,
  TrustedContact,
  SosNotification,
} from "@safora/shared-types";
import { FirebaseService } from "./firebaseService";
import { SosRepository } from "../repositories/sosRepository";
import { UserRepository } from "../repositories/userRepository";
import { JourneyRepository } from "../repositories/journeyRepository";
import { db } from "../config/database";
import { SosAlertModel } from "../models/SosAlert";
import { TrustedContactModel } from "../models/TrustedContact";
import { NotificationModel } from "../models/Notification";
import { GuardianInviteService } from "./guardianInviteService";
import { ChatService } from "./chatService";
import { MailService } from "../mail/mailService";
import {
  broadcastSosAudio,
  broadcastSosStatus,
  broadcastSosAcked,
} from "../sockets/journeySocket";
import { AudioStitcherService } from "./audioStitcherService";
import { EscalationService } from "./escalationService";

export class SosService {
  private static readonly CLIENT_ALERT_DEDUP_TTL_MS = 10 * 60 * 1000;
  private static readonly CLIENT_ALERT_DEDUP_MAX = 2000;
  private static clientAlertCache = new Map<
    string,
    { alert: SosAlert; contactsNotified: number; expiresAt: number }
  >();
  private static clientAlertInFlight = new Map<
    string,
    Promise<{ alert: SosAlert; contactsNotified: number; duplicate?: boolean }>
  >();

  private static pruneClientAlertCache(now = Date.now()): void {
    for (const [k, v] of this.clientAlertCache.entries()) {
      if (v.expiresAt <= now) {
        this.clientAlertCache.delete(k);
      }
    }
    while (this.clientAlertCache.size >= this.CLIENT_ALERT_DEDUP_MAX) {
      const oldest = this.clientAlertCache.keys().next().value;
      if (oldest === undefined) break;
      this.clientAlertCache.delete(oldest);
    }
  }

  static async triggerSOS(data: {
    userId: string | number;
    latitude: number;
    longitude: number;
    hasLocation?: boolean;
    accuracy?: number;
    batteryPercentage?: number;
    journeyId?: string | number | null;
    audioUrl?: string | null;
    isTest?: boolean;
    source?: string | null;
    escalationReason?: string | null;
    allowedContactIds?: number[] | null;
    clientAlertId?: string | null;
  }): Promise<{ alert: SosAlert; contactsNotified: number; duplicate?: boolean }> {
    const dedupId =
      typeof data.clientAlertId === "string" && data.clientAlertId.trim()
        ? `${data.userId}:${data.clientAlertId.trim()}`
        : null;
    if (dedupId) {
      const cached = this.clientAlertCache.get(dedupId);
      if (cached && cached.expiresAt > Date.now()) {
        return {
          alert: cached.alert,
          contactsNotified: cached.contactsNotified,
          duplicate: true,
        };
      }
      if (cached) {
        this.clientAlertCache.delete(dedupId);
      }
      const inFlight = this.clientAlertInFlight.get(dedupId);
      if (inFlight) {
        const result = await inFlight;
        return { ...result, duplicate: true };
      }
    }

    const execute = async (): Promise<{
      alert: SosAlert;
      contactsNotified: number;
      duplicate?: boolean;
    }> => {
      const finalAudioUrl = data.audioUrl || null;
      const isTest = Boolean(data.isTest);
      const source = data.source || (isTest ? "test" : "user");

      // Verify caller owns journeyId when provided
      if (data.journeyId != null) {
        const journey = await JourneyRepository.findById(data.journeyId);
        if (!journey) {
          throw new AppError("Journey not found", 404);
        }
        if (String(journey.user_id) !== String(data.userId)) {
          throw new AppError(
            "Forbidden: You do not own the referenced journey",
            403,
          );
        }
      }

      const row = await SosRepository.createAlert({
        userId: data.userId,
        journeyId: data.journeyId,
        latitude: data.latitude,
        longitude: data.longitude,
        accuracy: data.accuracy,
        batteryPercentage: data.batteryPercentage,
        audioUrl: finalAudioUrl,
        isTest,
        source,
        escalationReason: data.escalationReason ?? null,
      });

      // Fetch user details for notification message
      const userRow = await UserRepository.findById(data.userId);
      const userName = userRow?.name || "SAFORA Citizen";
      const userPhone = userRow?.phone || undefined;

      // TRK-11: Dispatch via priority escalation ladder (drills use the same ladder labeled [DRILL], never paging staff)
      const { contactsNotified } = await EscalationService.dispatchInitialTier({
        sosId: Number(row.id),
        userId: data.userId,
        userName,
        userPhone,
        latitude: data.latitude,
        longitude: data.longitude,
        hasLocation: data.hasLocation,
        batteryPercentage: data.batteryPercentage,
        audioUrl: finalAudioUrl,
        isTest,
        source: row.source || source,
        escalationReason: data.escalationReason ?? null,
        allowedContactIds: data.allowedContactIds ?? null,
      });

      const alert = SosAlertModel.fromRow(row);
      if (dedupId) {
        this.pruneClientAlertCache();
        this.clientAlertCache.set(dedupId, {
          alert,
          contactsNotified,
          expiresAt: Date.now() + this.CLIENT_ALERT_DEDUP_TTL_MS,
        });
      }

      return {
        alert,
        contactsNotified,
      };
    };

    const promise = execute();
    if (dedupId) {
      this.clientAlertInFlight.set(dedupId, promise);
    }
    try {
      return await promise;
    } finally {
      if (dedupId) {
        this.clientAlertInFlight.delete(dedupId);
      }
    }
  }

  static async getContacts(userId: string | number): Promise<TrustedContact[]> {
    const rows = await SosRepository.findContactsByUserId(userId);
    return rows.map((r) =>
      TrustedContactModel.fromRow(r, Boolean(r.guardian_user_id)),
    );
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
  ): Promise<TrustedContact> {
    const row = await SosRepository.addContact(userId, data);
    const hasAccount = Boolean(row.guardian_user_id);

    try {
      const sender = await UserRepository.findById(userId);
      const wardName = sender?.name || "A family member";
      await GuardianInviteService.createAndSendInvite({
        contactId: row.id,
        contactName: row.name,
        wardUserId: Number(userId),
        wardName,
        targetEmail: row.email || null,
        channel: hasAccount ? "app" : "email",
      });
    } catch (inviteErr) {
      console.warn(
        "[SOS] Failed to create guardian invite token:",
        inviteErr instanceof Error ? inviteErr.message : String(inviteErr),
      );
    }

    return TrustedContactModel.fromRow(row, hasAccount);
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
  ): Promise<TrustedContact> {
    const existingContacts = await SosRepository.findContactsByUserId(userId);
    const previous = existingContacts.find(
      (c) => String(c.id) === String(contactId),
    );
    const previousEmail = previous?.email?.trim().toLowerCase() || null;

    const row = await SosRepository.updateContact(userId, contactId, data);
    if (!row) {
      throw new AppError("Contact not found or unauthorized", 404);
    }

    const nextEmail = row.email?.trim().toLowerCase() || null;
    if (nextEmail && nextEmail !== previousEmail) {
      try {
        const sender = await UserRepository.findById(userId);
        const wardName = sender?.name || "A family member";
        await GuardianInviteService.createAndSendInvite({
          contactId: row.id,
          contactName: row.name,
          wardUserId: Number(userId),
          wardName,
          targetEmail: nextEmail,
          channel: row.guardian_user_id ? "app" : "email",
        });
      } catch (inviteErr) {
        console.warn(
          "[SOS] Failed to reissue guardian invite on email update:",
          inviteErr instanceof Error ? inviteErr.message : String(inviteErr),
        );
      }
    }

    return TrustedContactModel.fromRow(row, Boolean(row.guardian_user_id));
  }

  static async deleteContact(
    userId: string | number,
    contactId: string | number,
  ): Promise<void> {
    const deleted = await SosRepository.deleteContact(userId, contactId);
    if (!deleted) {
      throw new AppError("Contact not found", 404);
    }
  }

  static async checkGuardianAccount(
    query: string,
  ): Promise<{ exists: boolean }> {
    if (!query) {
      return { exists: false };
    }
    const trimmed = query.trim();
    if (trimmed.includes("@")) {
      const user = await SosRepository.findUserByEmail(trimmed);
      return { exists: Boolean(user) };
    }
    const user = await SosRepository.findUserByPhone(trimmed);
    return { exists: Boolean(user) };
  }

  static async testGuardianAlert(
    senderId: string | number,
    data: {
      contactId: string | number;
      latitude?: number;
      longitude?: number;
    },
  ): Promise<{ success: boolean; deliveredToApp: boolean; message: string }> {
    const sender = await UserRepository.findById(senderId);
    const senderName = sender?.name || "Family Member";

    if (!data?.contactId) {
      throw new AppError(
        "contactId is required to test a guardian connection",
        400,
      );
    }

    const contacts = await SosRepository.findContactsByUserId(senderId);
    const contact = contacts.find(
      (c) => String(c.id) === String(data.contactId),
    );

    if (!contact) {
      throw new AppError(
        "Contact not found in your trusted contacts list",
        404,
      );
    }

    if (contact.status === "declined" || contact.status === "revoked") {
      throw new AppError(
        `Cannot send test drill to a guardian who is ${contact.status}.`,
        400,
      );
    }

    if (contact.status !== "accepted" || !contact.guardian_user_id) {
      return {
        success: true,
        deliveredToApp: false,
        message: contact.guardian_user_id
          ? "Guardian has not accepted your invitation yet. Direct cellular SMS will be used until they accept."
          : "Guardian is not registered with a verified Safora account yet. Direct cellular SMS will be used.",
      };
    }

    const guardianRes = await db.query(
      `SELECT id, name, email, is_active, email_verified_at, fcm_token
       FROM users
       WHERE id = $1
       LIMIT 1;`,
      [contact.guardian_user_id],
    );
    const guardianUser = guardianRes.rows[0];
    if (!guardianUser || guardianUser.is_active === false || !guardianUser.email_verified_at) {
      return {
        success: true,
        deliveredToApp: false,
        message:
          "Guardian account is not verified right now. Direct cellular SMS will be used.",
      };
    }

    // Create a real test notification in guardian's notification center
    await SosRepository.createNotification({
      userId: guardianUser.id,
      senderId,
      senderName,
      senderPhone: sender?.phone,
      type: "test_drill",
      title: `TEST DRILL from ${senderName}`,
      body: `Safety connection test successful! This is a test drill from ${senderName}. Everything is safe.`,
      latitude: data.latitude ?? null,
      longitude: data.longitude ?? null,
      isTest: true,
    });

    if (guardianUser.fcm_token) {
      FirebaseService.sendSosNotification([guardianUser.fcm_token], {
        alertId: `test-${Date.now()}`,
        userName: `[TEST] ${senderName}`,
        latitude: data.latitude,
        longitude: data.longitude,
        batteryPercentage: undefined,
        isTest: true,
      }).catch((e) => console.log("[WARN] Test FCM error:", e));
    }

    return {
      success: true,
      deliveredToApp: true,
      message: `Test alert successfully delivered to ${guardianUser.name}'s Safora app!`,
    };
  }

  static async getNotifications(
    userId: string | number,
    limit = 50,
    offset = 0,
  ): Promise<SosNotification[]> {
    const rows = await SosRepository.findNotificationsByUserId(
      userId,
      limit,
      offset,
    );
    return rows.map((r) => NotificationModel.fromRow(r));
  }

  static async getNotificationsPaginated(
    userId: string | number,
    limit = 50,
    offset = 0,
  ): Promise<{ notifications: SosNotification[]; totalCount: number }> {
    const [rows, totalCount] = await Promise.all([
      SosRepository.findNotificationsByUserId(userId, limit, offset),
      SosRepository.countNotificationsByUserId(userId),
    ]);
    return {
      notifications: rows.map((r) => NotificationModel.fromRow(r)),
      totalCount,
    };
  }

  static async markNotificationRead(
    userId: string | number,
    notificationId: string | number,
  ): Promise<boolean> {
    return SosRepository.markNotificationAsRead(userId, notificationId);
  }

  static async markAllNotificationsRead(
    userId: string | number,
  ): Promise<number> {
    return SosRepository.markAllNotificationsAsRead(userId);
  }

  static async deleteNotification(
    userId: string | number,
    notificationId: string | number,
  ): Promise<boolean> {
    return SosRepository.deleteNotification(userId, notificationId);
  }

  static async deleteNotificationsBatch(
    userId: string | number,
    notificationIds: number[],
  ): Promise<number> {
    return SosRepository.deleteNotificationsBatch(userId, notificationIds);
  }

  static async clearAllNotifications(
    userId: string | number,
  ): Promise<number> {
    return SosRepository.clearAllNotifications(userId);
  }

  static async attachAudio(
    alertId: string | number,
    userId: string | number,
    audioUrl: string,
  ): Promise<SosAlert> {
    // Verify ownership & persist master audio BEFORE disarming stitcher watchdog
    const row = await SosRepository.updateAudioUrl(alertId, userId, audioUrl);
    if (!row) {
      throw new AppError("SOS alert not found or unauthorized", 404);
    }

    // Disarm server-side chunk stitching watchdog only after ownership & DB update succeed
    AudioStitcherService.handleMasterUploaded(alertId);

    const alert = SosAlertModel.fromRow(row);

    // Broadcast audio attachment to staff and user channel without re-alerting (skip guardians for test drills)
    if (alert.audioUrl) {
      broadcastSosAudio({
        alertId: alert.id,
        userId: alert.userId,
        audioUrl: alert.audioUrl,
        isTest: Boolean(alert.isTest),
      });
    }

    return alert;
  }

  static async getAllAlerts(
    limit = 100,
    offset = 0,
    status?: string,
    includeTests = false,
  ): Promise<any[]> {
    const rows = await SosRepository.findAllAlerts(
      limit,
      offset,
      status,
      includeTests,
    );
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      userName: r.user_name || "Anonymous Citizen",
      userPhone: r.user_phone || undefined,
      userEmail: r.user_email || undefined,
      journeyId: r.journey_id,
      latitude: Number(r.latitude),
      longitude: Number(r.longitude),
      accuracy: r.accuracy != null ? Number(r.accuracy) : undefined,
      batteryPercentage:
        r.battery_percentage != null ? Number(r.battery_percentage) : undefined,
      status: r.status,
      audioUrl: r.audio_url || undefined,
      isTest: Boolean(r.is_test),
      source: r.source || "user",
      escalationReason: r.escalation_reason || null,
      assignedResponderName: r.assigned_responder_name || null,
      assignedResponderPhone: r.assigned_responder_phone || null,
      isFalseAlarm: Boolean(r.is_false_alarm),
      createdAt: r.created_at,
      resolvedAt: r.resolved_at || null,
    }));
  }

  static async getAllAlertsPaginated(
    limit = 100,
    offset = 0,
    status?: string,
    includeTests = false,
  ): Promise<{ alerts: any[]; totalCount: number }> {
    const [rows, totalCount] = await Promise.all([
      SosRepository.findAllAlerts(limit, offset, status, includeTests),
      SosRepository.countAllAlerts(status, includeTests),
    ]);
    return {
      alerts: rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        userName: r.user_name || "Anonymous Citizen",
        userPhone: r.user_phone || undefined,
        userEmail: r.user_email || undefined,
        journeyId: r.journey_id,
        latitude: Number(r.latitude),
        longitude: Number(r.longitude),
        accuracy: r.accuracy != null ? Number(r.accuracy) : undefined,
        batteryPercentage:
          r.battery_percentage != null
            ? Number(r.battery_percentage)
            : undefined,
        status: r.status,
        audioUrl: r.audio_url || undefined,
        isTest: Boolean(r.is_test),
        source: r.source || "user",
        escalationReason: r.escalation_reason || null,
        assignedResponderName: r.assigned_responder_name || null,
        assignedResponderPhone: r.assigned_responder_phone || null,
        isFalseAlarm: Boolean(r.is_false_alarm),
        createdAt: r.created_at,
        resolvedAt: r.resolved_at || null,
      })),
      totalCount,
    };
  }

  static async updateStatus(
    alertId: string | number,
    status: string,
    actorUserId?: number,
  ): Promise<SosAlert> {
    const allowed = ["dispatched", "acknowledged", "resolved"];
    if (!allowed.includes(status)) {
      throw new AppError(
        `Invalid status. Must be one of: ${allowed.join(", ")}`,
        400,
      );
    }
    const existing = await SosRepository.findById(alertId);
    if (!existing) {
      throw new AppError("SOS alert not found", 404);
    }
    if (existing.status === "resolved" && status !== "resolved") {
      throw new AppError(
        "Cannot revert a resolved SOS alert back to an active state",
        409,
      );
    }
    if (
      existing.is_test === true &&
      actorUserId != null &&
      String(existing.user_id) !== String(actorUserId)
    ) {
      throw new AppError(
        "Forbidden: Staff cannot modify a user's isolated drill alert",
        403,
      );
    }
    const row = await SosRepository.updateAlertStatus(alertId, status);
    if (!row) {
      throw new AppError("SOS alert not found", 404);
    }
    const alert = SosAlertModel.fromRow(row);
    const guardianRes = await db
      .query(
        `SELECT DISTINCT tc.guardian_user_id
         FROM alert_deliveries ad
         JOIN trusted_contacts tc ON tc.id = ad.contact_id
         WHERE ad.sos_id = $1
           AND tc.status = 'accepted'
           AND tc.guardian_user_id IS NOT NULL;`,
        [Number(alert.id)],
      )
      .catch(() => ({ rows: [] as any[] }));
    const guardianUserIds = (guardianRes?.rows || [])
      .map((r: any) => Number(r.guardian_user_id))
      .filter((n: number) => Number.isInteger(n) && n > 0);
    broadcastSosStatus({
      alertId: alert.id,
      userId: alert.userId,
      status: alert.status,
      isTest: Boolean(alert.isTest),
      guardianUserIds,
    });

    if (status === "acknowledged") {
      EscalationService.clearActiveLadder(Number(alert.id));
      // Staff ack MUST stop the escalation ladder too
      await db
        .query(
          `INSERT INTO sos_escalation_state (sos_id, current_tier, tier_notified_at, acked_at, acked_by_user_id, updated_at)
           VALUES ($1, 1, NOW(), NOW(), $2, NOW())
           ON CONFLICT (sos_id) DO UPDATE
           SET acked_at = COALESCE(sos_escalation_state.acked_at, NOW()),
               acked_by_user_id = COALESCE(sos_escalation_state.acked_by_user_id, $2),
               updated_at = NOW();`,
          [alert.id, actorUserId ?? null],
        )
        .catch(() => {});
      if (actorUserId != null) {
        broadcastSosAcked({
          alertId: alert.id,
          userId: alert.userId,
          ackedByUserId: actorUserId,
          ackedByName: "Operations Staff",
          isTest: Boolean(alert.isTest),
          guardianUserIds,
        });
      }
    }

    if (status === "resolved") {
      EscalationService.clearActiveLadder(Number(alert.id));
      await db
        .query(
          `UPDATE sos_alerts SET resolved_at = COALESCE(resolved_at, NOW()) WHERE id = $1;`,
          [Number(alert.id)],
        )
        .catch(() => {});
      await db
        .query(
          `UPDATE threads SET closed_at = COALESCE(closed_at, NOW() + INTERVAL '24 hours') WHERE kind = 'sos' AND ref_id = $1;`,
          [Number(alert.id)],
        )
        .catch(() => {});
      await EscalationService.sendAllClear({
        sosId: Number(alert.id),
        reason: "The SOS alert has been resolved.",
      }).catch((err) =>
        console.warn("[SosService] Failed to send all-clear:", err),
      );
    }

    // ADM-1: Record status transition in sos_events timeline
    await db
      .query(
        `INSERT INTO sos_events (sos_id, actor_id, event_type, note, metadata)
         VALUES ($1, $2, 'status_change', $3, $4::jsonb);`,
        [
          Number(alert.id),
          actorUserId ?? null,
          `Status changed to ${status}`,
          JSON.stringify({ status }),
        ],
      )
      .catch((err: unknown) =>
        console.warn("[SosService] Failed to record status_change event:", err),
      );

    return alert;
  }

  static async getPendingGuardianRequests(
    guardianUserId: string | number,
  ): Promise<any[]> {
    return SosRepository.findPendingRequestsForGuardian(guardianUserId);
  }

  static async getWardsForGuardian(
    guardianUserId: string | number,
  ): Promise<any[]> {
    return SosRepository.findWardsForGuardian(guardianUserId);
  }

  static async respondToGuardianRequest(
    contactId: string | number,
    guardianUserId: string | number,
    action: "accept" | "decline",
  ): Promise<any> {
    if (action === "accept") {
      const guardian = await UserRepository.findById(guardianUserId);
      if (!guardian || guardian.is_active === false) {
        throw new AppError("User account not found or suspended", 401);
      }
      if (!guardian.email_verified_at) {
        throw new AppError(
          "Please verify your email address before accepting a guardian request.",
          403,
        );
      }
    }
    const updated = await SosRepository.respondToGuardianRequest(
      contactId,
      guardianUserId,
      action,
    );
    if (!updated) {
      throw new AppError("Guardian request not found", 404);
    }

    // Non-blocking: auto-link accepted guardian & ward as mutual 1:1 chat contacts,
    // or remove auto-linked contact on decline (preserving any explicit 'blocked' row).
    if (action === "accept") {
      ChatService.ensureMutualContactForGuardian(
        updated.user_id,
        guardianUserId,
      ).catch((err) => {
        console.warn(
          "[SosService] Failed to sync mutual chat contact:",
          err instanceof Error ? err.message : String(err),
        );
      });
    } else {
      ChatService.removeMutualContactForGuardian(
        updated.user_id,
        guardianUserId,
      ).catch((err) => {
        console.warn(
          "[SosService] Failed to clean up mutual chat contact on decline:",
          err instanceof Error ? err.message : String(err),
        );
      });
    }

    // Non-blocking in-app, push & email notice to walker when guardian accepts or declines
    Promise.all([
      UserRepository.findById(updated.user_id),
      UserRepository.findById(guardianUserId),
    ])
      .then(([ward, guardian]) => {
        const guardianName = guardian?.name || updated.name || "Your contact";
        const isAccept = action === "accept";
        const notifTitle = isAccept
          ? "Guardian Request Accepted"
          : "Guardian Request Declined";
        const notifBody = isAccept
          ? `${guardianName} accepted your Safety Guardian invite and will receive your Safe Walk updates and SOS alerts.`
          : `${guardianName} declined your Safety Guardian request.`;

        SosRepository.createNotification({
          userId: updated.user_id,
          senderId: guardianUserId,
          senderName: guardianName,
          type: isAccept ? "guardian_accepted" : "guardian_declined",
          title: notifTitle,
          body: notifBody,
        }).catch(() => {});

        if (ward?.fcm_token) {
          FirebaseService.sendSafetyAlert([ward.fcm_token], {
            title: notifTitle,
            body: notifBody,
            data: {
              type: isAccept ? "GUARDIAN_ACCEPTED" : "GUARDIAN_DECLINED",
              contactId: String(contactId),
            },
            color: isAccept ? "#10B981" : "#EF4444",
          }).catch(() => {});
        }

        if (!ward?.email) return undefined;
        if (isAccept) {
          return MailService.enqueue(
            "guardian-accepted",
            ward.email,
            {
              name: ward.name || "there",
              guardianName,
              acceptedAt: new Date().toISOString(),
            },
            3,
          );
        }
        return MailService.enqueue(
          "guardian-declined",
          ward.email,
          {
            name: ward.name || "there",
            guardianName,
            action: "declined",
          },
          3,
        );
      })
      .catch(() => {});

    return updated;
  }
}
