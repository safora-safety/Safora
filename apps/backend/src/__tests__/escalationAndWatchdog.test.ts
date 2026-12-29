import { describe, it, expect, jest, beforeEach } from "@jest/globals";
import { db } from "../config/database";
import { SosRepository } from "../repositories/sosRepository";
import { UserRepository } from "../repositories/userRepository";
import { JourneyRepository } from "../repositories/journeyRepository";
import { EscalationService } from "../services/escalationService";
import { WatchdogService } from "../services/watchdogService";
import { JourneyService } from "../services/journeyService";
import { SosService } from "../services/sosService";
import { FirebaseService } from "../services/firebaseService";
import * as journeySocket from "../sockets/journeySocket";
import { startJourneySchema } from "../validation/schemas";
import { AppError } from "../errors/AppError";

describe("V2 Phase 3 — Full Escalation Engine", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    // Prevent real FCM pushes
    jest
      .spyOn(FirebaseService, "sendSosNotification")
      .mockResolvedValue({ successCount: 0, failureCount: 0 });
    jest
      .spyOn(FirebaseService, "sendSafetyAlert")
      .mockResolvedValue({ successCount: 0, failureCount: 0 });
  });

  describe("TRK-11 Escalation Ladder", () => {
    it("notifies only Tier 1 initially when Tier 1 & Tier 2 guardians exist", async () => {
      jest
        .spyOn(SosRepository, "findAcceptedGuardiansWithTier")
        .mockResolvedValueOnce([
          {
            id: 10,
            contact_id: 101,
            priority_tier: 1,
            fcm_token: "tok-1",
            name: "Mom",
          },
          {
            id: 20,
            contact_id: 102,
            priority_tier: 2,
            fcm_token: "tok-2",
            name: "Friend",
          },
        ]);
      jest.spyOn(db, "query").mockResolvedValue({ rows: [] } as any);
      const notifSpy = jest
        .spyOn(SosRepository, "createNotification")
        .mockResolvedValue({ id: 1 } as any);
      const broadcastSpy = jest
        .spyOn(journeySocket, "broadcastSosAlert")
        .mockImplementation(() => {});

      const res = await EscalationService.dispatchInitialTier({
        sosId: 501,
        userId: 1,
        userName: "Asha Rao",
        latitude: 30.3165,
        longitude: 78.0322,
        isTest: false,
        source: "user",
      });

      expect(res.initialTier).toBe(1);
      expect(res.contactsNotified).toBe(1);
      expect(notifSpy).toHaveBeenCalledTimes(1);
      expect(notifSpy).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 10, type: "sos_alert" }),
      );
      expect(broadcastSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          alertId: 501,
          guardianUserIds: [10],
          skipStaff: false,
        }),
      );
    });

    it("falls back to Tier 2 as initial tier when no Tier 1 guardian exists", async () => {
      jest
        .spyOn(SosRepository, "findAcceptedGuardiansWithTier")
        .mockResolvedValueOnce([
          {
            id: 20,
            contact_id: 102,
            priority_tier: 2,
            fcm_token: null,
            name: "Sister",
          },
          {
            id: 30,
            contact_id: 103,
            priority_tier: 3,
            fcm_token: null,
            name: "Neighbor",
          },
        ]);
      jest.spyOn(db, "query").mockResolvedValue({ rows: [] } as any);
      const notifSpy = jest
        .spyOn(SosRepository, "createNotification")
        .mockResolvedValue({ id: 2 } as any);
      jest
        .spyOn(journeySocket, "broadcastSosAlert")
        .mockImplementation(() => {});

      const res = await EscalationService.dispatchInitialTier({
        sosId: 502,
        userId: 1,
        userName: "Asha",
        latitude: 30.3165,
        longitude: 78.0322,
        isTest: false,
        source: "user",
      });

      expect(res.initialTier).toBe(2);
      expect(res.contactsNotified).toBe(1);
      expect(notifSpy).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 20 }),
      );
    });

    it("labels [DRILL] and sets skipStaff=true for isTest drills", async () => {
      jest
        .spyOn(SosRepository, "findAcceptedGuardiansWithTier")
        .mockResolvedValueOnce([
          {
            id: 10,
            contact_id: 101,
            priority_tier: 1,
            fcm_token: null,
            name: "Mom",
          },
        ]);
      jest.spyOn(db, "query").mockResolvedValue({ rows: [] } as any);
      const notifSpy = jest
        .spyOn(SosRepository, "createNotification")
        .mockResolvedValue({ id: 3 } as any);
      const broadcastSpy = jest
        .spyOn(journeySocket, "broadcastSosAlert")
        .mockImplementation(() => {});

      await EscalationService.dispatchInitialTier({
        sosId: 503,
        userId: 1,
        userName: "Asha",
        latitude: 30.3165,
        longitude: 78.0322,
        isTest: true,
        source: "test",
      });

      expect(notifSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          title: expect.stringContaining("[DRILL]"),
          isTest: true,
          type: "test_drill",
        }),
      );
      expect(broadcastSpy).toHaveBeenCalledWith(
        expect.objectContaining({ skipStaff: true, isTest: true }),
      );
    });

    it("advances Tier 1 -> Tier 2 after 2 min wait when Tier 2 exists", async () => {
      const dbSpy = jest.spyOn(db, "query").mockImplementation((sql: any) => {
        const s = String(sql);
        if (s.includes("FROM sos_escalation_state es")) {
          return Promise.resolve({
            rows: [
              {
                sos_id: 601,
                current_tier: 1,
                user_id: 1,
                latitude: 30.3165,
                longitude: 78.0322,
                is_test: false,
                source: "user",
                user_name: "Asha",
              },
            ],
          } as any);
        }
        if (s.includes("UPDATE sos_escalation_state")) {
          return Promise.resolve({
            rows: [{ sos_id: 601, current_tier: 2 }],
          } as any);
        }
        return Promise.resolve({ rows: [] } as any);
      });
      jest
        .spyOn(SosRepository, "findAcceptedGuardiansWithTier")
        .mockResolvedValueOnce([
          {
            id: 10,
            contact_id: 101,
            priority_tier: 1,
            fcm_token: null,
            name: "Mom",
          },
          {
            id: 20,
            contact_id: 102,
            priority_tier: 2,
            fcm_token: null,
            name: "Friend",
          },
        ]);
      const notifSpy = jest
        .spyOn(SosRepository, "createNotification")
        .mockResolvedValue({ id: 4 } as any);
      jest
        .spyOn(journeySocket, "broadcastSosAlert")
        .mockImplementation(() => {});

      const res = await EscalationService.advanceLadders();

      expect(res.advanced).toBe(1);
      expect(notifSpy).toHaveBeenCalledTimes(1);
      expect(notifSpy).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 20 }),
      );
      expect(
        dbSpy.mock.calls.some((c) =>
          String(c[0]).includes("UPDATE sos_escalation_state"),
        ),
      ).toBe(true);
    });

    it("stays with primary and marks ladder_exhausted_at when no higher tier exists (prevents LIMIT 50 starvation)", async () => {
      const dbSpy = jest.spyOn(db, "query").mockImplementation((sql: any) => {
        if (String(sql).includes("FROM sos_escalation_state es")) {
          return Promise.resolve({
            rows: [
              {
                sos_id: 602,
                current_tier: 1,
                user_id: 1,
                latitude: 30.3165,
                longitude: 78.0322,
                is_test: false,
                source: "user",
                user_name: "Asha",
              },
            ],
          } as any);
        }
        return Promise.resolve({ rows: [] } as any);
      });
      jest
        .spyOn(SosRepository, "findAcceptedGuardiansWithTier")
        .mockResolvedValueOnce([
          {
            id: 10,
            contact_id: 101,
            priority_tier: 1,
            fcm_token: null,
            name: "Only Primary",
          },
        ]);
      const notifSpy = jest.spyOn(SosRepository, "createNotification");

      const res = await EscalationService.advanceLadders();

      expect(res.advanced).toBe(0);
      expect(notifSpy).not.toHaveBeenCalled();
      expect(
        dbSpy.mock.calls.some((c) =>
          String(c[0]).includes("SET ladder_exhausted_at = NOW()"),
        ),
      ).toBe(true);
      expect(
        dbSpy.mock.calls.some((c) =>
          String(c[0]).includes("SET current_tier ="),
        ),
      ).toBe(false);
    });

    it("first ack halts ladder and notifies walker; duplicate ack is idempotent", async () => {
      jest.spyOn(SosRepository, "findById").mockResolvedValue({
        id: 701,
        user_id: 1,
        status: "dispatched",
        is_test: false,
      } as any);
      jest
        .spyOn(UserRepository, "findById")
        .mockResolvedValue({ id: 10, name: "Mom" } as any);
      jest.spyOn(SosRepository, "updateAlertStatus").mockResolvedValue({} as any);
      const ackEmitSpy = jest
        .spyOn(journeySocket, "broadcastSosAcked")
        .mockImplementation(() => {});
      const notifSpy = jest
        .spyOn(SosRepository, "createNotification")
        .mockResolvedValue({ id: 9 } as any);

      let ackClaimed = false;
      jest.spyOn(db, "query").mockImplementation((sql: any) => {
        const s = String(sql);
        if (s.includes("FROM trusted_contacts tc")) {
          return Promise.resolve({ rows: [{ id: 101 }] } as any);
        }
        if (s.includes("SET acked_at = NOW()")) {
          if (!ackClaimed) {
            ackClaimed = true;
            return Promise.resolve({
              rows: [
                {
                  sos_id: 701,
                  current_tier: 1,
                  acked_at: new Date(),
                  acked_by_user_id: 10,
                },
              ],
            } as any);
          }
          return Promise.resolve({ rows: [] } as any);
        }
        if (s.includes("SELECT * FROM sos_escalation_state")) {
          return Promise.resolve({
            rows: [
              {
                sos_id: 701,
                current_tier: 1,
                acked_at: new Date(),
                acked_by_user_id: 10,
              },
            ],
          } as any);
        }
        return Promise.resolve({ rows: [] } as any);
      });

      const first = await EscalationService.acknowledgeAlert({
        sosId: 701,
        guardianUserId: 10,
      });
      const second = await EscalationService.acknowledgeAlert({
        sosId: 701,
        guardianUserId: 10,
      });

      expect(first.alreadyAcked).toBe(false);
      expect(second.alreadyAcked).toBe(true);
      expect(ackEmitSpy).toHaveBeenCalledTimes(1);
      expect(notifSpy).toHaveBeenCalledTimes(1);
    });

    it("sendAllClear is idempotent and notifies only guardians in alert_deliveries", async () => {
      jest.spyOn(SosRepository, "findById").mockResolvedValue({
        id: 801,
        user_id: 1,
        user_name: "Asha Rao",
        is_test: false,
      } as any);
      let sentOnce = false;
      jest.spyOn(db, "query").mockImplementation((sql: any) => {
        const s = String(sql);
        if (s.includes("SET all_clear_sent_at = NOW()")) {
          if (!sentOnce) {
            sentOnce = true;
            return Promise.resolve({ rows: [{ sos_id: 801 }] } as any);
          }
          return Promise.resolve({ rows: [] } as any);
        }
        if (s.includes("FROM alert_deliveries ad")) {
          return Promise.resolve({
            rows: [{ id: 10, fcm_token: null }],
          } as any);
        }
        return Promise.resolve({ rows: [] } as any);
      });
      const notifSpy = jest
        .spyOn(SosRepository, "createNotification")
        .mockResolvedValue({ id: 11 } as any);

      const first = await EscalationService.sendAllClear({ sosId: 801 });
      const second = await EscalationService.sendAllClear({ sosId: 801 });

      expect(first).toEqual({ sent: true, notifiedCount: 1 });
      expect(second).toEqual({ sent: false, notifiedCount: 0 });
      expect(notifSpy).toHaveBeenCalledTimes(1);
      expect(notifSpy).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 10, type: "sos_all_clear" }),
      );
    });

    it("recordSmsStatus rejects non-owner with 403", async () => {
      jest
        .spyOn(SosRepository, "findById")
        .mockResolvedValueOnce({ id: 901, user_id: 1 } as any);

      await expect(
        EscalationService.recordSmsStatus({
          sosId: 901,
          userId: 99,
          results: [{ status: "sent" }],
        }),
      ).rejects.toThrow(AppError);
    });
  });

  describe("TRK-4 Watchdog & TRK-12 Walk With Me", () => {
    it("startJourneySchema allows missing destination only for walk_with_me", () => {
      const safeWalkRes = startJourneySchema.safeParse({
        origin: { latitude: 30.3165, longitude: 78.0322 },
        type: "safe_walk",
      });
      expect(safeWalkRes.success).toBe(false);

      const walkWithMeRes = startJourneySchema.safeParse({
        origin: { latitude: 30.3165, longitude: 78.0322 },
        type: "walk_with_me",
      });
      expect(walkWithMeRes.success).toBe(true);
    });

    it("Watchdog skips deviation/lost-contact/overdue escalation for walk_with_me", async () => {
      const escalateSpy = jest
        .spyOn(SosService, "triggerSOS")
        .mockResolvedValue({ alert: { id: 1 } as any, contactsNotified: 0 });
      jest
        .spyOn(JourneyRepository, "findActiveForWatchdog")
        .mockResolvedValueOnce([
          {
            id: 4001,
            type: "walk_with_me",
            deviated_at: new Date(Date.now() - 5 * 60 * 1000),
            last_seen_at: new Date(Date.now() - 30 * 60 * 1000),
            expected_arrival_at: new Date(Date.now() - 60 * 60 * 1000),
            last_lat: 30.3165,
            last_lng: 78.0322,
          },
        ]);
      jest.spyOn(db, "query").mockResolvedValue({ rows: [] } as any);

      // Reset internal state and initialize from mocked DB
      (WatchdogService as any).activeJourneys.clear();
      (WatchdogService as any).bootstrapped = false;
      await WatchdogService.initialize();
      await WatchdogService.scan();

      expect(escalateSpy).not.toHaveBeenCalled();
    });

    it("Watchdog sends soft notice at 6m lost contact without triggering SOS", async () => {
      const triggerSpy = jest.spyOn(SosService, "triggerSOS");
      const sixMinAgo = new Date(Date.now() - 6.5 * 60 * 1000);
      jest.spyOn(JourneyRepository, "findById").mockResolvedValue({
        id: 4002,
        user_id: 1,
        type: "safe_walk",
        status: "active",
        origin_lat: 30.3165,
        origin_lng: 78.0322,
        last_seen_at: sixMinAgo,
        escalated_at: null,
        lost_contact_warned_at: new Date(Date.now() - 3 * 60 * 1000),
        lost_contact_soft_notified_at: null,
      } as any);
      jest
        .spyOn(JourneyRepository, "claimWatchdogFlag")
        .mockResolvedValueOnce(true);
      jest
        .spyOn(SosRepository, "findAcceptedGuardiansForSos")
        .mockResolvedValueOnce([{ id: 10, fcm_token: null }]);
      jest
        .spyOn(UserRepository, "findById")
        .mockResolvedValueOnce({ id: 1, name: "Asha" } as any);
      const notifSpy = jest
        .spyOn(SosRepository, "createNotification")
        .mockResolvedValue({ id: 20 } as any);
      jest.spyOn(db, "query").mockResolvedValue({ rows: [] } as any);

      (WatchdogService as any).activeJourneys.clear();
      (WatchdogService as any).bootstrapped = true;
      (WatchdogService as any).activeJourneys.set(4002, {
        deviatedAt: null,
        lastLocation: { lat: 30.3165, lng: 78.0322 },
        type: "safe_walk",
        lastSeenAt: sixMinAgo,
        expectedArrivalAt: null,
      });

      await WatchdogService.scan();

      expect(triggerSpy).not.toHaveBeenCalled();
      expect(notifSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 10,
          type: "walk_soft_notice",
        }),
      );
    });

    it("Watchdog escalates overdue walk at ETA+20m", async () => {
      const triggerSpy = jest
        .spyOn(SosService, "triggerSOS")
        .mockResolvedValue({ alert: { id: 999 } as any, contactsNotified: 1 });
      const overdueEta = new Date(Date.now() - 21 * 60 * 1000);
      jest.spyOn(JourneyRepository, "findById").mockResolvedValue({
        id: 4003,
        user_id: 1,
        type: "safe_walk",
        status: "active",
        origin_lat: 30.3165,
        origin_lng: 78.0322,
        last_seen_at: new Date(),
        expected_arrival_at: overdueEta,
        escalated_at: null,
      } as any);
      const claimSpy = jest
        .spyOn(JourneyRepository, "claimEscalation")
        .mockResolvedValueOnce(true);
      jest.spyOn(db, "query").mockResolvedValue({ rows: [] } as any);

      (WatchdogService as any).activeJourneys.clear();
      (WatchdogService as any).bootstrapped = true;
      (WatchdogService as any).activeJourneys.set(4003, {
        deviatedAt: null,
        lastLocation: { lat: 30.3165, lng: 78.0322 },
        type: "safe_walk",
        lastSeenAt: new Date(),
        expectedArrivalAt: overdueEta,
      });

      const res = await WatchdogService.scan();

      expect(claimSpy).toHaveBeenCalledWith(4003, "overdue");
      expect(triggerSpy).toHaveBeenCalledWith(
        expect.objectContaining({ journeyId: 4003, source: "watchdog" }),
      );
      expect(res.escalated).toBe(1);
    });

    it("Watchdog escalates missed check-in past due_at + 60s", async () => {
      const triggerSpy = jest
        .spyOn(SosService, "triggerSOS")
        .mockResolvedValue({ alert: { id: 1000 } as any, contactsNotified: 1 });
      jest.spyOn(db, "query").mockImplementation((sql: any) => {
        const s = String(sql);
        if (s.includes("FROM checkins")) {
          return Promise.resolve({
            rows: [
              {
                id: 55,
                user_id: 1,
                due_at: new Date(Date.now() - 90 * 1000),
                reminder_sent_at: new Date(Date.now() - 6 * 60 * 1000),
              },
            ],
          } as any);
        }
        if (s.includes("SET status = 'escalated'")) {
          return Promise.resolve({ rows: [{ id: 55 }] } as any);
        }
        if (s.includes("FROM journeys")) {
          return Promise.resolve({
            rows: [{ lat: 30.31, lng: 78.03 }],
          } as any);
        }
        return Promise.resolve({ rows: [] } as any);
      });

      const res = await WatchdogService.scanCheckins();

      expect(res.escalated).toBe(1);
      expect(triggerSpy).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 1, source: "watchdog" }),
      );
    });

    it("Watchdog skips all DB queries when idle (no active journeys, check-ins, or due ladders)", async () => {
      const dbSpy = jest.spyOn(db, "query").mockResolvedValue({ rows: [] } as any);
      (WatchdogService as any).activeJourneys.clear();
      (WatchdogService as any).activeCheckins.clear();
      (WatchdogService as any).activeScheduledWalks.clear();
      (WatchdogService as any).bootstrapped = true;
      (EscalationService as any).activeLadders.clear();

      // Register a check-in far in the future (> 5 min) — must NOT wake DB yet
      WatchdogService.registerCheckin(9001, new Date(Date.now() + 20 * 60 * 1000));
      const res = await WatchdogService.scan();

      expect(res).toEqual({
        scanned: 0,
        escalated: 0,
        laddersAdvanced: 0,
        checkinsEscalated: 0,
      });
      expect(dbSpy).not.toHaveBeenCalled();

      // Register a due check-in (within 5 min) — MUST wake DB
      WatchdogService.registerCheckin(9002, new Date(Date.now() + 2 * 60 * 1000));
      await WatchdogService.scan();
      expect(dbSpy).toHaveBeenCalled();
      WatchdogService.unregisterCheckin(9001);
      WatchdogService.unregisterCheckin(9002);
    });

    it("Scheduled walk reminder uses 0 DB queries outside IST minute and fires once when matched", async () => {
      // 2026-12-28T18:30:00Z === 2026-12-29 00:00 IST (Tuesday, dayOfWeek = 2)
      const matchedUtcMs = Date.parse("2026-12-28T18:30:00.000Z");
      const dateNowSpy = jest.spyOn(Date, "now");
      const dbSpy = jest
        .spyOn(db, "query")
        .mockResolvedValue({ rows: [{ fcm_token: "fcm-sw-1" }] } as any);
      const notifSpy = jest
        .spyOn(SosRepository, "createNotification")
        .mockResolvedValue({ id: 700 } as any);
      const fcmSpy = jest
        .spyOn(FirebaseService, "sendSafetyAlert")
        .mockResolvedValue({ successCount: 1, failureCount: 0 });

      (WatchdogService as any).activeJourneys.clear();
      (WatchdogService as any).activeCheckins.clear();
      (WatchdogService as any).activeScheduledWalks.clear();
      (WatchdogService as any).bootstrapped = true;
      (EscalationService as any).activeLadders.clear();

      WatchdogService.registerScheduledWalk({
        id: 77,
        user_id: 42,
        destination_label: "Home",
        day_of_week: [2],
        time_of_day: "00:00:00",
      });

      // 1. One minute earlier in IST (Monday 23:59) -> 0 DB queries
      dateNowSpy.mockReturnValue(matchedUtcMs - 60_000);
      await WatchdogService.scan();
      expect(dbSpy).not.toHaveBeenCalled();
      expect(notifSpy).not.toHaveBeenCalled();

      // 2. Wrong IST day (Wednesday 00:00) -> 0 DB queries
      dateNowSpy.mockReturnValue(matchedUtcMs + 24 * 60 * 60_000);
      await WatchdogService.scan();
      expect(dbSpy).not.toHaveBeenCalled();
      expect(notifSpy).not.toHaveBeenCalled();

      // 3. Exact IST day + minute -> fires once
      dateNowSpy.mockReturnValue(matchedUtcMs);
      await WatchdogService.scan();
      expect(notifSpy).toHaveBeenCalledTimes(1);
      expect(notifSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 42,
          type: "scheduled_walk_reminder",
          title: "Time for your Safe Walk?",
          body: "Scheduled walk to Home. Tap to start your Safe Walk.",
        }),
      );
      expect(fcmSpy).toHaveBeenCalledWith(
        ["fcm-sw-1"],
        expect.objectContaining({
          title: "Time for your Safe Walk?",
          data: { type: "SCHEDULED_WALK_REMINDER", scheduledWalkId: "77" },
        }),
      );

      // 4. Second tick within the same IST minute -> NO duplicate send and 0 extra DB queries
      const dbCallsAfterFire = dbSpy.mock.calls.length;
      dateNowSpy.mockReturnValue(matchedUtcMs + 30_000);
      await WatchdogService.scan();
      expect(notifSpy).toHaveBeenCalledTimes(1);
      expect(dbSpy.mock.calls.length).toBe(dbCallsAfterFire);

      WatchdogService.clearScheduledWalksForUser(42);
      expect((WatchdogService as any).activeScheduledWalks.size).toBe(0);
    });
  });

  describe("TRK-10 Battery Dead-Man's Switch", () => {
    it("notifies only primary tier on uncancelled battery warning", async () => {
      jest.spyOn(JourneyRepository, "findById").mockResolvedValueOnce({
        id: 5001,
        user_id: 1,
        status: "active",
        origin_lat: 30.3165,
        origin_lng: 78.0322,
        trusted_contact_ids: null,
      } as any);
      jest.spyOn(db, "query").mockImplementation((sql: any) => {
        const s = String(sql);
        if (s.includes("INSERT INTO battery_warnings")) {
          return Promise.resolve({
            rows: [{ id: 1, sent: false, cancelled: false, inserted: true }],
          } as any);
        }
        return Promise.resolve({ rows: [] } as any);
      });
      jest
        .spyOn(SosRepository, "findAcceptedGuardiansWithTier")
        .mockResolvedValueOnce([
          {
            id: 10,
            contact_id: 101,
            priority_tier: 1,
            fcm_token: null,
            name: "Mom",
          },
          {
            id: 20,
            contact_id: 102,
            priority_tier: 2,
            fcm_token: null,
            name: "Friend",
          },
        ]);
      jest
        .spyOn(UserRepository, "findById")
        .mockResolvedValueOnce({ id: 1, name: "Asha" } as any);
      const notifSpy = jest
        .spyOn(SosRepository, "createNotification")
        .mockResolvedValue({ id: 30 } as any);

      const res = await JourneyService.recordBatteryWarning(5001, 1, "user", {
        batteryLevel: 15,
        cancelled: false,
      });

      expect(res.sent).toBe(true);
      expect(res.primaryNotified).toBe(1);
      expect(notifSpy).toHaveBeenCalledTimes(1);
      expect(notifSpy).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 10, type: "low_battery" }),
      );
    });

    it("filters allowlist BEFORE choosing primaryTier (notifies Tier 2 when Tier 1 excluded)", async () => {
      jest.spyOn(JourneyRepository, "findById").mockResolvedValueOnce({
        id: 5003,
        user_id: 1,
        status: "active",
        origin_lat: 30.3165,
        origin_lng: 78.0322,
        trusted_contact_ids: [20],
      } as any);
      jest.spyOn(db, "query").mockImplementation((sql: any) => {
        if (String(sql).includes("INSERT INTO battery_warnings")) {
          return Promise.resolve({
            rows: [{ id: 2, sent: false, cancelled: false, inserted: true }],
          } as any);
        }
        return Promise.resolve({ rows: [] } as any);
      });
      jest
        .spyOn(SosRepository, "findAcceptedGuardiansWithTier")
        .mockResolvedValueOnce([
          {
            id: 10,
            contact_id: 101,
            priority_tier: 1,
            fcm_token: null,
            name: "Mom",
          },
          {
            id: 20,
            contact_id: 102,
            priority_tier: 2,
            fcm_token: null,
            name: "Friend",
          },
        ]);
      jest
        .spyOn(UserRepository, "findById")
        .mockResolvedValueOnce({ id: 1, name: "Asha" } as any);
      const notifSpy = jest
        .spyOn(SosRepository, "createNotification")
        .mockResolvedValue({ id: 31 } as any);

      const res = await JourneyService.recordBatteryWarning(5003, 1, "user", {
        batteryLevel: 10,
        cancelled: false,
      });

      expect(res.sent).toBe(true);
      expect(res.primaryNotified).toBe(1);
      expect(notifSpy).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 20, type: "low_battery" }),
      );
    });

    it("suppresses notification when cancelled is true", async () => {
      jest.spyOn(JourneyRepository, "findById").mockResolvedValueOnce({
        id: 5002,
        user_id: 1,
        status: "active",
        origin_lat: 30.3165,
        origin_lng: 78.0322,
      } as any);
      jest.spyOn(db, "query").mockResolvedValue({ rows: [] } as any);
      const notifSpy = jest.spyOn(SosRepository, "createNotification");

      const res = await JourneyService.recordBatteryWarning(5002, 1, "user", {
        batteryLevel: 15,
        cancelled: true,
      });

      expect(res.sent).toBe(false);
      expect(res.cancelled).toBe(true);
      expect(notifSpy).not.toHaveBeenCalled();
    });
  });

  describe("TRK-12 Journey updateLocation", () => {
    it("never marks walk_with_me as deviated even far from origin", async () => {
      jest.spyOn(JourneyRepository, "findById").mockResolvedValueOnce({
        id: 6001,
        user_id: 1,
        type: "walk_with_me",
        status: "active",
        origin_lat: 30.3165,
        origin_lng: 78.0322,
        dest_lat: 30.3165,
        dest_lng: 78.0322,
        planned_route: [],
        trusted_contact_ids: [],
      } as any);
      jest
        .spyOn(JourneyRepository, "insertBreadcrumb")
        .mockResolvedValueOnce();
      jest
        .spyOn(JourneyRepository, "updateLastLocation")
        .mockResolvedValueOnce({ id: 6001 });
      jest
        .spyOn(UserRepository, "findById")
        .mockResolvedValueOnce({ id: 1, name: "Asha" } as any);
      jest
        .spyOn(journeySocket, "broadcastJourneyLocation")
        .mockImplementation(() => {});

      const res = await JourneyService.updateLocation(
        6001,
        { latitude: 30.35, longitude: 78.08 },
        { userId: 1, userRole: "user" },
      );

      expect(res.isDeviated).toBe(false);
      expect(res.onRoute).toBe(true);
      expect(res.status).toBe("active");
    });

    it("getJourneyStatus enforces trusted_contact_ids allowlist for guardians", async () => {
      jest.spyOn(JourneyRepository, "findById").mockResolvedValueOnce({
        id: 6002,
        user_id: 1,
        type: "safe_walk",
        status: "active",
        trusted_contact_ids: [20],
      } as any);
      jest.spyOn(SosRepository, "isUserGuardian").mockResolvedValueOnce(true);

      await expect(
        JourneyService.getJourneyStatus(6002, 10, "user"),
      ).rejects.toThrow(AppError);
    });
  });

  describe("Phase 3 Audit Regressions", () => {
    it("sendAllClear enforces tc.status = 'accepted' and FCM delivered/sent/acked in SQL", async () => {
      jest.spyOn(SosRepository, "findById").mockResolvedValueOnce({
        id: 9010,
        user_id: 1,
        user_name: "Asha",
        is_test: false,
      } as any);
      const dbSpy = jest.spyOn(db, "query").mockImplementation((sql: any) => {
        const s = String(sql);
        if (s.includes("SET all_clear_sent_at = NOW()")) {
          return Promise.resolve({ rows: [{ sos_id: 9010 }] } as any);
        }
        return Promise.resolve({ rows: [] } as any);
      });

      await EscalationService.sendAllClear({ sosId: 9010 });

      const recipientSql = dbSpy.mock.calls
        .map((c) => String(c[0]))
        .find((s) => s.includes("FROM alert_deliveries ad"));
      expect(recipientSql).toContain("tc.status = 'accepted'");
      expect(recipientSql).toContain("ad.channel = 'fcm'");
    });

    it("acknowledgeAlert rejects already-resolved alerts and staff ack on drills", async () => {
      jest.spyOn(SosRepository, "findById").mockResolvedValueOnce({
        id: 9011,
        user_id: 1,
        status: "resolved",
        is_test: false,
      } as any);
      await expect(
        EscalationService.acknowledgeAlert({
          sosId: 9011,
          guardianUserId: 10,
          userRole: "user",
        }),
      ).rejects.toThrow(/resolved/i);

      jest.spyOn(SosRepository, "findById").mockResolvedValueOnce({
        id: 9012,
        user_id: 1,
        status: "dispatched",
        is_test: true,
      } as any);
      await expect(
        EscalationService.acknowledgeAlert({
          sosId: 9012,
          guardianUserId: 99,
          userRole: "admin",
        }),
      ).rejects.toThrow(/drill/i);
    });

    it("recordSmsStatus skips stale/foreign contactId without dropping valid rows", async () => {
      jest.spyOn(SosRepository, "findById").mockResolvedValueOnce({
        id: 9013,
        user_id: 1,
      } as any);
      jest
        .spyOn(SosRepository, "findContactsByUserId")
        .mockResolvedValueOnce([{ id: 101, priority_tier: 1 } as any]);
      const dbSpy = jest.spyOn(db, "query").mockResolvedValueOnce({
        rows: [],
        rowCount: 1,
      } as any);

      const res = await EscalationService.recordSmsStatus({
        sosId: 9013,
        userId: 1,
        results: [
          { contactId: 999, status: "sent" },
          { contactId: 101, status: "sent" },
        ],
      });
      expect(res).toEqual({ recorded: 1 });
      expect(dbSpy).toHaveBeenCalledTimes(1);
    });

    it("getDeliveryStatus filters to guardian's own rows and hides ackedByName", async () => {
      jest.spyOn(SosRepository, "findById").mockResolvedValueOnce({
        id: 9014,
        user_id: 1,
        is_test: false,
      } as any);
      const dbSpy = jest.spyOn(db, "query").mockImplementation((sql: any) => {
        const s = String(sql);
        if (s.includes("tc.guardian_user_id = $2")) {
          return Promise.resolve({
            rows: [
              {
                id: 1,
                event_id: "evt-1",
                sos_id: 9014,
                contact_id: 101,
                contact_name: "Mom",
                relationship: "Mother",
                tier: 1,
                channel: "fcm",
                status: "sent",
                error: "secret-internal-err",
                attempts: 1,
                created_at: new Date(),
              },
            ],
          } as any);
        }
        return Promise.resolve({
          rows: [
            {
              sos_id: 9014,
              current_tier: 1,
              tier_notified_at: new Date(),
              acked_at: null,
              all_clear_sent_at: null,
            },
          ],
        } as any);
      });

      const res = await EscalationService.getDeliveryStatus(9014, 10, "user");
      expect(res.deliveries).toHaveLength(1);
      expect(res.deliveries[0].error).toBeNull();
      expect(res.escalationState?.ackedByName).toBeNull();
      expect(
        dbSpy.mock.calls.some((c) =>
          String(c[0]).includes("tc.guardian_user_id = $2"),
        ),
      ).toBe(true);
    });
  });
});
