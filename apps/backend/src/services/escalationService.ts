import crypto from "crypto";
import { db } from "../config/database";
import { AppError } from "../errors/AppError";
import { SosRepository } from "../repositories/sosRepository";
import { UserRepository } from "../repositories/userRepository";
import { FirebaseService } from "./firebaseService";
import { MailService } from "../mail/mailService";
import {
  broadcastSosAlert,
  broadcastSosAcked,
} from "../sockets/journeySocket";

export const TIER_ESCALATION_WAIT_MS = 2 * 60 * 1000; // 2 minutes per tier

export interface TierGuardian {
  id: number;
  contact_id: number;
  priority_tier: 1 | 2 | 3;
  fcm_token: string | null;
  name: string;
  email?: string | null;
}

export class EscalationService {
  private static activeLadders = new Map<number, number>(); // sosId -> tierNotifiedAtMs

  static async initializeActiveLadders(): Promise<number> {
    try {
      const res = await db.query(
        `SELECT es.sos_id, es.tier_notified_at
         FROM sos_escalation_state es
         JOIN sos_alerts sa ON sa.id = es.sos_id
         WHERE es.acked_at IS NULL
           AND es.all_clear_sent_at IS NULL
           AND es.ladder_exhausted_at IS NULL
           AND es.current_tier < 3
           AND sa.status <> 'resolved'
           AND sa.user_id IS NOT NULL;`,
      );
      this.activeLadders.clear();
      for (const row of res.rows) {
        const notifiedMs = row.tier_notified_at
          ? new Date(row.tier_notified_at).getTime()
          : Date.now();
        this.activeLadders.set(Number(row.sos_id), notifiedMs);
      }
      return this.activeLadders.size;
    } catch (err) {
      console.warn("[Escalation] Failed to load active ladders:", err);
      return this.activeLadders.size;
    }
  }

  static hasDueLadder(nowMs = Date.now()): boolean {
    if (this.activeLadders.size === 0) return false;
    for (const notifiedMs of this.activeLadders.values()) {
      if (nowMs - notifiedMs >= TIER_ESCALATION_WAIT_MS) {
        return true;
      }
    }
    return false;
  }

  static clearActiveLadder(sosId: number): void {
    this.activeLadders.delete(Number(sosId));
  }

  static getActiveLadderCount(): number {
    return this.activeLadders.size;
  }

