import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getMessaging, MulticastMessage } from "firebase-admin/messaging";
import { db } from "../config/database";

const FCM_BATCH_SIZE = 500;
const INVALID_TOKEN_CODES = new Set([
  "messaging/invalid-registration-token",
  "messaging/registration-token-not-registered",
]);

function chunkTokens(tokens: string[], size = FCM_BATCH_SIZE): string[][] {
  const unique = Array.from(new Set(tokens.filter(Boolean)));
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += size) {
    batches.push(unique.slice(i, i + size));
  }
  return batches;
}

async function sendChunkedMulticast(
  tokens: string[],
  messageBuilder: (batch: string[]) => MulticastMessage,
): Promise<{ successCount: number; failureCount: number }> {
  let successCount = 0;
  let failureCount = 0;
  const deadTokens: string[] = [];

  for (const batch of chunkTokens(tokens)) {
    const response = await getMessaging().sendEachForMulticast(
      messageBuilder(batch),
    );
    successCount += response.successCount;
    failureCount += response.failureCount;
    response.responses.forEach((resp, idx) => {
      const code = resp.error?.code;
      if (!resp.success && code && INVALID_TOKEN_CODES.has(code)) {
        deadTokens.push(batch[idx]);
      }
    });
  }

  if (deadTokens.length > 0) {
    console.warn(
      `[WARN] Pruning ${deadTokens.length} invalid/unregistered FCM token(s)`,
    );
    db.query(`UPDATE users SET fcm_token = NULL WHERE fcm_token = ANY($1::text[]);`, [
      deadTokens,
    ]).catch(() => {});
  }

  return { successCount, failureCount };
}

let isFirebaseInitialized = false;

// Initialize Firebase Admin SDK strictly using service account credentials from environment
try {
  const projectId = (process.env.FIREBASE_PROJECT_ID || "").trim();
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || "").trim();
  const rawKey = process.env.FIREBASE_PRIVATE_KEY || "";
  const privateKey = rawKey.replace(/\\n/g, "\n").trim();

  if (projectId && clientEmail && privateKey) {
    if (!getApps().length) {
      initializeApp({
        credential: cert({
          projectId,
          clientEmail,
          privateKey,
        }),
        projectId,
      });
      isFirebaseInitialized = true;
      console.log("[INFO] Firebase Admin SDK initialized successfully");
    } else {
      isFirebaseInitialized = true;
    }
  } else {
    console.log(
      "[WARN] Firebase credentials incomplete in environment; push notifications disabled",
    );
  }
} catch (err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  console.log(`[WARN] Firebase initialization error: ${msg}`);
}

export class FirebaseService {
  /**
   * Broadcast high-priority Emergency SOS push notification to guardian devices
   */
  static async sendSosNotification(
    fcmTokens: string[],
    data: {
      alertId: string | number;
      userName: string;
      latitude?: number;
      longitude?: number;
      batteryPercentage?: number;
      isTest?: boolean;
    },
  ): Promise<{ successCount: number; failureCount: number }> {
    if (!isFirebaseInitialized) {
      console.warn(
        `[WARN] Firebase not initialized; cannot dispatch SOS push notification for ${data.userName}`,
      );
      return { successCount: 0, failureCount: fcmTokens.length };
    }
    if (fcmTokens.length === 0) {
      return { successCount: 0, failureCount: 0 };
    }

    const isTest = Boolean(data.isTest);
    const hasCoords = data.latitude != null && data.longitude != null;
    const bodyText = hasCoords
      ? `${isTest ? "[DRILL] " : ""}Emergency triggered at live coordinates (${data.latitude!.toFixed(4)}, ${data.longitude!.toFixed(4)}). Open SAFORA immediately.`
      : `${isTest ? "[DRILL] " : ""}Safety alert from ${data.userName}. Open SAFORA for details.`;

    try {
      return await sendChunkedMulticast(fcmTokens, (batch) => ({
        tokens: batch,
        notification: {
          title: isTest
            ? `[DRILL] SOS Test: ${data.userName}`
            : `EMERGENCY SOS: ${data.userName}`,
          body: bodyText,
        },
        data: {
          type: "SOS_ALERT",
          alertId: String(data.alertId),
          isTest: String(isTest),
          ...(hasCoords
            ? {
                latitude: String(data.latitude),
                longitude: String(data.longitude),
              }
            : {}),
          battery:
            data.batteryPercentage != null
              ? String(data.batteryPercentage)
              : "unknown",
          timestamp: new Date().toISOString(),
        },
        android: {
          priority: "high",
          notification: {
            channelId: isTest ? "safety_alerts_v2" : "emergency_sos",
            sound: "default",
            color: isTest ? "#38BDF8" : "#EF4444",
            priority: isTest ? "high" : "max",
            defaultVibrateTimings: true,
          },
        },
      }));
    } catch (err) {
      console.error("[ERROR] Failed to send Firebase SOS multicast:", err);
      return { successCount: 0, failureCount: fcmTokens.length };
    }
  }

