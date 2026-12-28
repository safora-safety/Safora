import {
  describe,
  it,
  expect,
  jest,
  beforeEach,
} from "@jest/globals";
import { db } from "../config/database";
import { SosService } from "../services/sosService";
import { SosRepository } from "../repositories/sosRepository";
import { UserRepository } from "../repositories/userRepository";
import { FirebaseService } from "../services/firebaseService";
import { CloudinaryService } from "../services/cloudinaryService";
import { WatchdogService } from "../services/watchdogService";
import { EscalationService } from "../services/escalationService";
import { updateFcmToken, safeExit } from "../controllers/userController";
import { createReportSchema, sosAlertSchema } from "../validation/schemas";
import * as journeySocket from "../sockets/journeySocket";
import { contactsRouter } from "../routes/chatRoutes";
import checkinRouter from "../routes/checkinRoutes";
import sosRouter from "../routes/sosRoutes";

describe("Deep audit Section 1 targeted fixes", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it("#1 testGuardianAlert passes isTest: true to FirebaseService.sendSosNotification", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 10,
      name: "Alice",
      phone: "9999999999",
    } as any);
    jest.spyOn(SosRepository, "findContactsByUserId").mockResolvedValue([
      {
        id: 20,
        user_id: 10,
        guardian_user_id: 30,
        status: "accepted",
        name: "Bob",
        phone: "8888888888",
      } as any,
    ]);
    jest.spyOn(SosRepository, "createNotification").mockResolvedValue({} as any);
    jest.spyOn(db, "query").mockResolvedValueOnce({
      rows: [
        {
          id: 30,
          name: "Bob",
          email: "bob@example.com",
          is_active: true,
          email_verified_at: new Date(),
          fcm_token: "fcm-bob-token",
        },
      ],
    } as any);
    const fcmSpy = jest
      .spyOn(FirebaseService, "sendSosNotification")
      .mockResolvedValue({ successCount: 1, failureCount: 0 });

    const res = await SosService.testGuardianAlert(10, {
      contactId: 20,
      latitude: 30.3165,
      longitude: 78.0322,
    });

    expect(res.deliveredToApp).toBe(true);
    expect(fcmSpy).toHaveBeenCalledTimes(1);
    expect(fcmSpy.mock.calls[0][1]).toMatchObject({
      isTest: true,
      userName: "[TEST] Alice",
    });
  });

  it("#2 safeExit unregisters cancelled check-ins from WatchdogService", async () => {
    const unregisterCheckinSpy = jest
      .spyOn(WatchdogService, "unregisterCheckin")
      .mockImplementation(() => {});
    const unregisterJourneySpy = jest
      .spyOn(WatchdogService, "unregisterJourney")
      .mockImplementation(() => {});

    const mockClient = {
      query: jest
        .fn<any>()
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ id: 101 }] }) // journeys
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // invites
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // contacts
        .mockResolvedValueOnce({ rows: [{ id: 501 }, { id: 502 }], rowCount: 2 }) // checkins
        .mockResolvedValueOnce({ rows: [] }) // threads
        .mockResolvedValueOnce({}), // COMMIT
      release: jest.fn(),
    };
    jest.spyOn(db, "connect").mockResolvedValue(mockClient as any);

    const res: any = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    await safeExit({ user: { id: 7 } } as any, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(unregisterJourneySpy).toHaveBeenCalledWith(101);
    expect(unregisterCheckinSpy).toHaveBeenCalledWith(501);
    expect(unregisterCheckinSpy).toHaveBeenCalledWith(502);
  });

  it("#2 WatchdogService.scanCheckins prunes stale due check-in IDs when rows < 50", async () => {
    const pastDue = new Date(Date.now() - 120_000);
    WatchdogService.registerCheckin(999001, pastDue);
    jest.spyOn(db, "query").mockResolvedValueOnce({ rows: [] } as any);

    const beforeCount = (WatchdogService as any).activeCheckins.has(999001);
    expect(beforeCount).toBe(true);

    await WatchdogService.scanCheckins();

    expect((WatchdogService as any).activeCheckins.has(999001)).toBe(false);
  });

  it("#2 EscalationService.advanceLadders prunes stale due ladder IDs when rows < 50", async () => {
    (EscalationService as any).activeLadders.set(888001, Date.now() - 180_000);
    jest.spyOn(db, "query").mockResolvedValueOnce({ rows: [] } as any);

    await EscalationService.advanceLadders();

    expect((EscalationService as any).activeLadders.has(888001)).toBe(false);
  });

  it("#3 PUT /api/sos/contacts/:id mounts rate limiters before validation", () => {
    const putLayer = (sosRouter as any).stack.find(
      (l: any) => l.route?.path === "/contacts/:id" && l.route?.methods?.put,
    );
    expect(putLayer).toBeDefined();
    // Should have rate limiter + conditional daily limiter + validateBody + handler
    expect(putLayer.route.stack.length).toBeGreaterThanOrEqual(4);
  });

  it("#4 POST /api/contacts/:userId/block scopes evictUserFromChatRooms to shared threads", async () => {
    const evictSpy = jest
      .spyOn(journeySocket, "evictUserFromChatRooms")
      .mockResolvedValue(undefined);
    jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({ rows: [{ id: 22 }] } as any) // blockContact userExists
      .mockResolvedValueOnce({ rows: [] } as any) // blockContact INSERT
      .mockResolvedValueOnce({ rows: [{ id: "thread-shared-1" }] } as any); // shared threads lookup

    const blockLayer = (contactsRouter as any).stack.find(
      (l: any) => l.route?.path === "/:userId/block" && l.route?.methods?.post,
    );
    const handler = blockLayer.route.stack[blockLayer.route.stack.length - 1].handle;

    const req: any = {
      user: { id: 11, role: "user" },
      params: { userId: "22" },
    };
    const res: any = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    const next = jest.fn();

    await handler(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(evictSpy).toHaveBeenCalledWith(22, ["thread-shared-1"]);
  });

  it("#5 POST /api/checkins/:id/ok returns 409 when concurrent close returns no row", async () => {
    jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({ rows: [{ id: 9, user_id: 11, status: "active" }] } as any)
      .mockResolvedValueOnce({ rows: [] } as any); // Lost concurrent race

    const okLayer = (checkinRouter as any).stack.find(
      (l: any) => l.route?.path === "/:id/ok" && l.route?.methods?.post,
    );
    const handler = okLayer.route.stack[okLayer.route.stack.length - 1].handle;

    const req: any = { user: { id: 11 }, params: { id: "9" } };
    const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();

    await handler(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect((next.mock.calls[0][0] as any).statusCode).toBe(409);
  });

  it("#6 updateFcmToken clears matching token from other users before saving", async () => {
    const querySpy = jest.spyOn(db, "query").mockResolvedValueOnce({ rows: [] } as any);
    const updateSpy = jest
      .spyOn(UserRepository, "updateUser")
      .mockResolvedValue({} as any);

    const res: any = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    await updateFcmToken(
      { user: { id: 42 }, body: { token: "  shared-device-token  " } } as any,
      res,
    );

    expect(querySpy).toHaveBeenCalledWith(
      expect.stringContaining("SET fcm_token = NULL WHERE fcm_token = $1 AND id <> $2"),
      ["shared-device-token", 42],
    );
    expect(updateSpy).toHaveBeenCalledWith(42, {
      fcm_token: "shared-device-token",
    });
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("#7 CloudinaryService rejects spoofed magic bytes for hazard photo and audio evidence", async () => {
    const fakeBuffer = Buffer.from("not-a-real-media-file-payload-12345");
    await expect(
      CloudinaryService.uploadHazardPhoto(fakeBuffer, "evil.jpg"),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      CloudinaryService.uploadAudioEvidence(fakeBuffer, "evil.wav"),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("#15 validation schemas accept optional source (reports) and client_alert_id (SOS)", () => {
    const reportParsed = createReportSchema.parse({
      category: "lighting",
      title: "Broken street lamp",
      severity: 3,
      latitude: 30.3165,
      longitude: 78.0322,
      source: "police_liaison",
    });
    expect(reportParsed.source).toBe("police_liaison");

    const sosParsed = sosAlertSchema.parse({
      latitude: 30.3165,
      longitude: 78.0322,
      client_alert_id: "retry-key-12345",
    });
    expect(sosParsed.client_alert_id).toBe("retry-key-12345");
  });
});