  /**
   * Notify a specific list of guardians (all within the same tier) for an SOS event,
   * recording alert_deliveries rows idempotently per (eventId, contact_id, 'fcm').
   */
  private static async notifyTierGuardians(params: {
    eventId: string;
    sosId: number;
    ownerId: number;
    ownerName: string;
    latitude: number;
    longitude: number;
    hasLocation?: boolean;
    batteryPercentage?: number;
    audioUrl?: string | null;
    isTest: boolean;
    source: string;
    escalationReason?: string | null;
    tier: 1 | 2 | 3;
    guardians: TierGuardian[];
  }): Promise<{ notifiedUserIds: number[]; fcmTokens: string[] }> {
    const notifiedUserIds: number[] = [];
    const userOutcome = new Map<
      number,
      { status: "sent" | "failed"; error: string | null }
    >();
    const fcmTokens: string[] = [];
    const seenTokens = new Set<string>();
    const seenEmails = new Set<string>();
    const drillPrefix = params.isTest ? "[DRILL] " : "";
    const showCoords = params.hasLocation !== false;

    const firstName = (params.ownerName || "Safora user").split(/\s+/)[0];
    const reasonLabel = params.escalationReason
      ? `${params.source}: ${params.escalationReason}`
      : params.source;
    const title = `${drillPrefix}EMERGENCY SOS from ${firstName}`;
    const body = showCoords
      ? `${drillPrefix}Distress alert (${reasonLabel}) at ${params.latitude.toFixed(4)}°N, ${params.longitude.toFixed(4)}°E.` +
        `${params.batteryPercentage != null ? ` Battery: ${params.batteryPercentage}%.` : ""} ` +
        `Map: https://maps.google.com/?q=${params.latitude.toFixed(5)},${params.longitude.toFixed(5)}`
      : `${drillPrefix}Distress alert (${reasonLabel}). Location unavailable — open Safora immediately.`;

    for (const g of params.guardians) {
      let outcome = userOutcome.get(g.id);
      if (!outcome) {
        outcome = { status: "sent", error: null };
        try {
          // Spec §2 rule 3: do NOT copy walker's phone number into notification payload
          await SosRepository.createNotification({
            userId: g.id,
            senderId: params.ownerId,
            senderName: params.isTest
              ? `[DRILL] ${params.ownerName}`
              : params.ownerName,
            senderPhone: null,
            type: params.isTest ? "test_drill" : "sos_alert",
            title,
            body,
            latitude: showCoords ? params.latitude : null,
            longitude: showCoords ? params.longitude : null,
            batteryPercentage: params.batteryPercentage,
            audioUrl: params.audioUrl,
            sosAlertId: params.sosId,
            isTest: params.isTest,
          });
          notifiedUserIds.push(g.id);
        } catch (err: any) {
          outcome = {
            status: "failed",
            error: err?.message || "Failed to create notification",
          };
          console.warn("[Escalation] Error notifying guardian:", outcome.error);
        }
        userOutcome.set(g.id, outcome);
      }

      if (g.fcm_token && !seenTokens.has(g.fcm_token)) {
        seenTokens.add(g.fcm_token);
        fcmTokens.push(g.fcm_token);
      }

      // Wire sos-escalation-notice email on real Tier 2+ escalations (non-blocking backup channel, deduped by email)
      const normalizedEmail = g.email ? String(g.email).trim().toLowerCase() : "";
      if (
        !params.isTest &&
        params.tier >= 2 &&
        normalizedEmail &&
        !seenEmails.has(normalizedEmail)
      ) {
        seenEmails.add(normalizedEmail);
        const locationText = showCoords
          ? `${params.latitude.toFixed(5)}, ${params.longitude.toFixed(5)}`
          : "Location unavailable";
        const mapUrl = showCoords
          ? `https://maps.google.com/?q=${params.latitude.toFixed(5)},${params.longitude.toFixed(5)}`
          : "";
        MailService.enqueue(
          "sos-escalation-notice",
          normalizedEmail,
          {
            name: g.name,
            walkerName: params.ownerName,
            tier: params.tier,
            reason: reasonLabel,
            locationText,
            mapUrl,
            triggeredAt: new Date().toISOString(),
          },
          1,
        ).catch(() => {});
      }

      try {
        await db.query(
          `INSERT INTO alert_deliveries
             (event_id, sos_id, contact_id, tier, channel, status, error, attempts, sent_at)
           VALUES ($1::uuid, $2, $3, $4, 'fcm', $5, $6, 1, NOW())
           ON CONFLICT (event_id, contact_id, channel) WHERE contact_id IS NOT NULL DO NOTHING;`,
          [
            params.eventId,
            params.sosId,
            g.contact_id,
            params.tier,
            outcome.status,
            outcome.error,
          ],
        );
      } catch (err) {
        console.warn("[Escalation] Failed to insert alert_deliveries row:", err);
      }
    }

    if (fcmTokens.length > 0) {
      FirebaseService.sendSosNotification(fcmTokens, {
        alertId: params.sosId,
        userName: `${drillPrefix}${firstName}`,
        latitude: showCoords ? params.latitude : undefined,
        longitude: showCoords ? params.longitude : undefined,
        batteryPercentage: params.batteryPercentage,
        isTest: params.isTest,
      }).catch((err) => console.warn("[Escalation] FCM dispatch error:", err));
    }

    return { notifiedUserIds, fcmTokens };
  }