  /**
   * Safe Walk Deviation Alert: sent when a user stays off-corridor without responding
   */
  static async sendSafeWalkDeviationAlert(
    fcmTokens: string[],
    data: {
      journeyId: string | number;
      userName: string;
      deviationMeters: number;
      latitude: number;
      longitude: number;
    },
  ): Promise<void> {
    if (!isFirebaseInitialized) {
      console.warn(
        `[WARN] Firebase not initialized; cannot dispatch Safe Walk deviation push alert for ${data.userName}`,
      );
      return;
    }
    if (fcmTokens.length === 0) return;

    try {
      await sendChunkedMulticast(fcmTokens, (batch) => ({
        tokens: batch,
        notification: {
          title: `Safe Walk Deviation Warning`,
          body: `${data.userName} has deviated ${Math.round(data.deviationMeters)}m from their planned route and timed out.`,
        },
        data: {
          type: "SAFE_WALK_DEVIATION",
          journeyId: String(data.journeyId),
          ...(data.userName ? { walkerName: data.userName } : {}),
          latitude: String(data.latitude),
          longitude: String(data.longitude),
        },
        android: {
          priority: "high",
          notification: {
            channelId: "safety_alerts_v2",
            sound: "default",
            color: "#F59E0B",
            priority: "high",
            defaultVibrateTimings: true,
          },
        },
      }));
    } catch (err) {
      console.error(
        "[ERROR] Failed to dispatch Firebase Safe Walk alert:",
        err,
      );
    }
  }

  /**
   * Safe Walk Started Alert: sent to guardians when a user begins a Safe Walk escort session
   */
  static async sendSafeWalkStartedAlert(
    fcmTokens: string[],
    data: {
      journeyId: string | number;
      userName: string;
      destinationName?: string;
    },
  ): Promise<void> {
    if (!isFirebaseInitialized || fcmTokens.length === 0) return;

    try {
      await sendChunkedMulticast(fcmTokens, (batch) => ({
        tokens: batch,
        notification: {
          title: `Safe Walk Started`,
          body: `${data.userName} has started a Safe Walk${data.destinationName ? ` to ${data.destinationName}` : ""}. Open SAFORA to track live.`,
        },
        data: {
          type: "SAFE_WALK_STARTED",
          journeyId: String(data.journeyId),
          ...(data.userName ? { walkerName: data.userName } : {}),
          timestamp: new Date().toISOString(),
        },
        android: {
          priority: "high",
          notification: {
            channelId: "safety_alerts_v2",
            sound: "default",
            color: "#10B981",
            priority: "high",
            defaultVibrateTimings: true,
          },
        },
      }));
    } catch (err) {
      console.error(
        "[ERROR] Failed to dispatch Firebase Safe Walk started alert:",
        err,
      );
    }
  }

  /**
   * Safe Walk Arrival Alert: sent to guardians when user safely arrives at their destination
   */
  static async sendSafeWalkArrivalAlert(
    fcmTokens: string[],
    data: {
      journeyId: string | number;
      userName: string;
      destinationName?: string;
    },
  ): Promise<void> {
    if (!isFirebaseInitialized || fcmTokens.length === 0) return;

    try {
      await sendChunkedMulticast(fcmTokens, (batch) => ({
        tokens: batch,
        notification: {
          title: `Safe Arrival Confirmed`,
          body: `${data.userName} has arrived safely${data.destinationName ? ` at ${data.destinationName}` : ""}! Safe Walk session completed.`,
        },
        data: {
          type: "SAFE_WALK_ARRIVED",
          journeyId: String(data.journeyId),
          ...(data.userName ? { walkerName: data.userName } : {}),
          timestamp: new Date().toISOString(),
        },
        android: {
          priority: "high",
          notification: {
            channelId: "safety_alerts_v2",
            sound: "default",
            color: "#10B981",
            priority: "high",
            defaultVibrateTimings: true,
          },
        },
      }));
    } catch (err) {
      console.error(
        "[ERROR] Failed to dispatch Firebase Safe Walk arrival alert:",
        err,
      );
    }
  }

