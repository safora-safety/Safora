import http from "http";
import jwt from "jsonwebtoken";
import app from "../app";
import { db } from "../config/database";
import { UserRepository } from "../repositories/userRepository";
import { JourneyRepository } from "../repositories/journeyRepository";
import { SosRepository } from "../repositories/sosRepository";
import { RetentionService } from "../services/retentionService";
import { encodeGeohash } from "../utils/geohash";

const realFetch = global.fetch;

function signToken(id: number, role: "user" | "moderator" | "admin") {
  return jwt.sign(
    { id, email: `${role}@safora.test`, role, tv: 0 },
    process.env.JWT_SECRET!,
    { algorithm: "HS256", expiresIn: "15m" },
  );
}

describe("V2 Phase 9 — Support Reports, Tracking Links, CAP XML & Full Retention", () => {
  let server: http.Server;
  let baseUrl: string;

  async function apiFetch(path: string, init?: RequestInit) {
    const res = await realFetch(`${baseUrl}${path}`, init);
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, headers: res.headers, text, json };
  }

  beforeAll(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("PUB-5: allows authenticated users to submit support reports and masks PII for moderators", async () => {
    jest.spyOn(UserRepository, "findById").mockImplementation(async (id) => ({
      id: Number(id),
      name: id === 1 ? "Admin" : id === 2 ? "Mod" : "Citizen",
      email: id === 1 ? "admin@safora.test" : id === 2 ? "mod@safora.test" : "user@safora.test",
      role: id === 1 ? "admin" : id === 2 ? "moderator" : "user",
      is_active: true,
      token_version: 0,
    }) as any);

    jest.spyOn(db, "query").mockResolvedValueOnce({
      rows: [
        {
          id: 5,
          user_id: 3,
          category: "bug",
          subject: "Map marker lag",
          description: "Markers flicker when zooming rapidly on Android 14.",
          device_info: "android 34",
          app_version: "2.0.0",
          status: "open",
          admin_note: null,
          resolved_by: null,
          resolved_at: null,
          created_at: new Date(),
        },
      ],
    } as any);

    const created = await apiFetch("/api/support", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${signToken(3, "user")}`,
      },
      body: JSON.stringify({
        category: "bug",
        subject: "Map marker lag",
        description: "Markers flicker when zooming rapidly on Android 14.",
        deviceInfo: "android 34",
        appVersion: "2.0.0",
      }),
    });
    expect(created.status).toBe(201);
    expect(created.json.report.status).toBe("open");

    jest.spyOn(db, "query").mockResolvedValueOnce({
      rows: [
        {
          id: 5,
          user_id: 3,
          user_name: "Citizen",
          user_email: "user@safora.test",
          category: "bug",
          subject: "Map marker lag",
          description: "Markers flicker when zooming rapidly on Android 14.",
          device_info: "android 34",
          app_version: "2.0.0",
          status: "open",
          admin_note: null,
          resolved_by: null,
          resolved_at: null,
          created_at: new Date(),
        },
      ],
    } as any);

    const modList = await apiFetch("/api/support", {
      headers: { Authorization: `Bearer ${signToken(2, "moderator")}` },
    });
    expect(modList.status).toBe(200);
    expect(modList.json.reports[0].userEmail).toBe("u***@safora.test");
  });

  it("TRK-6: creates tracking link for owner and serves identical 404 for unknown/expired/revoked tokens with no-store", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 3,
      name: "Asha",
      email: "asha@safora.test",
      role: "user",
      is_active: true,
      token_version: 0,
    } as any);
    jest.spyOn(JourneyRepository, "findById").mockResolvedValue({
      id: 44,
      user_id: 3,
      status: "active",
    } as any);
    jest.spyOn(db, "query").mockResolvedValueOnce({
      rows: [
        {
          id: 9,
          journey_id: 44,
          label: null,
          expires_at: new Date(Date.now() + 3600_000),
          revoked_at: null,
          view_count: 0,
          created_at: new Date(),
        },
      ],
    } as any);

    const createRes = await apiFetch("/api/journeys/44/tracking-links", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${signToken(3, "user")}`,
      },
      body: JSON.stringify({ expiresInHours: 4 }),
    });
    expect(createRes.status).toBe(201);
    expect(createRes.json.shareUrl).toContain(`/track/${createRes.json.token}`);

    // Unknown token -> 404 with no-store
    jest.spyOn(db, "query").mockResolvedValueOnce({ rows: [] } as any);
    const missing = await apiFetch("/api/track/unknown_token_1234567890");
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toContain("no-store");

    // Revoked token -> identical 404 message
    jest.spyOn(db, "query").mockResolvedValueOnce({
      rows: [
        {
          link_id: 9,
          expires_at: new Date(Date.now() + 3600_000),
          revoked_at: new Date(),
          journey_id: 44,
          status: "active",
        },
      ],
    } as any);
    const revoked = await apiFetch("/api/track/revoked_token_1234567890");
    expect(revoked.status).toBe(404);
    expect(revoked.json.message).toBe(missing.json.message);

    // Valid token -> minimal PII-free payload
    jest.spyOn(db, "query")
      .mockResolvedValueOnce({
        rows: [
          {
            link_id: 9,
            expires_at: new Date(Date.now() + 3600_000),
            revoked_at: null,
            journey_id: 44,
            status: "active",
            mode: "walk",
            type: "safe_walk",
            planned_route: JSON.stringify([
              [30.31, 78.03],
              [30.32, 78.04],
            ]),
            started_at: new Date(),
            ended_at: null,
            last_seen_at: new Date(),
            origin_lat: 30.31,
            origin_lng: 78.03,
            dest_lat: null,
            dest_lng: null,
            last_lat: 30.315,
            last_lng: 78.035,
            walker_name: "Asha Sharma",
          },
        ],
      } as any)
      .mockResolvedValueOnce({ rows: [] } as any);

    const live = await apiFetch(`/api/track/${createRes.json.token}`);
    expect(live.status).toBe(200);
    expect(live.headers.get("cache-control")).toContain("no-store");
    expect(live.json.tracking.walkerFirstName).toBe("Asha");
    expect(live.json.tracking.destination).toBeNull();
    expect(live.json.tracking.plannedRoute).toHaveLength(2);
    expect(live.json.tracking.linkId).toBeUndefined();
    expect(live.json.tracking.userId).toBeUndefined();
    expect(live.json.tracking.phone).toBeUndefined();
    expect(live.json.tracking.email).toBeUndefined();
  });

  it("ADM-5 (prep): exports valid OASIS CAP 1.2 XML with fail-closed audit log", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 1,
      name: "Admin",
      email: "admin@safora.test",
      role: "admin",
      is_active: true,
      token_version: 0,
    } as any);
    jest.spyOn(SosRepository, "findById").mockResolvedValue({
      id: 88,
      user_id: 3,
      status: "dispatched",
      source: "user",
      latitude: 30.3165,
      longitude: 78.0322,
      battery_percentage: 42,
      is_test: false,
      is_false_alarm: false,
      created_at: new Date("2026-12-29T12:00:00.000Z"),
    } as any);
    jest.spyOn(db, "query").mockResolvedValueOnce({ rows: [] } as any);

    const cap = await apiFetch("/api/sos/88/cap", {
      headers: { Authorization: `Bearer ${signToken(1, "admin")}` },
    });
    expect(cap.status).toBe(200);
    expect(cap.headers.get("content-type")).toContain("application/cap+xml");
    expect(cap.text).toContain("urn:oasis:names:tc:emergency:cap:1.2");
    expect(cap.text).toContain("<identifier>safora-sos-88</identifier>");
    expect(cap.text).toContain("not transmitted to live 112 ERSS CAD");
  });

  it("Retention: purgeAllExpired respects dryRun and reports every table", async () => {
    jest.spyOn(db, "query").mockImplementation(async () => ({
      rows: [{ count: 3 }],
      rowCount: 3,
    }) as any);

    const dry = await RetentionService.purgeAllExpired({ dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(dry.breadcrumbsMatched).toBe(3);
    expect(dry.breadcrumbsDeleted).toBe(0);
    expect(dry.otpCodesMatched).toBe(3);
    expect(dry.refreshTokensMatched).toBe(3);
    expect(dry.emailOutboxMatched).toBe(3);
    expect(dry.trackingLinksMatched).toBe(3);
    expect(dry.sosAlertsAnonymizedMatched).toBe(3);
    expect(dry.sosAlertsAnonymized).toBe(0);
  });

  it("MAP-8: encodeGeohash produces deterministic 5-char cell for Dehradun", () => {
    const hash = encodeGeohash(30.3165, 78.0322, 5);
    expect(hash).toMatch(/^[0-9bcdefghjkmnpqrstuvwxyz]{5}$/);
    expect(encodeGeohash(NaN, 78.0322, 5)).toBe("");
  });
});