  /**
   * TRK-11: Dispatch the initial tier for a newly created SOS (or [DRILL]).
   * Picks Tier 1 if available, or the lowest available tier (2 or 3) if no Tier 1 exists.
   * Respects optional allowedContactIds (e.g. check-in miss scoping).
   * Never pages staff for isTest drills.
   */
  static async dispatchInitialTier(params: {
    sosId: number;
    userId: string | number;
    userName: string;
    userPhone?: string;
    latitude: number;
    longitude: number;
    hasLocation?: boolean;
    batteryPercentage?: number;
    audioUrl?: string | null;
    isTest: boolean;
    source: string;
    escalationReason?: string | null;
    allowedContactIds?: number[] | null;
  }): Promise<{ initialTier: 1 | 2 | 3; contactsNotified: number }> {
    let guardians = await SosRepository.findAcceptedGuardiansWithTier(
      params.userId,
    );

    if (
      Array.isArray(params.allowedContactIds) &&
      params.allowedContactIds.length > 0
    ) {
      const allow = new Set(params.allowedContactIds.map(Number));
      guardians = guardians.filter((g) => allow.has(g.contact_id));
    }

    const tierSet = new Set<number>(guardians.map((g) => g.priority_tier));
    const initialTier: 1 | 2 | 3 = tierSet.has(1)
      ? 1
      : tierSet.has(2)
        ? 2
        : tierSet.has(3)
          ? 3
          : 1;

    // Persist escalation state synchronously so the ladder cannot silently drop
    await db.query(
      `INSERT INTO sos_escalation_state (sos_id, current_tier, tier_notified_at, updated_at)
       VALUES ($1, $2, NOW(), NOW())
       ON CONFLICT (sos_id) DO NOTHING;`,
      [params.sosId, initialTier],
    );

    const tierGuardians = guardians.filter(
      (g) => g.priority_tier === initialTier,
    );
    const eventId = crypto.randomUUID();
    const { notifiedUserIds } =
      tierGuardians.length > 0
        ? await this.notifyTierGuardians({
            eventId,
            sosId: params.sosId,
            ownerId: Number(params.userId),
            ownerName: params.userName,
            latitude: params.latitude,
            longitude: params.longitude,
            hasLocation: params.hasLocation,
            batteryPercentage: params.batteryPercentage,
            audioUrl: params.audioUrl,
            isTest: params.isTest,
            source: params.source,
            escalationReason: params.escalationReason,
            tier: initialTier,
            guardians: tierGuardians,
          })
        : { notifiedUserIds: [] };

    // Mark ladder exhausted immediately if no higher-tier guardians exist
    const hasHigherTier = ([2, 3] as const).some(
      (t) => t > initialTier && guardians.some((g) => g.priority_tier === t),
    );
    if (!hasHigherTier && guardians.length > 0) {
      await db
        .query(
          `UPDATE sos_escalation_state
           SET ladder_exhausted_at = NOW(), updated_at = NOW()
           WHERE sos_id = $1 AND ladder_exhausted_at IS NULL;`,
          [params.sosId],
        )
        .catch(() => {});
      this.activeLadders.delete(Number(params.sosId));
    } else if (hasHigherTier) {
      this.activeLadders.set(Number(params.sosId), Date.now());
    } else {
      this.activeLadders.delete(Number(params.sosId));
    }

    // Broadcast to socket rooms (drills NEVER page staff)
    broadcastSosAlert({
      alertId: params.sosId,
      userId: params.userId,
      userName: params.isTest
        ? `[DRILL] ${params.userName}`
        : params.userName,
      latitude: params.latitude,
      longitude: params.longitude,
      batteryPercentage: params.batteryPercentage,
      audioUrl: params.audioUrl,
      isTest: params.isTest,
      source: params.source,
      guardianUserIds: notifiedUserIds,
      skipStaff: params.isTest,
    });

    return { initialTier, contactsNotified: notifiedUserIds.length };
  }

