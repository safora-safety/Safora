import http from "http";
import jwt from "jsonwebtoken";
import {
  classifyWeatherCode,
  getSeismicZoneMultiplier,
  isWithinWeatherServiceBounds,
  toWeatherGridCell,
  WeatherService,
} from "../services/weatherService";
import { db } from "../config/database";
import { UserRepository } from "../repositories/userRepository";
import { SosRepository } from "../repositories/sosRepository";
import { RetentionService } from "../services/retentionService";
import { ChatService } from "../services/chatService";
import { FirebaseService } from "../services/firebaseService";
import app from "../app";

const realFetch = global.fetch;

function signToken(id: number, role: "user" | "moderator" | "admin") {
  return jwt.sign(
    { id, email: `${role}@safora.test`, role, tv: 0 },
    process.env.JWT_SECRET!,
    { algorithm: "HS256", expiresIn: "15m" },
  );
}

describe("V2 Phase 8 — WX-1..3 Environmental Hazards & Admin Ops", () => {
  const prevSecret = process.env.INTERNAL_TICK_SECRET;
  let server: http.Server;
  let baseUrl: string;

  async function apiFetch(
    path: string,
    init?: RequestInit,
  ): Promise<{
    status: number;
    headers: Headers;
    text: string;
    json: any;
  }> {
    const res = await realFetch(`${baseUrl}${path}`, init);
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      // non-JSON response (e.g., CSV)
    }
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

  beforeEach(() => {
    process.env.INTERNAL_TICK_SECRET = "test-internal-secret-123";
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (prevSecret === undefined) delete process.env.INTERNAL_TICK_SECRET;
    else process.env.INTERNAL_TICK_SECRET = prevSecret;
  });

  it("WX-1: maps rain/thunderstorm codes and normalizes negative-zero grid cells", () => {
    expect(classifyWeatherCode(95, 2).multiplier).toBe(1.5);
    expect(classifyWeatherCode(65, 8).multiplier).toBe(1.5);
    expect(classifyWeatherCode(63, 2).multiplier).toBe(1.3);
    expect(classifyWeatherCode(45, 0).cautionBanner).toMatch(/fog/i);
    expect(classifyWeatherCode(0, 0).multiplier).toBe(1.0);
    expect(toWeatherGridCell(30.3165, 78.0322)).toBe("30.32,78.03");
    expect(toWeatherGridCell(-0.001, -0.001)).toBe("0.00,0.00");
    expect(isWithinWeatherServiceBounds(30.3165, 78.0322)).toBe(true);
    expect(isWithinWeatherServiceBounds(35.6762, 139.6503)).toBe(false);
  });

  it("WX-1: returns fresh 15-min weather_cache entry without hitting upstream", async () => {
    const cachedConditions = {
      gridCell: "30.32,78.03",
      temperatureC: 24,
      precipitationMm: 0,
      windSpeedKmh: 6,
      weatherCode: 0,
      conditionLabel: "Clear",
      cautionBanner: null,
      waterloggingMultiplier: 1.0,
      attribution: "Weather data by Open-Meteo.com (CC BY 4.0)",
      fetchedAt: new Date().toISOString(),
    };
    jest.spyOn(db, "query").mockResolvedValueOnce({
      rows: [
        { conditions: cachedConditions, fetched_at: new Date().toISOString() },
      ],
    } as any);
    const fetchSpy = jest.spyOn(global, "fetch");

    const res = await WeatherService.getWeather(30.3165, 78.0322);
    expect(res?.conditionLabel).toBe("Clear");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("WX-1: handles cache miss, finite guards, and upstream failure softly", async () => {
    const dbSpy = jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({ rows: [] } as any)
      .mockResolvedValueOnce({ rows: [] } as any)
      .mockResolvedValueOnce({ rows: [] } as any);

    jest.spyOn(global, "fetch").mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        current: {
          temperature_2m: "bad",
          precipitation: -3,
          wind_speed_10m: 12.5,
          weather_code: 63,
        },
      }),
    } as any);

    const res = await WeatherService.getWeather(30.3165, 78.0322);
    expect(res?.temperatureC).toBeNull();
    expect(res?.precipitationMm).toBe(0);
    expect(res?.windSpeedKmh).toBe(12.5);
    expect(res?.waterloggingMultiplier).toBe(1.3);
    expect(dbSpy).toHaveBeenCalled();

    jest.spyOn(db, "query").mockResolvedValueOnce({ rows: [] } as any);
    jest.spyOn(global, "fetch").mockRejectedValueOnce(new Error("boom"));
    expect(await WeatherService.getWeather(30.4, 78.1)).toBeNull();
    expect(await WeatherService.getWeather(35.6, 139.6)).toBeNull();
  });

  it("WX-3: applies static BIS Zone V / IV multipliers to landslide & road_hazard only", () => {
    expect(getSeismicZoneMultiplier(30.7, 79.3, "landslide")).toBe(1.35);
    expect(getSeismicZoneMultiplier(30.7, 79.3, "road_hazard")).toBe(1.35);
    expect(getSeismicZoneMultiplier(30.3165, 78.0322, "landslide")).toBe(1.2);
    expect(getSeismicZoneMultiplier(30.7, 79.3, "lighting")).toBe(1.0);
    expect(getSeismicZoneMultiplier(19.076, 72.8777, "landslide")).toBe(1.0);
  });

  it("WX-2: filters USGS earthquakes, skips invalid timestamps, and scales impact radius", async () => {
    jest.spyOn(global, "fetch").mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        features: [
          {
            id: "us-bad-time",
            properties: {
              mag: 4.5,
              place: "Near Dehradun",
              time: "not-a-timestamp",
            },
            geometry: { coordinates: [78.3, 30.5, 10] },
          },
          {
            id: "us-near-m52",
            properties: {
              mag: 5.2,
              place: "40 km NE of Dehradun, India",
              time: Date.now() - 3600_000,
            },
            geometry: { coordinates: [78.3, 30.5, 10] },
          },
          {
            id: "us-tiny-m29",
            properties: { mag: 2.9, place: "Dehradun", time: Date.now() },
            geometry: { coordinates: [78.03, 30.31, 5] },
          },
          {
            id: "us-far-m60",
            properties: { mag: 6.0, place: "Japan", time: Date.now() },
            geometry: { coordinates: [140.0, 35.0, 30] },
          },
        ],
      }),
    } as any);

    const dbSpy = jest.spyOn(db, "query").mockResolvedValueOnce({
      rows: [{ id: 1 }],
      rowCount: 1,
    } as any);
    jest
      .spyOn(FirebaseService, "sendTopicAlert")
      .mockResolvedValueOnce({ skipped: true });

    const result = await WeatherService.pollUsgsEarthquakes({
      centerLabel: "Uttarakhand Hub",
    });
    expect(result).toEqual({ checked: 4, inserted: 1 });
    expect(dbSpy).toHaveBeenCalledTimes(1);
    const params = dbSpy.mock.calls[0][1] as any[];
    expect(params[1]).toBe("severe");
    expect(params[2]).toContain("Uttarakhand Hub");
    expect(params[6]).toBe(80);
  });

  it("Routes: rejects empty/whitespace coords (Null Island) and out-of-region weather requests", async () => {
    expect((await apiFetch("/api/weather?lat=&lng=")).status).toBe(400);
    expect((await apiFetch("/api/weather?lat=%20%20&lng=78.03")).status).toBe(
      400,
    );
    expect((await apiFetch("/api/weather?lat=35.68&lng=139.65")).status).toBe(
      400,
    );
    expect((await apiFetch("/api/safe-places/nearby?lat=&lng=")).status).toBe(
      400,
    );
  });

  it("Routes: advisories validates paired coords, id=0, and returns camelCase on POST", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 1,
      email: "admin@safora.test",
      role: "admin",
      is_active: true,
      token_version: 0,
    } as any);
    const token = signToken(1, "admin");
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const partial = await apiFetch("/api/advisories", {
      method: "POST",
      headers,
      body: JSON.stringify({ headline: "Heavy rain alert", centerLat: 30.31 }),
    });
    expect(partial.status).toBe(400);

    const zeroId = await apiFetch("/api/advisories/0", {
      method: "DELETE",
      headers,
    });
    expect(zeroId.status).toBe(400);

    const now = new Date();
    const exp = new Date(Date.now() + 3600_000);
    jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({
        rows: [
          {
            id: 7,
            source: "manual",
            external_id: null,
            event: "manual_notice",
            severity: "severe",
            urgency: "immediate",
            headline: "Road closed near Rajpur",
            description: null,
            center_lat: 30.35,
            center_lng: 78.08,
            radius_km: 5,
            effective_at: now,
            expires_at: exp,
          },
        ],
      } as any)
      .mockResolvedValueOnce({ rows: [] } as any);

    const topicSpy = jest
      .spyOn(FirebaseService, "sendTopicAlert")
      .mockResolvedValue({ messageId: "mock-advisory-push" });

    const created = await apiFetch("/api/advisories", {
      method: "POST",
      headers,
      body: JSON.stringify({
        headline: "Road closed near Rajpur",
        severity: "severe",
        urgency: "immediate",
        centerLat: 30.35,
        centerLng: 78.08,
        radiusKm: 5,
      }),
    });
    expect(created.status).toBe(201);
    expect(created.json.advisory.centerLat).toBe(30.35);
    expect(created.json.advisory.center_lat).toBeUndefined();
    expect(topicSpy).toHaveBeenCalledWith(
      "advisory-uttarakhand",
      expect.objectContaining({
        body: "Road closed near Rajpur",
        priority: "high",
      }),
    );
  });

  it("Routes: non-staff hitting unknown /api/sos path gets 404 (not 403), and resolved assign is blocked", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 2,
      email: "user@safora.test",
      role: "user",
      is_active: true,
      token_version: 0,
    } as any);
    const userToken = signToken(2, "user");

    const unknown = await apiFetch("/api/sos/does-not-exist-xyz", {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    expect(unknown.status).toBe(404);

    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 1,
      email: "admin@safora.test",
      role: "admin",
      is_active: true,
      token_version: 0,
    } as any);
    jest.spyOn(SosRepository, "findById").mockResolvedValue({
      id: 99,
      user_id: 2,
      status: "resolved",
      is_test: false,
      latitude: 30.3,
      longitude: 78.0,
      created_at: new Date(),
    } as any);
    const adminToken = signToken(1, "admin");
    const assignResolved = await apiFetch("/api/sos/99/assign", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        responderName: "Officer Rao",
        responderPhone: "+91 9876543210",
      }),
    });
    expect(assignResolved.status).toBe(404);
  });

  it("Routes: evidence-packet fails closed if audit write fails & keeps latest 500 breadcrumbs", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 1,
      email: "admin@safora.test",
      role: "admin",
      is_active: true,
      token_version: 0,
    } as any);
    jest.spyOn(SosRepository, "findById").mockResolvedValue({
      id: 42,
      user_id: 2,
      journey_id: 10,
      status: "dispatched",
      source: "user",
      is_test: false,
      latitude: 30.31,
      longitude: 78.03,
      created_at: new Date(),
    } as any);
    const adminToken = signToken(1, "admin");

    const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(db, "query").mockRejectedValueOnce(new Error("audit db down"));
    const failed = await apiFetch("/api/sos/42/evidence-packet", {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    errSpy.mockRestore();
    expect(failed.status).toBe(500);

    const crumbs = Array.from({ length: 501 }, (_, i) => ({
      lat: 30.3 + i * 0.0001,
      lng: 78.0,
      battery: 80,
      recorded_at: new Date(Date.now() - (501 - i) * 1000),
    }));
    jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({ rows: [] } as any)
      .mockResolvedValueOnce({ rows: [] } as any)
      .mockResolvedValueOnce({ rows: [] } as any)
      .mockResolvedValueOnce({ rows: crumbs } as any);

    const ok = await apiFetch("/api/sos/42/evidence-packet", {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(ok.status).toBe(200);
    expect(ok.json.packet.breadcrumbsTruncated).toBe(true);
    expect(ok.json.packet.breadcrumbs).toHaveLength(500);
    expect(ok.json.packet.breadcrumbs[499].lat).toBeCloseTo(crumbs[500].lat, 5);
  });

  it("Routes: internal /retention forwards result.dryRun to ChatService & /app/version enforces https", async () => {
    const retSpy = jest
      .spyOn(RetentionService, "purgeExpiredBreadcrumbs")
      .mockResolvedValueOnce({
        dryRun: false,
        retentionDays: 90,
        cutoffIso: new Date().toISOString(),
        deletedCount: 3,
      } as any);
    const chatSpy = jest
      .spyOn(ChatService, "purgeExpiredMessages")
      .mockResolvedValueOnce({ dryRun: false, deletedMessages: 2 } as any);

    const res = await apiFetch("/api/internal/retention", {
      method: "POST",
      headers: {
        "X-Internal-Secret": "test-internal-secret-123",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    expect(retSpy).toHaveBeenCalledWith({ dryRun: undefined });
    expect(chatSpy).toHaveBeenCalledWith(false);

    const prevUrl = process.env.APP_RELEASES_URL;
    process.env.APP_RELEASES_URL = "javascript:alert(1)";
    const ver = await apiFetch("/api/app/version");
    expect(ver.status).toBe(200);
    expect(ver.json.releasesUrl).toMatch(/^https:\/\//);
    if (prevUrl === undefined) delete process.env.APP_RELEASES_URL;
    else process.env.APP_RELEASES_URL = prevUrl;
  });

  it("Routes: analytics exports numeric CSV incl. hour/dow & internal quake-check enforces secret", async () => {
    expect(
      (await apiFetch("/api/internal/quake-check", { method: "POST" })).status,
    ).toBe(401);

    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 1,
      email: "admin@safora.test",
      role: "admin",
      is_active: true,
      token_version: 0,
    } as any);
    const adminToken = signToken(1, "admin");
    jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({
        rows: [
          {
            total_alerts: 10,
            resolved_alerts: 8,
            false_alarm_count: 1,
            avg_resolve_sec: 300,
          },
        ],
      } as any)
      .mockResolvedValueOnce({
        rows: [{ avg_ack_sec: 45, acked_cnt: 7, total_cnt: 10 }],
      } as any)
      .mockResolvedValueOnce({ rows: [{ hour: 21, count: 4 }] } as any)
      .mockResolvedValueOnce({ rows: [{ day: 5, count: 3 }] } as any);

    const csv = await apiFetch("/api/analytics/response-times?format=csv", {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.text).toContain("false_alarm_rate,0.1");
    expect(csv.text).toContain("guardian_ack_rate,0.7");
    expect(csv.text).toContain("hour_21,4");
    expect(csv.text).toContain("dow_5,3");
  });

  it("Routes: GET /api/ping returns 200 without querying Postgres", async () => {
    const dbSpy = jest.spyOn(db, "query");
    const res = await apiFetch("/api/ping");
    expect(res.status).toBe(200);
    expect(res.json?.status).toBe("ok");
    expect(dbSpy).not.toHaveBeenCalled();
  });
});
