import http from "http";
import { ReportModel, ReportRow } from "../models/Report";
import { ReportRepository } from "../repositories/reportRepository";
import { ReportService } from "../services/reportService";
import { FirebaseService } from "../services/firebaseService";
import {
  parseSachetRssItems,
  WeatherService,
} from "../services/weatherService";
import { createReportSchema } from "../validation/schemas";
import { db } from "../config/database";
import app from "../app";

const realFetch = global.fetch;

describe("M1 — Optional per-report showReporterName (anonymous by default)", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const baseRow = (overrides: Partial<ReportRow> = {}): ReportRow => ({
    id: 101,
    user_id: 42,
    reporter_name: "Ananya Verma",
    reporter_email: "ananya.verma@example.com",
    category: "lighting",
    title: "Streetlight out near Rajpur Road",
    description: "Dark stretch near bus stop",
    severity: 3,
    latitude: 30.3165,
    longitude: 78.0322,
    confirmations_count: 1,
    status: "active",
    created_at: new Date("2026-12-20T12:00:00Z"),
    ...overrides,
  });

  it("defaults showReporterName to false in createReportSchema", () => {
    const parsed = createReportSchema.parse({
      category: "lighting",
      title: "Dark lane near gate",
      severity: 3,
      latitude: 30.3165,
      longitude: 78.0322,
    });
    expect(parsed.showReporterName).toBe(false);

    const optIn = createReportSchema.parse({
      category: "lighting",
      title: "Dark lane near gate",
      severity: 3,
      latitude: 30.3165,
      longitude: 78.0322,
      showReporterName: true,
    });
    expect(optIn.showReporterName).toBe(true);
  });

  it("strips all identity fields by default in ReportModel.toPublic()", () => {
    const entity = ReportModel.fromRow(baseRow());
    const pub = ReportModel.toPublic(entity) as any;

    expect(entity.showReporterName).toBe(false);
    expect(entity.reporterDisplay).toBeNull();
    expect(pub.userId).toBeUndefined();
    expect(pub.reporterName).toBeUndefined();
    expect(pub.reporterEmail).toBeUndefined();
    expect(pub.reporterDisplay).toBeUndefined();
    expect("userId" in pub).toBe(false);
    expect("reporterName" in pub).toBe(false);
    expect("reporterEmail" in pub).toBe(false);
  });

  it("exposes first name only when showReporterName is true on non-harassment reports", () => {
    const entity = ReportModel.fromRow(
      baseRow({ show_reporter_name: true, reporter_name: "Ananya Verma" }),
    );
    const pub = ReportModel.toPublic(entity) as any;

    expect(pub.reporterDisplay).toBe("Ananya");
    expect(pub.userId).toBeUndefined();
    expect(pub.reporterName).toBeUndefined();
    expect(pub.reporterEmail).toBeUndefined();
    expect(JSON.stringify(pub)).not.toContain("Verma");
    expect(JSON.stringify(pub)).not.toContain("ananya.verma@example.com");
  });

  it("forces anonymity for harassment even when showReporterName is true", async () => {
    const entity = ReportModel.fromRow(
      baseRow({
        category: "harassment",
        show_reporter_name: true,
        reporter_name: "Ananya Verma",
      }),
    );
    const pub = ReportModel.toPublic(entity) as any;
    expect(entity.showReporterName).toBe(false);
    expect(entity.reporterDisplay).toBeNull();
    expect(pub.reporterDisplay).toBeUndefined();
    expect(pub.userId).toBeUndefined();
    expect(pub.reporterName).toBeUndefined();
    expect(pub.reporterEmail).toBeUndefined();

    // Direct call with forged object also stays anonymous
    const forgedPub = ReportModel.toPublic({
      ...entity,
      category: "harassment",
      showReporterName: true,
      reporterName: "Ananya Verma",
      reporterDisplay: "Ananya",
    }) as any;
    expect(forgedPub.reporterDisplay).toBeUndefined();

    // ReportService forces false before persisting
    const repoSpy = jest
      .spyOn(ReportRepository, "createWithDuplicateCheck")
      .mockResolvedValueOnce({
        duplicateParent: null,
        report: baseRow({ category: "harassment", show_reporter_name: false }),
      });
    jest
      .spyOn(FirebaseService, "sendTopicAlert")
      .mockResolvedValueOnce({ skipped: true });

    await ReportService.createReport({
      userId: 42,
      category: "harassment",
      title: "Suspicious activity near lane",
      severity: 5,
      latitude: 30.3165,
      longitude: 78.0322,
      showReporterName: true,
    });

    expect(repoSpy).toHaveBeenCalledTimes(1);
    expect(repoSpy.mock.calls[0][0].showReporterName).toBe(false);
  });

  it("never leaks email or phone strings via reporterDisplay", () => {
    const emailName = ReportModel.toPublic(
      ReportModel.fromRow(
        baseRow({
          show_reporter_name: true,
          reporter_name: "ananya@example.com",
        }),
      ),
    ) as any;
    expect(emailName.reporterDisplay).toBeUndefined();

    const phoneName = ReportModel.toPublic(
      ReportModel.fromRow(
        baseRow({
          show_reporter_name: true,
          reporter_name: "+919876543210",
        }),
      ),
    ) as any;
    expect(phoneName.reporterDisplay).toBeUndefined();
  });
});