  /**
   * TRK-11: Called every 30s by WatchdogService.scan().
   * Advances any unacknowledged, non-all-clear, non-exhausted SOS whose current tier has waited >= 2 min.
   * Marks rows exhausted when no higher-tier verified guardians exist (prevents LIMIT 50 starvation).
   */
  static async advanceLadders(): Promise<{ advanced: number }> {
    let advanced = 0;
    const queryStartedAt = Date.now();
    const dueRes = await db.query(
      `SELECT es.sos_id,
              es.current_tier,
              es.tier_notified_at,
              sa.user_id,
              sa.latitude,
              sa.longitude,
              sa.battery_percentage,
              sa.audio_url,
              sa.is_test,
              sa.source,
              sa.escalation_reason,
              u.name AS user_name
       FROM sos_escalation_state es
       JOIN sos_alerts sa ON sa.id = es.sos_id
       LEFT JOIN users u ON u.id = sa.user_id
       WHERE es.acked_at IS NULL
         AND es.all_clear_sent_at IS NULL
         AND es.ladder_exhausted_at IS NULL
         AND es.current_tier < 3
         AND sa.status <> 'resolved'
         AND sa.user_id IS NOT NULL
         AND es.tier_notified_at <= NOW() - INTERVAL '2 minutes'
       ORDER BY es.tier_notified_at ASC
       LIMIT 50;`,
    );

    // Prune stale due ladder IDs that are no longer eligible in DB so Neon can idle-sleep
    if (dueRes.rows.length < 50) {
      const returnedIds = new Set(dueRes.rows.map((r: any) => Number(r.sos_id)));
      for (const [sosId, notifiedMs] of this.activeLadders.entries()) {
        if (
          queryStartedAt - notifiedMs >= TIER_ESCALATION_WAIT_MS + 60_000 &&
          !returnedIds.has(sosId) &&
          this.activeLadders.get(sosId) === notifiedMs
        ) {
          this.activeLadders.delete(sosId);
        }
      }
    }

    for (const row of dueRes.rows) {
      try {
        const currentTier = Number(row.current_tier) as 1 | 2 | 3;
        const guardians = await SosRepository.findAcceptedGuardiansWithTier(
          row.user_id,
        );
        const higherTiers = ([2, 3] as const).filter(
          (t) =>
            t > currentTier && guardians.some((g) => g.priority_tier === t),
        );

        // Stay with primary if no higher tier has verified accepted guardians;
        // mark exhausted so single-tier alerts never starve the LIMIT 50 scan queue.
        if (higherTiers.length === 0) {
          await db
            .query(
              `UPDATE sos_escalation_state
               SET ladder_exhausted_at = NOW(), updated_at = NOW()
               WHERE sos_id = $1 AND current_tier = $2 AND ladder_exhausted_at IS NULL;`,
              [row.sos_id, currentTier],
            )
            .catch(() => {});
          this.activeLadders.delete(Number(row.sos_id));
          continue;
        }

        const nextTier = higherTiers[0];
        const remainingHigher = higherTiers.length > 1;
        // Atomic claim prevents double-send across concurrent ticks
        const claimRes = await db.query(
          `UPDATE sos_escalation_state
           SET current_tier = $2,
               tier_notified_at = NOW(),
               ladder_exhausted_at = CASE WHEN $4::boolean THEN NULL ELSE NOW() END,
               updated_at = NOW()
           WHERE sos_id = $1
             AND current_tier = $3
             AND acked_at IS NULL
             AND all_clear_sent_at IS NULL
             AND ladder_exhausted_at IS NULL
           RETURNING *;`,
          [row.sos_id, nextTier, currentTier, remainingHigher],
        );
        if (claimRes.rows.length === 0) {
          this.activeLadders.delete(Number(row.sos_id));
          continue;
        }
        if (remainingHigher && nextTier < 3) {
          this.activeLadders.set(Number(row.sos_id), Date.now());
        } else {
          this.activeLadders.delete(Number(row.sos_id));
        }

        const tierGuardians = guardians.filter(
          (g) => g.priority_tier === nextTier,
        );
        const eventId = crypto.randomUUID();
        const isTest = Boolean(row.is_test);
        const userName = row.user_name || "SAFORA Citizen";

        const { notifiedUserIds } = await this.notifyTierGuardians({
          eventId,
          sosId: Number(row.sos_id),
          ownerId: Number(row.user_id),
          ownerName: userName,
          latitude: Number(row.latitude),
          longitude: Number(row.longitude),
          hasLocation:
            Number(row.latitude) !== 0 || Number(row.longitude) !== 0,
          batteryPercentage:
            row.battery_percentage != null
              ? Number(row.battery_percentage)
              : undefined,
          audioUrl: row.audio_url || null,
          isTest,
          source: row.source || "user",
          escalationReason: row.escalation_reason || null,
          tier: nextTier,
          guardians: tierGuardians,
        });

        broadcastSosAlert({
          alertId: Number(row.sos_id),
          userId: row.user_id,
          userName: isTest ? `[DRILL] ${userName}` : userName,
          latitude: Number(row.latitude),
          longitude: Number(row.longitude),
          batteryPercentage:
            row.battery_percentage != null
              ? Number(row.battery_percentage)
              : undefined,
          audioUrl: row.audio_url || null,
          isTest,
          source: row.source || "user",
          guardianUserIds: notifiedUserIds,
          skipStaff: true,
        });

        advanced++;
        console.log(
          `[Escalation] Advanced SOS #${row.sos_id} from tier ${currentTier} -> tier ${nextTier} (${notifiedUserIds.length} guardian(s))`,
        );
      } catch (err) {
        console.warn(
          `[Escalation] Failed advancing ladder for SOS #${row.sos_id}:`,
          err,
        );
      }
    }

    return { advanced };
  }