  /**
   * Safe Walk Cancelled Alert: sent to guardians when user stops/cancels their Safe Walk session
   */
  static async sendSafeWalkCancelledAlert(
    fcmTokens: string[],
    data: {
      journeyId: string | number;
      userName: string;
    },
  ): Promise<void> {
    if (!isFirebaseInitialized || fcmTokens.length === 0) return;

    try {
      await sendChunkedMulticast(fcmTokens, (batch) => ({
        tokens: batch,
        notification: {
          title: `Safe Walk Ended`,
          body: `${data.userName} has ended their Safe Walk session.`,
        },
        data: {
          type: "SAFE_WALK_CANCELLED",
          journeyId: String(data.journeyId),
          ...(data.userName ? { walkerName: data.userName } : {}),
          timestamp: new Date().toISOString(),
        },
        android: {
          priority: "high",
          notification: {
            channelId: "safety_alerts_v2",
            sound: "default",
            priority: "high",
            defaultVibrateTimings: true,
          },
        },
      }));
    } catch (err) {
      console.error(
        "[ERROR] Failed to dispatch Firebase Safe Walk cancelled alert:",
        err,
      );
    }
  }

  /**
   * Generic high-priority safety notification (ack, all-clear, soft notice, check-in, low battery)
   */
  static async sendSafetyAlert(
    fcmTokens: string[],
    payload: {
      title: string;
      body: string;
      data?: Record<string, string>;
      channelId?: string;
      priority?: "high" | "normal";
      color?: string;
    },
  ): Promise<{ successCount: number; failureCount: number }> {
    if (!isFirebaseInitialized || fcmTokens.length === 0) {
      return { successCount: 0, failureCount: fcmTokens.length };
    }
    try {
      return await sendChunkedMulticast(fcmTokens, (batch) => ({
        tokens: batch,
        notification: {
          title: payload.title,
          body: payload.body,
        },
        data: {
          ...(payload.data || {}),
          timestamp: new Date().toISOString(),
        },
        android: {
          priority: payload.priority || "high",
          notification: {
            channelId: payload.channelId || "safety_alerts_v2",
            sound: "default",
            color: payload.color || "#F59E0B",
            priority: "high",
            defaultVibrateTimings: true,
          },
        },
      }));
    } catch (err) {
      console.error("[ERROR] Failed to send Firebase safety alert:", err);
      return { successCount: 0, failureCount: fcmTokens.length };
    }
  }

  /**
   * MAP-8: Send proximity hazard push notification to an FCM topic (e.g., hazard_ttq7g).
   * Safe no-op when Firebase Admin SDK is uninitialized.
   */
  static async sendTopicAlert(
    topic: string,
    payload: {
      title: string;
      body: string;
      data?: Record<string, string>;
      channelId?: string;
      priority?: "high" | "normal";
      color?: string;
    },
  ): Promise<{ messageId?: string; skipped?: boolean }> {
    const cleanTopic = String(topic || "").trim();
    if (!isFirebaseInitialized || !/^[a-zA-Z0-9\-_.~%]{1,900}$/.test(cleanTopic)) {
      return { skipped: true };
    }
    try {
      const messageId = await getMessaging().send({
        topic: cleanTopic,
        notification: {
          title: payload.title,
          body: payload.body,
        },
        data: {
          ...(payload.data || {}),
          topic: cleanTopic,
          timestamp: new Date().toISOString(),
        },
        android: {
          priority: payload.priority || "high",
          notification: {
            channelId: payload.channelId || "safety_alerts_v2",
            sound: "default",
            color: payload.color || "#EF4444",
            priority: "high",
            defaultVibrateTimings: true,
          },
        },
      });
      return { messageId };
    } catch (err) {
      console.warn(
        `[WARN] Failed to send Firebase topic alert (${cleanTopic}):`,
        err instanceof Error ? err.message : String(err),
      );
      return { skipped: true };
    }
  }
}
