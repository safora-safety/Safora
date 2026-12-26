import http from "http";
import jwt from "jsonwebtoken";
import { encodeGeohash } from "../utils/geohash";
import { evaluateExifSanity, parseJpegExif } from "../utils/exifParser";
import { computePacketSha256, generateEvidencePdf } from "../utils/evidencePdf";
import {
  createReportSchema,
  sosAlertSchema,
} from "../validation/schemas";
import { getSeismicZoneMultiplier } from "../services/weatherService";
import { UserRepository } from "../repositories/userRepository";
import { SosRepository } from "../repositories/sosRepository";
import { db } from "../config/database";
import app from "../app";

const realFetch = global.fetch;

function signToken(id: number, role: "user" | "moderator" | "admin") {
  return jwt.sign(
    { id, email: `${role}@safora.test`, role, tv: 0 },
    process.env.JWT_SECRET!,
    { algorithm: "HS256", expiresIn: "15m" },
  );
}

describe("V2 Completion Sprint — EXIF, Geohash, PDF Dossier, Place Audits, Safe Exit & Health", () => {
  let server: http.Server;
  let baseUrl: string;

  async function apiFetch(path: string, init?: RequestInit) {
    const res = await realFetch(`${baseUrl}${path}`, init);
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf.toString("utf8");
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      // binary / PDF
    }
    return { status: res.status, headers: res.headers, buf, text, json };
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

  it("MAP-8: encodes precision-5 geohash deterministically for Dehradun", () => {
    const gh = encodeGeohash(30.3165, 78.0322, 5);
    expect(gh).toMatch(/^[0-9bcdefghjkmnpqrstuvwxyz]{5}$/);
    expect(encodeGeohash(30.3165, 78.0322, 5)).toBe(gh);
    expect(encodeGeohash(19.076, 72.8777, 5)).not.toBe(gh);
  });

  it("MAP-9e: safely handles non-JPEG/malformed buffers and flags far/old EXIF metadata", () => {
    expect(parseJpegExif(Buffer.from("not-an-image")).hasExif).toBe(false);
    expect(parseJpegExif(Buffer.from([0x89, 0x50, 0x4e, 0x47])).hasExif).toBe(
      false,
    );

    const nowMs = Date.UTC(2026, 11, 25);
    const far = evaluateExifSanity(
      { hasExif: true, lat: 28.6139, lng: 77.209 },
      30.3165,
      78.0322,
      nowMs,
    );
    expect(far.flagged).toBe(true);
    expect(far.warning).toMatch(/km/i);

    const old = evaluateExifSanity(
      {
        hasExif: true,
        lat: 30.3165,
        lng: 78.0322,
        takenAt: new Date(nowMs - 10 * 86400_000).toISOString(),
      },
      30.3165,
      78.0322,
      nowMs,
    );
    expect(old.flagged).toBe(true);
    expect(old.warning).toMatch(/days old/i);

    const clean = evaluateExifSanity(
      {
        hasExif: true,
        lat: 30.317,
        lng: 78.032,
        takenAt: new Date(nowMs - 3600_000).toISOString(),
      },
      30.3165,
      78.0322,
      nowMs,
    );
    expect(clean.flagged).toBe(false);
  });

  it("damaged_bridge & all 5 native Android SOS sources validate cleanly", () => {
    const parsedReport = createReportSchema.safeParse({
      category: "damaged_bridge",
      title: "Cracked footbridge near Rispana",
      severity: 4,
      latitude: 30.31,
      longitude: 78.03,
    });
    expect(parsedReport.success).toBe(true);
    expect(getSeismicZoneMultiplier(30.7, 79.3, "damaged_bridge")).toBe(1.35);
    expect(getSeismicZoneMultiplier(30.31, 78.03, "damaged_bridge")).toBe(1.2);

    for (const source of [
      "guard_notification",
      "shake",
      "quick_tile",
      "widget",
      "volume_pattern",
    ]) {
      const ok = sosAlertSchema.safeParse({
        latitude: 30.31,
        longitude: 78.03,
        source,
      });
      expect(ok.success).toBe(true);
    }
  });

  it("ADM-4: generates valid %PDF-1.4 dossier with SHA-256 checksum & serves ?format=pdf", async () => {
    const packet = {
      alert: {
        id: 77,
        status: "dispatched",
        source: "volume_pattern",
        latitude: 30.3165,
        longitude: 78.0322,
        batteryPercentage: 42,
        audioUrl: null,
        isFalseAlarm: false,
        createdAt: "2026-12-25T10:00:00.000Z",
        resolvedAt: null,
      },
      deliveries: [
        {
          tier: 1,
          channel: "fcm",
          status: "sent",
          sentAt: "2026-12-25T10:00:02.000Z",
          ackedAt: null,
        },
      ],
      timeline: [
        {
          eventType: "note",
          actorName: "Admin (Test)",
          note: "Dispatched PCR \\ unit (Dehradun)",
          createdAt: "2026-12-25T10:01:00.000Z",
        },
      ],
      breadcrumbs: [
        {
          lat: 30.3165,
          lng: 78.0322,
          battery: 42,
          recordedAt: "2026-12-25T09:59:50.000Z",
        },
      ],
      breadcrumbsTruncated: false,
    };
    const sha = computePacketSha256(packet);
    expect(sha).toMatch(/^[0-9a-f]{64}$/);
    const pdf = generateEvidencePdf({
      disclaimer: "Generated by Safora; not certified evidence.",
      generatedAt: "2026-12-25T10:02:00.000Z",
      sha256Checksum: sha,
      packet,
    });
    const pdfText = pdf.toString("latin1");
    expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
    expect(pdfText).toContain("%%EOF");
    expect(pdfText).toContain(sha.slice(0, 32));
    expect(pdfText).toContain("not certified evidence");

    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 1,
      email: "admin@safora.test",
      role: "admin",
      is_active: true,
      token_version: 0,
    } as any);
    jest.spyOn(SosRepository, "findById").mockResolvedValue({
      id: 77,
      user_id: 2,
      journey_id: null,
      status: "dispatched",
      source: "volume_pattern",
      is_test: false,
      latitude: 30.3165,
      longitude: 78.0322,
      battery_percentage: 42,
      created_at: new Date("2026-12-25T10:00:00.000Z"),
    } as any);
    jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({ rows: [] } as any)
      .mockResolvedValueOnce({ rows: [] } as any)
      .mockResolvedValueOnce({ rows: [] } as any);

    const token = signToken(1, "admin");
    const res = await apiFetch("/api/sos/77/evidence-packet?format=pdf", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/pdf");
    expect(res.headers.get("x-evidence-sha256")).toMatch(/^[0-9a-f]{64}$/);
    expect(res.buf.subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
  });

  it("LOC-4: creates a 9-factor place audit & returns computed overallScore", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 2,
      email: "user@safora.test",
      role: "user",
      is_active: true,
      token_version: 0,
    } as any);
    jest.spyOn(db, "query").mockResolvedValueOnce({
      rows: [
        {
          id: 1,
          user_id: 2,
          latitude: 30.3165,
          longitude: 78.0322,
          lighting: 4,
          openness: 4,
          visibility: 3,
          crowd: 3,
          security: 4,
          walkpath: 3,
          public_transport: 4,
          gender_usage: 3,
          feeling: 4,
          overall_score: 3.56,
          note: "Well-lit bus stop",
          created_at: new Date(),
        },
      ],
    } as any);

    const token = signToken(2, "user");
    const res = await apiFetch("/api/place-audits", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        latitude: 30.3165,
        longitude: 78.0322,
        lighting: 4,
        openness: 4,
        visibility: 3,
        crowd: 3,
        security: 4,
        walkpath: 3,
        publicTransport: 4,
        genderUsage: 3,
        feeling: 4,
        note: "Well-lit bus stop",
      }),
    });
    expect(res.status).toBe(201);
    expect(res.json.audit.overallScore).toBe(3.56);
    expect(res.json.audit.publicTransport).toBe(4);
  });

  it("D8 / D10: visibility & transactional safe-exit endpoints succeed cleanly", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 2,
      email: "user@safora.test",
      role: "user",
      is_active: true,
      token_version: 0,
    } as any);
    const token = signToken(2, "user");

    jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({ rows: [{ id: 10, type: "safe_walk", status: "active" }] } as any)
      .mockResolvedValueOnce({ rows: [{ id: 5, name: "Mom", status: "accepted", priority_tier: 1 }] } as any)
      .mockResolvedValueOnce({ rows: [] } as any)
      .mockResolvedValueOnce({ rows: [{ id: 3, due_at: new Date(), status: "active" }] } as any)
      .mockResolvedValueOnce({ rows: [] } as any);

    const vis = await apiFetch("/api/users/me/visibility", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(vis.status).toBe(200);
    expect(vis.json.visibility.activeJourneys).toHaveLength(1);
    expect(vis.json.visibility.guardiansWhoCanSeeYou).toHaveLength(1);
    expect(vis.json.visibility.activeCheckins).toHaveLength(1);
    expect(vis.json.visibility.activeSosAlerts).toHaveLength(0);

    const mockClient = {
      query: jest.fn().mockResolvedValue({ rows: [], rowCount: 1 }),
      release: jest.fn(),
    };
    jest.spyOn(db, "connect").mockResolvedValueOnce(mockClient as any);

    const exit = await apiFetch("/api/users/me/safe-exit", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(exit.status).toBe(200);
    expect(exit.json.success).toBe(true);
    expect(mockClient.query).toHaveBeenCalledWith("COMMIT");
    expect(mockClient.release).toHaveBeenCalled();
  });

  it("GET /api/health checks DB connectivity (200 ok / 503 degraded)", async () => {
    jest.spyOn(db, "query").mockResolvedValueOnce({ rows: [{ ok: 1 }] } as any);
    const ok = await apiFetch("/api/health");
    expect(ok.status).toBe(200);
    expect(ok.json.db).toBe("connected");

    jest.spyOn(db, "query").mockRejectedValueOnce(new Error("db down"));
    const bad = await apiFetch("/api/health");
    expect(bad.status).toBe(503);
    expect(bad.json.db).toBe("unreachable");
  });
});