  /**
   * First "I'm on it" acknowledgement halts the ladder, marks matching FCM delivery rows 'acked',
   * notifies the walker, and emits sos:acked to walker, co-guardians & (non-drill) staff.
   */
  static async acknowledgeAlert(params: {
    sosId: number;
    guardianUserId: number;
    userRole?: string;
  }): Promise<{
    acked: boolean;
    alreadyAcked: boolean;
    ackedAt: string;
    ackedByUserId: number | null;
    currentTier: number;
  }> {
    const alert = await SosRepository.findById(params.sosId);
    if (!alert) {
      throw new AppError("SOS alert not found", 404);
    }

    const isTest = Boolean(alert.is_test);
    const isStaff =
      params.userRole === "admin" || params.userRole === "moderator";

    // Drills are isolated from staff
    if (isTest && isStaff && String(alert.user_id) !== String(params.guardianUserId)) {
      throw new AppError(
        "Forbidden: Staff cannot acknowledge a user's isolated drill alert",
        403,
      );
    }

    if (alert.status === "resolved") {
      throw new AppError("This alert has already been resolved", 409);
    }

    let isAuthorizedGuardian = false;
    let guardianContactIds: number[] = [];

    if (alert.user_id != null) {
      const linkRes = await db.query(
        `SELECT tc.id
         FROM trusted_contacts tc
         JOIN users u ON u.id = tc.guardian_user_id
         WHERE tc.user_id = $1
           AND tc.guardian_user_id = $2
           AND tc.status = 'accepted'
           AND u.is_active IS NOT FALSE
           AND u.email_verified_at IS NOT NULL;`,
        [alert.user_id, params.guardianUserId],
      );
      guardianContactIds = linkRes.rows.map((r: any) => Number(r.id));
      isAuthorizedGuardian = guardianContactIds.length > 0;
    }

    if ((!isStaff || isTest) && !isAuthorizedGuardian) {
      throw new AppError(
        "Forbidden: Only an accepted guardian or staff can acknowledge this alert",
        403,
      );
    }

    // Ensure state row exists
    await db.query(
      `INSERT INTO sos_escalation_state (sos_id, current_tier, tier_notified_at, updated_at)
       VALUES ($1, 1, NOW(), NOW())
       ON CONFLICT (sos_id) DO NOTHING;`,
      [params.sosId],
    );
    this.activeLadders.delete(Number(params.sosId));

    // Mark matching FCM sent/delivered rows acked (preserve sms and failed rows!)
    if (guardianContactIds.length > 0) {
      await db.query(
        `UPDATE alert_deliveries
         SET status = 'acked', acked_at = COALESCE(acked_at, NOW())
         WHERE sos_id = $1
           AND contact_id = ANY($2::int[])
           AND channel = 'fcm'
           AND status IN ('sent', 'delivered');`,
        [params.sosId, guardianContactIds],
      );
    }

    // Atomic first-ack claim (cannot ack after all-clear)
    const firstAckRes = await db.query(
      `UPDATE sos_escalation_state
       SET acked_at = NOW(),
           acked_by_user_id = $2,
           updated_at = NOW()
       WHERE sos_id = $1
         AND acked_at IS NULL
         AND all_clear_sent_at IS NULL
       RETURNING *;`,
      [params.sosId, params.guardianUserId],
    );

    const alreadyAcked = firstAckRes.rows.length === 0;
    const stateRow = alreadyAcked
      ? (
          await db.query(
            `SELECT * FROM sos_escalation_state WHERE sos_id = $1 LIMIT 1;`,
            [params.sosId],
          )
        ).rows[0]
      : firstAckRes.rows[0];

    if (stateRow?.all_clear_sent_at && alreadyAcked) {
      throw new AppError("This alert has already been cleared", 409);
    }

    if (!alreadyAcked) {
      this.activeLadders.delete(Number(params.sosId));
      const ackUser = await UserRepository.findById(params.guardianUserId);
      const ackName = ackUser?.name || "A guardian";

      if (!isTest && alert.status === "dispatched") {
        // Guarded update avoids reverting a concurrently resolved alert
        await SosRepository.updateAlertStatus(
          params.sosId,
          "acknowledged",
          "dispatched",
        );
      }

      // Also notify co-guardians who received this alert
      const coGuardiansRes = await db
        .query(
          `SELECT DISTINCT tc.guardian_user_id AS id
           FROM alert_deliveries ad
           JOIN trusted_contacts tc ON tc.id = ad.contact_id
           WHERE ad.sos_id = $1
             AND tc.status = 'accepted'
             AND tc.guardian_user_id IS NOT NULL;`,
          [params.sosId],
        )
        .catch(() => ({ rows: [] as any[] }));

      broadcastSosAcked({
        alertId: params.sosId,
        userId: alert.user_id,
        ackedByUserId: params.guardianUserId,
        ackedByName: ackName,
        tier: Number(stateRow?.current_tier || 1),
        isTest,
        guardianUserIds: coGuardiansRes.rows.map((r: any) => r.id),
      });

      if (alert.user_id != null) {
        const drillPrefix = isTest ? "[DRILL] " : "";
        await SosRepository.createNotification({
          userId: alert.user_id,
          senderId: params.guardianUserId,
          senderName: ackName,
          type: "sos_acked",
          title: `${drillPrefix}${ackName} is on it`,
          body: `${drillPrefix}${ackName} acknowledged your SOS alert. Escalation ladder paused.`,
          sosAlertId: params.sosId,
          isTest,
        }).catch(() => {});

        const walkerTokenRes = await db.query(
          `SELECT fcm_token FROM users WHERE id = $1 AND fcm_token IS NOT NULL LIMIT 1;`,
          [alert.user_id],
        );
        const token = walkerTokenRes.rows[0]?.fcm_token;
        if (token) {
          FirebaseService.sendSafetyAlert([token], {
            title: `${drillPrefix}${ackName} is on it`,
            body: `${drillPrefix}${ackName} acknowledged your SOS alert.`,
            data: {
              type: "SOS_ACKED",
              alertId: String(params.sosId),
              isTest: String(isTest),
            },
            color: "#10B981",
          }).catch(() => {});
        }
      }
    }

    return {
      acked: true,
      alreadyAcked,
      ackedAt:
        stateRow?.acked_at instanceof Date
          ? stateRow.acked_at.toISOString()
          : String(stateRow?.acked_at || new Date().toISOString()),
      ackedByUserId:
        stateRow?.acked_by_user_id != null
          ? Number(stateRow.acked_by_user_id)
          : null,
      currentTier: Number(stateRow?.current_tier || 1),
    };
  }

