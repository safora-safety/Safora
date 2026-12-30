import { db } from "../config/database";
import { JourneyRepository } from "../repositories/journeyRepository";
import { SosRepository } from "../repositories/sosRepository";
import { UserRepository } from "../repositories/userRepository";
import { FirebaseService } from "./firebaseService";
import { SosService } from "./sosService";
import { EscalationService } from "./escalationService";
import { SystemLogService } from "./systemLogService";
import { broadcastJourneyEnded } from "../sockets/journeySocket";

export interface WatchdogState {
  deviatedAt: Date | null;
  lastLocation: { lat: number; lng: number } | null;
  type: "safe_walk" | "walk_with_me";
  lastSeenAt: Date | null;
  expectedArrivalAt: Date | null;
}

const DEVIATION_ESCALATION_MS = 60 * 1000; // 60s
const LOST_CONTACT_WARN_MS = 3 * 60 * 1000; // 3 min
const LOST_CONTACT_SOFT_MS = 6 * 60 * 1000; // 6 min
const LOST_CONTACT_ESCALATE_MS = 12 * 60 * 1000; // 12 min
const OVERDUE_WARN_MS = 10 * 60 * 1000; // ETA + 10 min
const OVERDUE_SOFT_MS = 15 * 60 * 1000; // ETA + 15 min
const OVERDUE_ESCALATE_MS = 20 * 60 * 1000; // ETA + 20 min
const CHECKIN_REMINDER_MS = 5 * 60 * 1000; // due_at - 5 min
const CHECKIN_MISS_GRACE_MS = 60 * 1000; // due_at + 60 s
const IST_OFFSET_MS = 330 * 60 * 1000; // UTC+05:30

interface ScheduledWalkEntry {
  userId: number;
  destinationLabel: string | null;
  dayOfWeek: number[];
  timeOfDay: string;
  lastFiredDateIst: string | null;
}

export class WatchdogService {
  private static activeJourneys = new Map<number, WatchdogState>();
  private static activeCheckins = new Map<number, number>(); // checkinId -> dueAtMs
  private static activeScheduledWalks = new Map<number, ScheduledWalkEntry>();
  private static tickInterval: NodeJS.Timeout | null = null;
  private static bootstrapped = false;
  private static initRetryAfterMs = 0;
  private static initBackoffMs = 30 * 1000;
  private static isScanning = false;

  /**
   * Populate activeJourneys, activeCheckins, and active escalation ladders from PostgreSQL on startup
   */
  static async initialize(): Promise<void> {
    try {
      const rows = await JourneyRepository.findActiveForWatchdog();
      for (const row of rows) {
        const id = Number(row.id);
        const existing = this.activeJourneys.get(id);
        const dbLastLocation =
          row.last_lat != null && row.last_lng != null
            ? { lat: Number(row.last_lat), lng: Number(row.last_lng) }
            : null;
        this.activeJourneys.set(id, {
          deviatedAt:
            existing?.deviatedAt ??
            (row.deviated_at ? new Date(row.deviated_at) : null),
          lastLocation: existing?.lastLocation ?? dbLastLocation,
          type: row.type === "walk_with_me" ? "walk_with_me" : "safe_walk",
          lastSeenAt:
            existing?.lastSeenAt ??
            (row.last_seen_at
              ? new Date(row.last_seen_at)
              : row.started_at
                ? new Date(row.started_at)
                : new Date()),
          expectedArrivalAt: row.expected_arrival_at
            ? new Date(row.expected_arrival_at)
            : (existing?.expectedArrivalAt ?? null),
        });
      }

      // Seed active safety check-ins so idle ticks never query Postgres
      const checkinRes = await db
        .query(`SELECT id, due_at FROM checkins WHERE status = 'active';`)
        .catch(() => ({ rows: [] as any[] }));
      this.activeCheckins.clear();
      for (const c of checkinRes.rows || []) {
        if (c?.id != null && c?.due_at) {
          this.activeCheckins.set(Number(c.id), new Date(c.due_at).getTime());
        }
      }

      // Seed active SOS escalation ladders so idle ticks never query Postgres
      const ladderCount = await EscalationService.initializeActiveLadders();

      // Seed active scheduled walk reminders so idle ticks never query Postgres
      const swRes = await db
        .query(
          `SELECT id, user_id, destination_label, day_of_week, time_of_day
           FROM scheduled_walks
           WHERE active = TRUE;`,
        )
        .catch((swErr: unknown) => {
          console.warn(
            "[Watchdog] Failed to seed scheduled walks (will retry on next update):",
            swErr,
          );
          return { rows: [] as any[] };
        });
      this.activeScheduledWalks.clear();
      for (const sw of swRes.rows || []) {
        if (sw?.id != null && sw?.user_id != null) {
          this.registerScheduledWalk(sw);
        }
      }

      this.bootstrapped = true;
      this.initRetryAfterMs = 0;
      this.initBackoffMs = 30 * 1000;
      console.log(
        `[Watchdog] Bootstrapped with ${this.activeJourneys.size} active journey(s), ${this.activeCheckins.size} check-in(s), ${this.activeScheduledWalks.size} scheduled walk(s), ${ladderCount} ladder(s) from database`,
      );
    } catch (err) {
      this.initRetryAfterMs = Date.now() + this.initBackoffMs;
      this.initBackoffMs = Math.min(this.initBackoffMs * 2, 15 * 60 * 1000);
      const msg = `Watchdog failed to bootstrap from database (next retry in ${Math.round((this.initRetryAfterMs - Date.now()) / 1000)}s): ${err}`;
      console.warn(`[Watchdog] ${msg}`);
      SystemLogService.recordLog("WARN", "watchdog.bootstrap", msg);
    }
  }

