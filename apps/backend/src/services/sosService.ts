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
import { SosAlertModel } from "../models/SosAlert";
import { TrustedContactModel } from "../models/TrustedContact";
import { NotificationModel } from "../models/Notification";
import {
  broadcastSosAlert,
  broadcastSosAudio,
  broadcastSosStatus,
} from "../sockets/journeySocket";
import { AudioStitcherService } from "./audioStitcherService";

export class SosService {
  static async triggerSOS(data: {
    userId: string | number;
    latitude: number;
    longitude: number;
    accuracy?: number;
    batteryPercentage?: number;
    journeyId?: string | number | null;
    audioUrl?: string | null;
    isTest?: boolean;
    source?: string | null;
  }): Promise<{ alert: SosAlert; contactsNotified: number }> {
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
    });

    // Fetch user details for notification message
    const userRow = await UserRepository.findById(data.userId);
    const userName = userRow?.name || "SAFORA Citizen";
    const userPhone = userRow?.phone || undefined;

    // If this is an administrative or testing drill, isolate completely:
    // Do NOT notify personal emergency contacts, do NOT send real FCM push.
    if (isTest) {
      broadcastSosAlert({
        alertId: row.id,
        userId: data.userId,
        userName: `[DRILL TEST] ${userName}`,
        latitude: data.latitude,
        longitude: data.longitude,
        batteryPercentage: data.batteryPercentage,
        audioUrl: finalAudioUrl,
        isTest: true,
        source: "test",
      });

      return {
        alert: SosAlertModel.fromRow(row),
        contactsNotified: 0,
      };
    }

    const acceptedGuardians = await SosRepository.findAcceptedGuardiansForSos(
      data.userId,
    );
    const guardianUserIds: (string | number)[] = [];
    const guardianIdSet = new Set<string>();
    const fcmTokenSet = new Set<string>();

    // Deliver in-app notification strictly to accepted, linked Safora guardians
    for (const guardianUser of acceptedGuardians) {
      const gidKey = String(guardianUser.id);
      if (!guardianIdSet.has(gidKey)) {
        guardianIdSet.add(gidKey);
        guardianUserIds.push(guardianUser.id);
        try {
          await SosRepository.createNotification({
            userId: guardianUser.id,
            senderId: data.userId,
            senderName: userName,
            senderPhone: userPhone,
            type: "sos_alert",
            title: `EMERGENCY SOS from ${userName}`,
            body: `Immediate distress signal at ${data.latitude.toFixed(4)}°N, ${data.longitude.toFixed(4)}°E.${data.batteryPercentage != null ? ` Battery: ${data.batteryPercentage}%.` : ""}`,
            latitude: data.latitude,
            longitude: data.longitude,
            batteryPercentage: data.batteryPercentage,
            audioUrl: finalAudioUrl,
            sosAlertId: row.id,
            isTest: false,
          });
        } catch (e) {
          console.log("[WARN] Error notifying accepted guardian:", e);
        }
      }

      if (guardianUser.fcm_token) {
        fcmTokenSet.add(guardianUser.fcm_token);
      }
    }

    const fcmTokens = Array.from(fcmTokenSet);

    // Send high-priority Push Notification via Firebase
    if (fcmTokens.length > 0) {
      FirebaseService.sendSosNotification(fcmTokens, {
        alertId: row.id,
        userName,
        latitude: data.latitude,
        longitude: data.longitude,
        batteryPercentage: data.batteryPercentage,
      }).catch((err) => console.log("[WARN] FCM broadcast error:", err));
    }

    // Broadcast emergency SOS strictly to authorized staff and confirmed guardians
    broadcastSosAlert({
      alertId: row.id,
      userId: data.userId,
      userName,
      latitude: data.latitude,
      longitude: data.longitude,
      batteryPercentage: data.batteryPercentage,
      audioUrl: finalAudioUrl,
      isTest: false,
      source: row.source || source,
      guardianUserIds,
    });

    return {
      alert: SosAlertModel.fromRow(row),
      contactsNotified: guardianUserIds.length,
    };
  }

  static async getContacts(userId: string | number): Promise<TrustedContact[]> {
    const rows = await SosRepository.findContactsByUserId(userId);
    const results: TrustedContact[] = [];

    for (const r of rows) {
      let hasAccount = false;
      if (r.email) {
        const u = await SosRepository.findUserByEmail(r.email);
        hasAccount = Boolean(u);
      }
      if (!hasAccount && r.phone) {
        const u = await SosRepository.findUserByPhone(r.phone);
        hasAccount = Boolean(u);
      }
      results.push(TrustedContactModel.fromRow(r, hasAccount));
    }

    return results;
  }

  static async addContact(
    userId: string | number,
    data: {
      name: string;
      phone: string;
      email?: string;
      relationship?: string;
    },
  ): Promise<TrustedContact> {
    const row = await SosRepository.addContact(userId, data);
    let hasAccount = false;
    if (row.email) {
      const u = await SosRepository.findUserByEmail(row.email);
      hasAccount = Boolean(u);
    }
    if (!hasAccount && row.phone) {
      const u = await SosRepository.findUserByPhone(row.phone);
      hasAccount = Boolean(u);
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
    },
  ): Promise<TrustedContact> {
    const row = await SosRepository.updateContact(userId, contactId, data);
    if (!row) {
      throw new AppError("Contact not found or unauthorized", 404);
    }
    let hasAccount = false;
    if (row.email) {
      const u = await SosRepository.findUserByEmail(row.email);
      hasAccount = Boolean(u);
    }
    if (!hasAccount && row.phone) {
      const u = await SosRepository.findUserByPhone(row.phone);
      hasAccount = Boolean(u);
    }
    return TrustedContactModel.fromRow(row, hasAccount);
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

    if (contact.status === "declined") {
      throw new AppError(
        "Cannot send test drill to a guardian who declined your request",
        400,
      );
    }

    const targetEmail = contact.email?.trim().toLowerCase();
    let guardianUser: any = null;
    if (targetEmail) {
      guardianUser = await SosRepository.findUserByEmail(targetEmail);
    }
    if (!guardianUser && contact.phone) {
      guardianUser = await SosRepository.findUserByPhone(contact.phone);
    }

    if (!guardianUser) {
      return {
        success: true,
        deliveredToApp: false,
        message: targetEmail
          ? `Guardian (${targetEmail}) is not registered on Safora yet. Direct cellular SMS will be used.`
          : `Guardian phone (${contact.phone}) is not registered on Safora yet. Direct cellular SMS will be used.`,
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
  ): Promise<any[]> {
    const rows = await SosRepository.findAllAlerts(limit, offset, status);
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
      createdAt: r.created_at,
    }));
  }

  static async getAllAlertsPaginated(
    limit = 100,
    offset = 0,
    status?: string,
  ): Promise<{ alerts: any[]; totalCount: number }> {
    const [rows, totalCount] = await Promise.all([
      SosRepository.findAllAlerts(limit, offset, status),
      SosRepository.countAllAlerts(status),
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
        createdAt: r.created_at,
      })),
      totalCount,
    };
  }

  static async updateStatus(
    alertId: string | number,
    status: string,
  ): Promise<SosAlert> {
    const allowed = ["dispatched", "acknowledged", "resolved"];
    if (!allowed.includes(status)) {
      throw new AppError(
        `Invalid status. Must be one of: ${allowed.join(", ")}`,
        400,
      );
    }
    const row = await SosRepository.updateAlertStatus(alertId, status);
    if (!row) {
      throw new AppError("SOS alert not found", 404);
    }
    const alert = SosAlertModel.fromRow(row);
    broadcastSosStatus({
      alertId: alert.id,
      userId: alert.userId,
      status: alert.status,
      isTest: Boolean(alert.isTest),
    });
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
    const updated = await SosRepository.respondToGuardianRequest(
      contactId,
      guardianUserId,
      action,
    );
    if (!updated) {
      throw new AppError("Guardian request not found", 404);
    }
    return updated;
  }
}