  /**
   * TRK-11: Idempotently send an all-clear message to EVERY currently accepted, verified guardian
   * who actually received an FCM alert for this sosId.
   */
  static async sendAllClear(params: {
    sosId: number;
    reason?: string;
  }): Promise<{ sent: boolean; notifiedCount: number }> {
    const alert = await SosRepository.findById(params.sosId);
    if (!alert) {
      return { sent: false, notifiedCount: 0 };
    }

    await db.query(
      `INSERT INTO sos_escalation_state (sos_id, current_tier, tier_notified_at, updated_at)
       VALUES ($1, 1, NOW(), NOW())
       ON CONFLICT (sos_id) DO NOTHING;`,
      [params.sosId],
    );
    const claimRes = await db.query(
      `UPDATE sos_escalation_state
       SET all_clear_sent_at = NOW(), updated_at = NOW()
       WHERE sos_id = $1 AND all_clear_sent_at IS NULL
       RETURNING *;`,
      [params.sosId],
    );
    if (claimRes.rows.length === 0) {
      return { sent: false, notifiedCount: 0 };
    }

    // ACC-5: enforce tc.status = 'accepted' and only notify actual delivered/sent/acked FCM recipients
    const notifiedRes = await db.query(
      `SELECT DISTINCT u.id, u.fcm_token
       FROM alert_deliveries ad
       JOIN trusted_contacts tc ON tc.id = ad.contact_id
       JOIN users u ON u.id = tc.guardian_user_id
       WHERE ad.sos_id = $1
         AND ad.channel = 'fcm'
         AND ad.status IN ('sent', 'delivered', 'acked')
         AND tc.status = 'accepted'
         AND tc.guardian_user_id IS NOT NULL
         AND u.is_active IS NOT FALSE
         AND u.email_verified_at IS NOT NULL;`,
      [params.sosId],
    );

    const isTest = Boolean(alert.is_test);
    const drillPrefix = isTest ? "[DRILL] " : "";
    const ownerName = (alert.user_name || "Your contact").split(/\s+/)[0];
    const reasonText =
      params.reason || "The alert has been resolved and safety confirmed.";
    const fcmTokens: string[] = [];

    for (const g of notifiedRes.rows) {
      await SosRepository.createNotification({
        userId: g.id,
        senderId: alert.user_id,
        senderName: isTest
          ? `[DRILL] ${alert.user_name || "Safora user"}`
          : alert.user_name || "Safora user",
        type: "sos_all_clear",
        title: `${drillPrefix}All clear from ${ownerName}`,
        body: `${drillPrefix}${reasonText}`,
        sosAlertId: params.sosId,
        isTest,
      }).catch(() => {});

      if (g.fcm_token) {
        fcmTokens.push(g.fcm_token);
      }
    }

    if (fcmTokens.length > 0) {
      FirebaseService.sendSafetyAlert(fcmTokens, {
        title: `${drillPrefix}All clear from ${ownerName}`,
        body: `${drillPrefix}${reasonText}`,
        data: {
          type: "SOS_ALL_CLEAR",
          alertId: String(params.sosId),
          isTest: String(isTest),
        },
        color: "#10B981",
      }).catch(() => {});
    }

    return { sent: true, notifiedCount: notifiedRes.rows.length };
  }