describe("M8 — NDMA Sachet CAP/RSS Poller & Advisory FCM Topic Push", () => {
  const prevSecret = process.env.INTERNAL_TICK_SECRET;
  let server: http.Server;
  let baseUrl: string;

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
    process.env.INTERNAL_TICK_SECRET = "test-internal-secret-m8";
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (prevSecret === undefined) delete process.env.INTERNAL_TICK_SECRET;
    else process.env.INTERNAL_TICK_SECRET = prevSecret;
  });

  it("parseSachetRssItems filters Uttarakhand alerts and ignores unrelated states", () => {
    const nowRss = new Date().toUTCString();
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <item>
          <guid isPermaLink="false">sachet-uk-1</guid>
          <title><![CDATA[Orange Alert: Heavy Rain in Dehradun &amp; Rishikesh]]></title>
          <description><![CDATA[<p>Likely heavy rain in Dehradun district.</p>]]></description>
          <pubDate>${nowRss}</pubDate>
        </item>
        <item>
          <link>https://sachet.ndma.gov.in/alerts/mh-99</link>
          <title>Heavy Rain Alert in Mumbai, Maharashtra</title>
          <description>Coastal flooding expected in Mumbai suburbs.</description>
          <pubDate>${nowRss}</pubDate>
        </item>
        <item>
          <link>https://sachet.ndma.gov.in/alerts/uk-2</link>
          <title>Thunderstorm warning</title>
          <description>Isolated lightning over Udham Singh Nagar and Chamoli.</description>
          <pubDate>${nowRss}</pubDate>
        </item>
        <item>
          <title>Dehradun alert missing id</title>
          <description>Should be skipped because no guid or link.</description>
        </item>
      </channel></rss>`;

    const items = parseSachetRssItems(xml);
    expect(items).toHaveLength(2);
    expect(items[0].externalId).toBe("sachet-uk-1");
    expect(items[0].title).toBe("Orange Alert: Heavy Rain in Dehradun & Rishikesh");
    expect(items[0].description).toBe("Likely heavy rain in Dehradun district.");
    expect(items[1].externalId).toBe("https://sachet.ndma.gov.in/alerts/uk-2");
  });

  it("pollSachetAlerts inserts new advisories, deduplicates, and sends FCM topic push", async () => {
    const nowRss = new Date().toUTCString();
    const xml = `<rss><channel>
      <item>
        <guid>uk-cap-1</guid>
        <title>Heavy rain and landslide warning in Chamoli</title>
        <description>Avoid steep slopes in Chamoli, Uttarakhand.</description>
        <pubDate>${nowRss}</pubDate>
      </item>
      <item>
        <guid>kl-cap-2</guid>
        <title>Coastal alert in Kochi, Kerala</title>
        <description>High waves expected.</description>
        <pubDate>${nowRss}</pubDate>
      </item>
    </channel></rss>`;

    jest.spyOn(global, "fetch").mockResolvedValueOnce({
      ok: true,
      text: async () => xml,
    } as any);
    const dbSpy = jest.spyOn(db, "query").mockResolvedValueOnce({
      rows: [{ id: 55 }],
      rowCount: 1,
    } as any);
    const topicSpy = jest
      .spyOn(FirebaseService, "sendTopicAlert")
      .mockResolvedValueOnce({ messageId: "msg-1" });

    const result = await WeatherService.pollSachetAlerts(
      "https://example.test/rss.xml",
    );
    expect(result).toEqual({ checked: 2, inserted: 1, available: true });
    expect(dbSpy).toHaveBeenCalledTimes(1);
    expect(topicSpy).toHaveBeenCalledWith(
      "advisory-uttarakhand",
      expect.objectContaining({
        title: "NDMA Sachet Advisory",
        body: "Heavy rain and landslide warning in Chamoli",
        data: expect.objectContaining({
          source: "sachet",
          advisoryId: "55",
          severity: "severe",
        }),
      }),
    );

    // Deduplicated re-poll does not send a second FCM push
    jest.spyOn(global, "fetch").mockResolvedValueOnce({
      ok: true,
      text: async () => xml,
    } as any);
    jest.spyOn(db, "query").mockResolvedValueOnce({
      rows: [],
      rowCount: 0,
    } as any);
    const dedup = await WeatherService.pollSachetAlerts(
      "https://example.test/rss.xml",
    );
    expect(dedup).toEqual({ checked: 2, inserted: 0, available: true });
    expect(topicSpy).toHaveBeenCalledTimes(1);
  });

  it("pollSachetAlerts soft-fails cleanly on HTTP error or network timeout", async () => {
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});

    jest.spyOn(global, "fetch").mockResolvedValueOnce({
      ok: false,
      status: 403,
    } as any);
    expect(
      await WeatherService.pollSachetAlerts("https://example.test/blocked.xml"),
    ).toEqual({ checked: 0, inserted: 0, available: false });

    jest
      .spyOn(global, "fetch")
      .mockRejectedValueOnce(new Error("AbortError: timeout"));
    expect(
      await WeatherService.pollSachetAlerts("https://example.test/timeout.xml"),
    ).toEqual({ checked: 0, inserted: 0, available: false });

    warnSpy.mockRestore();
  });

  it("pollUsgsEarthquakes sends FCM topic push only for mag >= 4.0", async () => {
    jest.spyOn(global, "fetch").mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        features: [
          {
            id: "us-m37",
            properties: { mag: 3.7, place: "Near Tehri", time: Date.now() },
            geometry: { coordinates: [78.4, 30.38, 10] },
          },
          {
            id: "us-m44",
            properties: { mag: 4.4, place: "Near Rudraprayag", time: Date.now() },
            geometry: { coordinates: [78.98, 30.28, 10] },
          },
        ],
      }),
    } as any);
    jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: [{ id: 2 }], rowCount: 1 } as any);
    const topicSpy = jest
      .spyOn(FirebaseService, "sendTopicAlert")
      .mockResolvedValue({ messageId: "msg-eq" });

    const res = await WeatherService.pollUsgsEarthquakes();
    expect(res).toEqual({ checked: 2, inserted: 2 });
    expect(topicSpy).toHaveBeenCalledTimes(1);
    expect(topicSpy).toHaveBeenCalledWith(
      "advisory-uttarakhand",
      expect.objectContaining({
        title: "Earthquake Advisory (M4.4)",
        data: expect.objectContaining({ source: "usgs", advisoryId: "2" }),
      }),
    );
  });

  it("POST /api/internal/sachet-check enforces internal secret", async () => {
    const unauth = await realFetch(`${baseUrl}/api/internal/sachet-check`, {
      method: "POST",
    });
    expect(unauth.status).toBe(401);

    jest.spyOn(WeatherService, "pollSachetAlerts").mockResolvedValueOnce({
      checked: 3,
      inserted: 1,
      available: true,
    });

    const ok = await realFetch(`${baseUrl}/api/internal/sachet-check`, {
      method: "POST",
      headers: { "X-Internal-Secret": "test-internal-secret-m8" },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      success: true,
      checked: 3,
      inserted: 1,
      available: true,
    });
  });
});