  static registerCheckin(checkinId: number, dueAt: Date | string): void {
    const dueMs = new Date(dueAt).getTime();
    if (Number.isFinite(dueMs)) {
      this.activeCheckins.set(Number(checkinId), dueMs);
    }
  }

  static unregisterCheckin(checkinId: number): void {
    this.activeCheckins.delete(Number(checkinId));
  }

  static registerScheduledWalk(row: {
    id: number;
    user_id: number;
    destination_label?: string | null;
    day_of_week: number[];
    time_of_day: string;
  }): void {
    const id = Number(row.id);
    const userId = Number(row.user_id);
    if (!Number.isFinite(id) || !Number.isFinite(userId)) return;
    const dayOfWeek = Array.isArray(row.day_of_week)
      ? Array.from(
          new Set(
            row.day_of_week
              .map(Number)
              .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6),
          ),
        )
      : [];
    const timeOfDay = String(row.time_of_day || "").slice(0, 5);
    if (dayOfWeek.length === 0 || !/^\d{2}:\d{2}$/.test(timeOfDay)) {
      this.activeScheduledWalks.delete(id);
      return;
    }
    const existing = this.activeScheduledWalks.get(id);
    const scheduleUnchanged =
      existing &&
      existing.timeOfDay === timeOfDay &&
      existing.dayOfWeek.length === dayOfWeek.length &&
      existing.dayOfWeek.every((d) => dayOfWeek.includes(d));
    this.activeScheduledWalks.set(id, {
      userId,
      destinationLabel: row.destination_label
        ? String(row.destination_label)
        : null,
      dayOfWeek,
      timeOfDay,
      lastFiredDateIst: scheduleUnchanged ? existing.lastFiredDateIst : null,
    });
  }

  static unregisterScheduledWalk(id: number): void {
    this.activeScheduledWalks.delete(Number(id));
  }

  static clearScheduledWalksForUser(userId: number): void {
    const uid = Number(userId);
    for (const [id, entry] of this.activeScheduledWalks.entries()) {
      if (entry.userId === uid) {
        this.activeScheduledWalks.delete(id);
      }
    }
  }

  private static hasDueCheckin(nowMs: number): boolean {
    if (this.activeCheckins.size === 0) return false;
    for (const dueMs of this.activeCheckins.values()) {
      if (dueMs <= nowMs + CHECKIN_REMINDER_MS) {
        return true;
      }
    }
    return false;
  }

  static registerJourney(
    journeyId: number,
    options?: {
      type?: "safe_walk" | "walk_with_me";
      expectedArrivalAt?: Date | string | null;
    },
  ): void {
    const id = Number(journeyId);
    this.activeJourneys.set(id, {
      deviatedAt: null,
      lastLocation: null,
      type: options?.type === "walk_with_me" ? "walk_with_me" : "safe_walk",
      lastSeenAt: new Date(),
      expectedArrivalAt: options?.expectedArrivalAt
        ? new Date(options.expectedArrivalAt)
        : null,
    });
  }

  static unregisterJourney(journeyId: number): void {
    this.activeJourneys.delete(Number(journeyId));
  }

  static hasJourney(journeyId: number): boolean {
    return this.activeJourneys.has(Number(journeyId));
  }

  static setDeviated(journeyId: number, date = new Date()): void {
    const id = Number(journeyId);
    const existing = this.activeJourneys.get(id);
    if (existing && !existing.deviatedAt) {
      existing.deviatedAt = date;
    }
  }

  static clearDeviated(journeyId: number): void {
    const id = Number(journeyId);
    const existing = this.activeJourneys.get(id);
    if (existing) {
      existing.deviatedAt = null;
    }
  }

  static updateLocation(journeyId: number, lat: number, lng: number): void {
    const id = Number(journeyId);
    const existing = this.activeJourneys.get(id);
    if (existing) {
      existing.lastLocation = { lat, lng };
      existing.lastSeenAt = new Date();
    }
  }

  static updateExpectedArrival(
    journeyId: number,
    expectedArrivalAt: Date | string,
  ): void {
    const id = Number(journeyId);
    const existing = this.activeJourneys.get(id);
    if (existing) {
      existing.expectedArrivalAt = new Date(expectedArrivalAt);
    }
  }

  private static async notifyWalker(
    userId: number,
    title: string,
    body: string,
    type:
      | "walk_warning"
      | "checkin_reminder"
      | "checkin_due"
      | "checkin_missed"
      | "scheduled_walk_reminder",
    data?: Record<string, string>,
    journeyId?: number | string | null,
  ): Promise<boolean> {
    let delivered = false;
    try {
      await SosRepository.createNotification({
        userId,
        senderName: "Safora Watchdog",
        type,
        title,
        body,
        journeyId: journeyId ?? null,
        isTest: false,
      });
      delivered = true;
    } catch (err) {
      console.warn("[Watchdog] notifyWalker DB insert failed:", err);
    }

    const tokenRes = await db
      .query(
        `SELECT fcm_token FROM users WHERE id = $1 AND fcm_token IS NOT NULL LIMIT 1;`,
        [userId],
      )
      .catch(() => ({ rows: [] as any[] }));
    const token = tokenRes.rows[0]?.fcm_token;
    if (token) {
      FirebaseService.sendSafetyAlert([token], {
        title,
        body,
        data: data || { type: type.toUpperCase() },
        color:
          type === "checkin_missed" || type === "checkin_due"
            ? "#EF4444"
            : "#F59E0B",
      }).catch(() => {});
    }
    return delivered;
  }

  private static async sendSoftNoticeToGuardians(params: {
    userId: number;
    journeyId?: number | string | null;
    guardianAllowlist?: number[] | null;
    title: string;
    body: string;
    latitude?: number | null;
    longitude?: number | null;
  }): Promise<void> {
    const walker = await UserRepository.findById(params.userId);
    const walkerName = walker?.name || "Your contact";
    const guardians = await SosRepository.findAcceptedGuardiansForSos(
      params.userId,
    );
    const allow = Array.isArray(params.guardianAllowlist)
      ? new Set(params.guardianAllowlist.map(Number))
      : null;

    const fcmTokens: string[] = [];
    for (const g of guardians) {
      if (allow && !allow.has(Number(g.id))) continue;
      await SosRepository.createNotification({
        userId: g.id,
        senderId: params.userId,
        senderName: walkerName,
        type: "walk_soft_notice",
        title: params.title,
        body: params.body,
        latitude: params.latitude ?? null,
        longitude: params.longitude ?? null,
        journeyId: params.journeyId ?? null,
        isTest: false,
      }).catch(() => {});
      if (g.fcm_token) {
        fcmTokens.push(g.fcm_token);
      }
    }

    if (fcmTokens.length > 0) {
      FirebaseService.sendSafetyAlert(fcmTokens, {
        title: params.title,
        body: params.body,
        data: {
          type: "WALK_SOFT_NOTICE",
          walkerName,
          ...(params.journeyId != null
            ? { journeyId: String(params.journeyId) }
            : {}),
          ...(params.latitude != null
            ? { latitude: String(params.latitude) }
            : {}),
          ...(params.longitude != null
            ? { longitude: String(params.longitude) }
            : {}),
        },
        color: "#F59E0B",
      }).catch(() => {});
    }
  }

  /**
   * Escalate a Safe Walk journey atomically for the given reason.
   */
  private static async escalateJourney(
    journeyId: number,
    state: WatchdogState,
    reason: "deviation" | "lost_contact" | "overdue",
  ): Promise<boolean> {
    const journey = await JourneyRepository.findById(journeyId);
    if (
      !journey ||
      journey.status === "completed" ||
      journey.status === "cancelled"
    ) {
      this.activeJourneys.delete(journeyId);
      return false;
    }
    if (journey.type === "walk_with_me") {
      state.type = "walk_with_me";
      return false;
    }
    if (journey.escalated_at) {
      state.deviatedAt = null;
      return false;
    }

    const claimed = await JourneyRepository.claimEscalation(journeyId, reason);
    if (!claimed) {
      if (reason === "deviation") state.deviatedAt = null;
      return false;
    }

    const lat =
      state.lastLocation?.lat ??
      (journey.last_lat != null
        ? Number(journey.last_lat)
        : Number(journey.origin_lat));
    const lng =
      state.lastLocation?.lng ??
      (journey.last_lng != null
        ? Number(journey.last_lng)
        : Number(journey.origin_lng));

    try {
      await SosService.triggerSOS({
        userId: journey.user_id,
        journeyId,
        latitude: lat,
        longitude: lng,
        source: "watchdog",
        escalationReason: reason,
      });
    } catch (triggerErr) {
      await JourneyRepository.releaseEscalation(journeyId).catch(() => {});
      throw triggerErr;
    }

    // Remove escalated journey from active scan set immediately
    this.activeJourneys.delete(journeyId);
    console.log(
      `[Watchdog] Escalated journey #${journeyId} to SOS (reason=${reason})`,
    );
    return true;
  }

  /**
   * TRK-5: Check safety check-in reminders (due_at - 5 min), due-now push, and misses (due_at + 60s).
   */
  static async scanCheckins(): Promise<{ reminded: number; escalated: number }> {
    let reminded = 0;
    let escalated = 0;
    const now = Date.now();

    try {
      const res = await db.query(
        `SELECT * FROM checkins
         WHERE status = 'active'
           AND due_at <= NOW() + INTERVAL '5 minutes'
         ORDER BY due_at ASC
         LIMIT 50;`,
      );

      // Prune stale due check-in IDs that are no longer active in DB so Neon can idle-sleep
      if (res.rows.length < 50) {
        const returnedIds = new Set(res.rows.map((r: any) => Number(r.id)));
        for (const [checkinId, dueMs] of this.activeCheckins.entries()) {
          if (
            dueMs <= now + CHECKIN_REMINDER_MS - 60_000 &&
            !returnedIds.has(checkinId) &&
            this.activeCheckins.get(checkinId) === dueMs
          ) {
            this.activeCheckins.delete(checkinId);
          }
        }
      }

      for (const c of res.rows) {
        const dueMs = new Date(c.due_at).getTime();

        // 1. Reminder at due_at - 5 min (guarded by DB time predicate)
        if (!c.reminder_sent_at && dueMs - now <= CHECKIN_REMINDER_MS && dueMs > now) {
          const claimRem = await db.query(
            `UPDATE checkins
             SET reminder_sent_at = CURRENT_TIMESTAMP
             WHERE id = $1
               AND status = 'active'
               AND reminder_sent_at IS NULL
               AND due_at > NOW()
               AND due_at <= NOW() + INTERVAL '5 minutes'
             RETURNING id;`,
            [c.id],
          );
          if (claimRem.rows.length > 0) {
            const ok = await this.notifyWalker(
              Number(c.user_id),
              "Safety Check-In coming up",
              "Please confirm you're safe in the next 5 minutes or extend your timer.",
              "checkin_reminder",
              { type: "CHECKIN_REMINDER", checkinId: String(c.id) },
            );
            if (ok) {
              reminded++;
            } else {
              await db
                .query(
                  `UPDATE checkins SET reminder_sent_at = NULL WHERE id = $1;`,
                  [c.id],
                )
                .catch(() => {});
            }
          }
        }

        // 2. Due-now countdown push (due_at <= now < due_at + 60s)
        if (!c.due_notified_at && now >= dueMs && now - dueMs < CHECKIN_MISS_GRACE_MS) {
          const claimDue = await db.query(
            `UPDATE checkins
             SET due_notified_at = CURRENT_TIMESTAMP
             WHERE id = $1
               AND status = 'active'
               AND due_notified_at IS NULL
               AND due_at <= NOW()
               AND due_at > NOW() - INTERVAL '60 seconds'
             RETURNING id;`,
            [c.id],
          );
          if (claimDue.rows.length > 0) {
            await this.notifyWalker(
              Number(c.user_id),
              "Safety Check-In due now",
              "Tap I'm safe within 60 seconds or add 15 minutes to avoid alerting your guardians.",
              "checkin_due",
              { type: "CHECKIN_DUE", checkinId: String(c.id) },
            );
          }
        }

        // 3. Miss escalation at due_at + 60s (guarded by DB time predicate)
        if (now - dueMs >= CHECKIN_MISS_GRACE_MS) {
          const claimEsc = await db.query(
            `UPDATE checkins
             SET status = 'escalated', resolved_at = CURRENT_TIMESTAMP
             WHERE id = $1
               AND status = 'active'
               AND due_at <= NOW() - INTERVAL '60 seconds'
             RETURNING *;`,
            [c.id],
          );
          if (claimEsc.rows.length > 0) {
            // Only use recent (<24h) journey location; never fabricate Null Island (0, 0) map links
            const locRes = await db.query(
              `SELECT COALESCE(ST_Y(last_location::geometry), origin_lat) AS lat,
                      COALESCE(ST_X(last_location::geometry), origin_lng) AS lng
               FROM journeys
               WHERE user_id = $1
                 AND COALESCE(last_seen_at, started_at) >= NOW() - INTERVAL '24 hours'
               ORDER BY COALESCE(last_seen_at, started_at) DESC
               LIMIT 1;`,
              [c.user_id],
            );
            const hasLocation = locRes.rows.length > 0;
            const lat = hasLocation ? Number(locRes.rows[0].lat) : 0;
            const lng = hasLocation ? Number(locRes.rows[0].lng) : 0;
            const allowedContactIds =
              Array.isArray(c.contact_ids) && c.contact_ids.length > 0
                ? c.contact_ids.map(Number)
                : null;

            try {
              const sosResult = await SosService.triggerSOS({
                userId: c.user_id,
                latitude: Number.isFinite(lat) ? lat : 0,
                longitude: Number.isFinite(lng) ? lng : 0,
                hasLocation:
                  hasLocation && Number.isFinite(lat) && Number.isFinite(lng),
                source: "watchdog",
                escalationReason: "checkin",
                allowedContactIds,
              });
              if (sosResult?.alert?.id) {
                await db
                  .query(`UPDATE checkins SET sos_id = $2 WHERE id = $1;`, [
                    c.id,
                    sosResult.alert.id,
                  ])
                  .catch(() => {});
              }
              escalated++;
              this.activeCheckins.delete(Number(c.id));
              console.log(
                `[Watchdog] Escalated missed check-in #${c.id} for user #${c.user_id}`,
              );
            } catch (err) {
              await db
                .query(
                  `UPDATE checkins SET status = 'active', resolved_at = NULL WHERE id = $1;`,
                  [c.id],
                )
                .catch(() => {});
              console.warn(
                `[Watchdog] Failed escalating check-in #${c.id}:`,
                err,
              );
            }
          }
        }
      }
    } catch (err) {
      console.warn("[Watchdog] Check-in scan error:", err);
    }

    return { reminded, escalated };
  }

  /**
   * Run one watchdog scan:
   * - Safe Walk deviation (60s), lost contact (3m/6m/12m), overdue (ETA+10m/15m/20m)
   * - Skips all escalation rules for type === 'walk_with_me' (TRK-12)
   * - Safety check-in reminders & misses (TRK-5)
   * - SOS escalation ladder advancement (TRK-11)
   */
  static async scan(): Promise<{
    scanned: number;
    escalated: number;
    laddersAdvanced: number;
    checkinsEscalated: number;
  }> {
    if (this.isScanning) {
      return {
        scanned: this.activeJourneys.size,
        escalated: 0,
        laddersAdvanced: 0,
        checkinsEscalated: 0,
      };
    }
    this.isScanning = true;
    try {
      const now = Date.now();
      if (!this.bootstrapped) {
        if (now < this.initRetryAfterMs) {
          return {
            scanned: this.activeJourneys.size,
            escalated: 0,
            laddersAdvanced: 0,
            checkinsEscalated: 0,
          };
        }
        await this.initialize();
        if (!this.bootstrapped) {
          return {
            scanned: this.activeJourneys.size,
            escalated: 0,
            laddersAdvanced: 0,
            checkinsEscalated: 0,
          };
        }
      }
      let escalatedCount = 0;

      const entries = Array.from(this.activeJourneys.entries());
      for (const [journeyId, state] of entries) {
        // TRK-12: "Walk with me" never escalates — only auto-completes at expected_arrival_at
        if (state.type === "walk_with_me") {
          if (
            state.expectedArrivalAt &&
            now >= state.expectedArrivalAt.getTime()
          ) {
            try {
              const endRes = await db.query(
                `UPDATE journeys
                 SET status = 'completed', ended_at = CURRENT_TIMESTAMP
                 WHERE id = $1
                   AND type = 'walk_with_me'
                   AND status IN ('active', 'deviated')
                   AND expected_arrival_at <= NOW()
                 RETURNING user_id, trusted_contact_ids;`,
                [journeyId],
              );
              if (endRes.rows.length > 0) {
                this.activeJourneys.delete(journeyId);
                await db
                  .query(
                    `UPDATE threads
                     SET closed_at = COALESCE(closed_at, NOW() + INTERVAL '24 hours')
                     WHERE kind = 'journey' AND ref_id = $1;`,
                    [journeyId],
                  )
                  .catch(() => {});
                broadcastJourneyEnded({
                  journeyId,
                  userId: endRes.rows[0].user_id,
                  status: "completed",
                  guardianUserIds: endRes.rows[0].trusted_contact_ids,
                });
              }
            } catch (err) {
              console.warn(
                `[Watchdog] Failed auto-completing walk_with_me #${journeyId}:`,
                err,
              );
            }
          }
          continue;
        }

        try {
          // 1. Deviation (60s grace)
          if (
            state.deviatedAt &&
            now - state.deviatedAt.getTime() >= DEVIATION_ESCALATION_MS
          ) {
            const didEsc = await this.escalateJourney(
              journeyId,
              state,
              "deviation",
            );
            if (didEsc) {
              escalatedCount++;
              continue;
            }
          }

          // 2. Lost contact (3m warn walker / 6m soft notice guardians / 12m escalate)
          if (state.lastSeenAt) {
            const silentMs = now - state.lastSeenAt.getTime();
            if (silentMs >= LOST_CONTACT_WARN_MS) {
              const journey = await JourneyRepository.findById(journeyId);
              if (
                !journey ||
                journey.status === "completed" ||
                journey.status === "cancelled"
              ) {
                this.activeJourneys.delete(journeyId);
                continue;
              }
              if (journey.type === "walk_with_me") {
                state.type = "walk_with_me";
                continue;
              }
              if (journey.escalated_at) {
                this.activeJourneys.delete(journeyId);
                continue;
              }

              const dbLastSeen = journey.last_seen_at
                ? new Date(journey.last_seen_at).getTime()
                : journey.started_at
                  ? new Date(journey.started_at).getTime()
                  : state.lastSeenAt.getTime();
              if (dbLastSeen > state.lastSeenAt.getTime()) {
                state.lastSeenAt = new Date(dbLastSeen);
              }
              const actualSilentMs = now - state.lastSeenAt.getTime();

              if (actualSilentMs >= LOST_CONTACT_ESCALATE_MS) {
                const didEsc = await this.escalateJourney(
                  journeyId,
                  state,
                  "lost_contact",
                );
                if (didEsc) {
                  escalatedCount++;
                  continue;
                }
              } else if (
                actualSilentMs >= LOST_CONTACT_SOFT_MS &&
                !journey.lost_contact_soft_notified_at
              ) {
                const claimed = await JourneyRepository.claimWatchdogFlag(
                  journeyId,
                  "lost_contact_soft_notified_at",
                );
                if (claimed) {
                  const lastLat =
                    journey.last_lat != null
                      ? Number(journey.last_lat)
                      : Number(journey.origin_lat);
                  const lastLng =
                    journey.last_lng != null
                      ? Number(journey.last_lng)
                      : Number(journey.origin_lng);
                  await this.sendSoftNoticeToGuardians({
                    userId: Number(journey.user_id),
                    journeyId,
                    guardianAllowlist: journey.trusted_contact_ids,
                    title: "Safe Walk: Lost contact notice",
                    body: `No phone update received for 6 minutes. Last seen near ${lastLat.toFixed(4)}°N, ${lastLng.toFixed(4)}°E. This is a soft notice (no SOS yet).`,
                    latitude: lastLat,
                    longitude: lastLng,
                  });
                }
              } else if (
                actualSilentMs >= LOST_CONTACT_WARN_MS &&
                !journey.lost_contact_warned_at
              ) {
                const claimed = await JourneyRepository.claimWatchdogFlag(
                  journeyId,
                  "lost_contact_warned_at",
                );
                if (claimed) {
                  await this.notifyWalker(
                    Number(journey.user_id),
                    "Still there?",
                    "We haven't received a location update from your Safe Walk in 3 minutes. Open Safora to check in.",
                    "walk_warning",
                    { type: "LOST_CONTACT_WARNING", journeyId: String(journeyId) },
                    journeyId,
                  );
                }
              }
            }
          }

          // 3. Overdue (ETA + 10m warn / +15m soft notice / +20m escalate)
          if (state.expectedArrivalAt) {
            const overdueMs = now - state.expectedArrivalAt.getTime();
            if (overdueMs >= OVERDUE_WARN_MS) {
              const journey = await JourneyRepository.findById(journeyId);
              if (
                !journey ||
                journey.status === "completed" ||
                journey.status === "cancelled"
              ) {
                this.activeJourneys.delete(journeyId);
                continue;
              }
              if (journey.type === "walk_with_me") {
                state.type = "walk_with_me";
                continue;
              }
              if (journey.escalated_at) {
                this.activeJourneys.delete(journeyId);
                continue;
              }

              const dbEta = journey.expected_arrival_at
                ? new Date(journey.expected_arrival_at).getTime()
                : state.expectedArrivalAt.getTime();
              state.expectedArrivalAt = new Date(dbEta);
              const actualOverdueMs = now - dbEta;

              if (actualOverdueMs >= OVERDUE_ESCALATE_MS) {
                const didEsc = await this.escalateJourney(
                  journeyId,
                  state,
                  "overdue",
                );
                if (didEsc) {
                  escalatedCount++;
                  continue;
                }
              } else if (
                actualOverdueMs >= OVERDUE_SOFT_MS &&
                !journey.overdue_soft_notified_at
              ) {
                const claimed = await JourneyRepository.claimWatchdogFlag(
                  journeyId,
                  "overdue_soft_notified_at",
                );
                if (claimed) {
                  const lastLat =
                    journey.last_lat != null
                      ? Number(journey.last_lat)
                      : Number(journey.origin_lat);
                  const lastLng =
                    journey.last_lng != null
                      ? Number(journey.last_lng)
                      : Number(journey.origin_lng);
                  await this.sendSoftNoticeToGuardians({
                    userId: Number(journey.user_id),
                    journeyId,
                    guardianAllowlist: journey.trusted_contact_ids,
                    title: "Safe Walk: Overdue notice",
                    body: `Safe Walk is 15 minutes past expected arrival with no confirmation. This is a soft notice (no SOS yet).`,
                    latitude: lastLat,
                    longitude: lastLng,
                  });
                }
              } else if (
                actualOverdueMs >= OVERDUE_WARN_MS &&
                !journey.overdue_warned_at
              ) {
                const claimed = await JourneyRepository.claimWatchdogFlag(
                  journeyId,
                  "overdue_warned_at",
                );
                if (claimed) {
                  await this.notifyWalker(
                    Number(journey.user_id),
                    "Still walking?",
                    "Your Safe Walk is 10 minutes past ETA. Extend your timer or mark arrived.",
                    "walk_warning",
                    { type: "OVERDUE_WARNING", journeyId: String(journeyId) },
                    journeyId,
                  );
                }
              }
            }
          }
        } catch (err) {
          console.error(
            `[Watchdog] Failed processing journey #${journeyId} (will retry on next tick):`,
            err,
          );
        }
      }

      // 4. Safety Check-Ins (TRK-5) — skip DB completely when no active check-in is within 5 min of due_at
      let checkinResult = { reminded: 0, escalated: 0 };
      if (this.hasDueCheckin(now)) {
        checkinResult = await this.scanCheckins();
      }

      // 5. SOS Escalation Ladder advancement (TRK-11) — skip DB completely when no ladder is due
      let laddersAdvanced = 0;
      if (EscalationService.hasDueLadder(now)) {
        try {
          const ladderRes = await EscalationService.advanceLadders();
          laddersAdvanced = ladderRes.advanced;
        } catch (err) {
          console.warn("[Watchdog] Ladder advancement error:", err);
        }
      }

      // 6. Scheduled walk reminders — pure in-memory IST check (0 DB queries outside exact scheduled minute)
      if (this.activeScheduledWalks.size > 0) {
        const istDate = new Date(now + IST_OFFSET_MS);
        const istDayOfWeek = istDate.getUTCDay(); // 0..6 (Sunday=0)
        const currentIstHHMM = `${String(istDate.getUTCHours()).padStart(2, "0")}:${String(istDate.getUTCMinutes()).padStart(2, "0")}`;
        const todayIst = `${istDate.getUTCFullYear()}-${String(istDate.getUTCMonth() + 1).padStart(2, "0")}-${String(istDate.getUTCDate()).padStart(2, "0")}`;

        for (const [id, entry] of this.activeScheduledWalks.entries()) {
          if (
            entry.lastFiredDateIst !== todayIst &&
            entry.dayOfWeek.includes(istDayOfWeek) &&
            entry.timeOfDay.slice(0, 5) === currentIstHHMM
          ) {
            const prevFired = entry.lastFiredDateIst;
            entry.lastFiredDateIst = todayIst;
            const body = entry.destinationLabel
              ? `Scheduled walk to ${entry.destinationLabel}. Tap to start your Safe Walk.`
              : "Your scheduled walk reminder is here. Tap to start your Safe Walk.";
            try {
              const delivered = await this.notifyWalker(
                entry.userId,
                "Time for your Safe Walk?",
                body,
                "scheduled_walk_reminder",
                {
                  type: "SCHEDULED_WALK_REMINDER",
                  scheduledWalkId: String(id),
                },
              );
              if (!delivered) {
                entry.lastFiredDateIst = prevFired;
              }
            } catch (err) {
              entry.lastFiredDateIst = prevFired;
              console.warn(
                `[Watchdog] Scheduled walk reminder #${id} failed:`,
                err,
              );
            }
          }
        }
      }

      return {
        scanned: this.activeJourneys.size,
        escalated: escalatedCount,
        laddersAdvanced,
        checkinsEscalated: checkinResult.escalated,
      };
    } finally {
      this.isScanning = false;
    }
  }

  /**
   * Start in-process tick interval (runs every 30s)
   */
  static startTick(intervalMs = 30000): void {
    if (this.tickInterval) return;

    this.tickInterval = setInterval(async () => {
      try {
        await this.scan();
      } catch (err) {
        console.error("[Watchdog] Periodic scan tick error:", err);
      }
    }, intervalMs);
    this.tickInterval.unref();

    console.log(
      `[Watchdog] In-process watchdog tick timer started (${intervalMs / 1000}s interval)`,
    );
  }

  static stopTick(): void {
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
  }

  static getActiveCount(): number {
    return this.activeJourneys.size;
  }
}