  /**
   * Record on-device SMS delivery results reported back by the walker's phone.
   */
  static async recordSmsStatus(params: {
    sosId: number;
    userId: number;
    results: Array<{
      contactId?: number | null;
      tier?: 1 | 2 | 3;
      status: "queued" | "sent" | "failed" | "delivered";
      error?: string | null;
    }>;
  }): Promise<{ recorded: number }> {
    const alert = await SosRepository.findById(params.sosId);
    if (!alert) {
      throw new AppError("SOS alert not found", 404);
    }
    if (String(alert.user_id) !== String(params.userId)) {
      throw new AppError("Forbidden: You do not own this SOS alert", 403);
    }

    const contacts = await SosRepository.findContactsByUserId(params.userId);
    const contactMap = new Map<number, 1 | 2 | 3>();
    for (const c of contacts) {
      const t = Number(c.priority_tier);
      contactMap.set(Number(c.id), t === 2 ? 2 : t === 3 ? 3 : 1);
    }

    // Record valid rows and skip stale/revoked contactIds instead of dropping the entire batch
    const eventId = crypto.randomUUID();
    let recorded = 0;

    for (const item of params.results.slice(0, 20)) {
      const requestedContactId =
        item.contactId != null ? Number(item.contactId) : null;
      if (requestedContactId != null && !contactMap.has(requestedContactId)) {
        console.warn(
          `[Escalation] Skipping stale/unauthorized sms-status contactId=${requestedContactId} for sos=${params.sosId}`,
        );
        continue;
      }
      const validContactId = requestedContactId;
      const tier: 1 | 2 | 3 =
        validContactId != null
          ? contactMap.get(validContactId)!
          : item.tier === 2
            ? 2
            : item.tier === 3
              ? 3
              : 1;

      await db.query(
        `INSERT INTO alert_deliveries
           (event_id, sos_id, contact_id, tier, channel, status, error, attempts, sent_at)
         VALUES ($1::uuid, $2, $3, $4, 'sms', $5, $6, 1, NOW())
         ON CONFLICT (event_id, contact_id, channel) WHERE contact_id IS NOT NULL DO NOTHING;`,
        [
          eventId,
          params.sosId,
          validContactId,
          tier,
          item.status,
          item.error ? String(item.error).slice(0, 300) : null,
        ],
      );
      recorded++;
    }

    return { recorded };
  }

  /**
   * Retrieve escalation state + per-tier/per-channel delivery rows.
   * Owner & staff (for non-drill alerts) see the full ledger;
   * guardians only see their OWN delivery rows without other guardians' PII.
   */
  static async getDeliveryStatus(
    sosId: number,
    requesterId: number,
    requesterRole?: string,
  ): Promise<{
    escalationState: any | null;
    deliveries: any[];
  }> {
    const alert = await SosRepository.findById(sosId);
    if (!alert) {
      throw new AppError("SOS alert not found", 404);
    }

    const isTest = Boolean(alert.is_test);
    const isStaff =
      !isTest &&
      (requesterRole === "admin" || requesterRole === "moderator");
    const isOwner =
      alert.user_id != null && String(alert.user_id) === String(requesterId);

    if (!isStaff && !isOwner) {
      // Guardian: only return their own delivery rows (never other guardians' PII)
      const ownDeliveries = await db.query(
        `SELECT ad.*, tc.name AS contact_name, tc.relationship
         FROM alert_deliveries ad
         JOIN trusted_contacts tc ON tc.id = ad.contact_id
         WHERE ad.sos_id = $1
           AND tc.guardian_user_id = $2
           AND tc.status = 'accepted'
         ORDER BY ad.created_at ASC;`,
        [sosId, requesterId],
      );
      if (ownDeliveries.rows.length === 0) {
        throw new AppError("Forbidden", 403);
      }

      const stateRes = await db.query(
        `SELECT sos_id, current_tier, tier_notified_at, acked_at, all_clear_sent_at
         FROM sos_escalation_state
         WHERE sos_id = $1
         LIMIT 1;`,
        [sosId],
      );
      const s = stateRes.rows[0];
      return {
        escalationState: s
          ? {
              sosId: Number(s.sos_id),
              currentTier: Number(s.current_tier) as 1 | 2 | 3,
              tierNotifiedAt:
                s.tier_notified_at instanceof Date
                  ? s.tier_notified_at.toISOString()
                  : String(s.tier_notified_at),
              ackedAt: s.acked_at
                ? s.acked_at instanceof Date
                  ? s.acked_at.toISOString()
                  : String(s.acked_at)
                : null,
              ackedByUserId: null,
              ackedByName: null,
              allClearSentAt: s.all_clear_sent_at
                ? s.all_clear_sent_at instanceof Date
                  ? s.all_clear_sent_at.toISOString()
                  : String(s.all_clear_sent_at)
                : null,
            }
          : null,
        deliveries: ownDeliveries.rows.map((d: any) => ({
          id: d.id,
          eventId: d.event_id,
          sosId: Number(d.sos_id),
          contactId: d.contact_id != null ? Number(d.contact_id) : null,
          contactName: d.contact_name || null,
          relationship: d.relationship || null,
          tier: Number(d.tier) as 1 | 2 | 3,
          channel: d.channel,
          status: d.status,
          error: null,
          attempts: Number(d.attempts || 0),
          sentAt: d.sent_at
            ? d.sent_at instanceof Date
              ? d.sent_at.toISOString()
              : String(d.sent_at)
            : null,
          ackedAt: d.acked_at
            ? d.acked_at instanceof Date
              ? d.acked_at.toISOString()
              : String(d.acked_at)
            : null,
          createdAt:
            d.created_at instanceof Date
              ? d.created_at.toISOString()
              : String(d.created_at),
        })),
      };
    }

    const [stateRes, deliveriesRes] = await Promise.all([
      db.query(
        `SELECT es.*, u.name AS acked_by_name
         FROM sos_escalation_state es
         LEFT JOIN users u ON u.id = es.acked_by_user_id
         WHERE es.sos_id = $1
         LIMIT 1;`,
        [sosId],
      ),
      db.query(
        `SELECT ad.*, tc.name AS contact_name, tc.relationship
         FROM alert_deliveries ad
         LEFT JOIN trusted_contacts tc ON tc.id = ad.contact_id
         WHERE ad.sos_id = $1
         ORDER BY ad.tier ASC, ad.created_at ASC;`,
        [sosId],
      ),
    ]);

    const s = stateRes.rows[0];
    return {
      escalationState: s
        ? {
            sosId: Number(s.sos_id),
            currentTier: Number(s.current_tier) as 1 | 2 | 3,
            tierNotifiedAt:
              s.tier_notified_at instanceof Date
                ? s.tier_notified_at.toISOString()
                : String(s.tier_notified_at),
            ackedAt: s.acked_at
              ? s.acked_at instanceof Date
                ? s.acked_at.toISOString()
                : String(s.acked_at)
              : null,
            ackedByUserId:
              s.acked_by_user_id != null ? Number(s.acked_by_user_id) : null,
            ackedByName: s.acked_by_name || null,
            allClearSentAt: s.all_clear_sent_at
              ? s.all_clear_sent_at instanceof Date
                ? s.all_clear_sent_at.toISOString()
                : String(s.all_clear_sent_at)
              : null,
          }
        : null,
      deliveries: deliveriesRes.rows.map((d: any) => ({
        id: d.id,
        eventId: d.event_id,
        sosId: Number(d.sos_id),
        contactId: d.contact_id != null ? Number(d.contact_id) : null,
        contactName: d.contact_name || null,
        relationship: d.relationship || null,
        tier: Number(d.tier) as 1 | 2 | 3,
        channel: d.channel,
        status: d.status,
        error: d.error || null,
        attempts: Number(d.attempts || 0),
        sentAt: d.sent_at
          ? d.sent_at instanceof Date
            ? d.sent_at.toISOString()
            : String(d.sent_at)
          : null,
        ackedAt: d.acked_at
          ? d.acked_at instanceof Date
            ? d.acked_at.toISOString()
            : String(d.acked_at)
          : null,
        createdAt:
          d.created_at instanceof Date
            ? d.created_at.toISOString()
            : String(d.created_at),
      })),
    };
  }
}
