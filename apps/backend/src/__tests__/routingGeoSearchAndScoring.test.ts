import { describe, it, expect, jest, beforeEach } from "@jest/globals";
import {
  computeCategoryRecencyDecay,
  computeTrustScore,
  ReportService,
} from "../services/reportService";
import { ReportRepository } from "../repositories/reportRepository";
import {
  matchCuratedPlaces,
  getMapConfig,
} from "../controllers/geoController";
import {
  encodePolyline,
  decodePolyline,
  scoreRouteAgainstHazards,
  selectBestRoutes,
  buildOfflineFallback,
  computeRealisticEta,
  deduplicateRoutes,
} from "../services/routingService";
import { computeRouteSchema } from "../validation/schemas";
import { JourneyService } from "../services/journeyService";
import { ComputedRoute } from "@safora/shared-types";

describe("V2 Phase 4 — Maps, Search v2, Routing & Hazard Scoring", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  describe("MAP-9 Per-Category Decay & Trust Score", () => {
    it("decays waterlogging in 12h half-life, lighting in 14d, and keeps landslide static", () => {
      expect(computeCategoryRecencyDecay("waterlogging", 12)).toBeCloseTo(0.5, 4);
      expect(computeCategoryRecencyDecay("lighting", 14 * 24)).toBeCloseTo(0.5, 4);
      expect(computeCategoryRecencyDecay("harassment", 72)).toBeCloseTo(0.5, 4);
      expect(computeCategoryRecencyDecay("wildlife", 48)).toBeCloseTo(0.5, 4);
      // Static / until-cleared categories never decay
      expect(computeCategoryRecencyDecay("landslide", 5000)).toBe(1.0);
      expect(computeCategoryRecencyDecay("isolated_area", 5000)).toBe(1.0);
      expect(computeCategoryRecencyDecay("poor_coverage", 5000)).toBe(1.0);
    });

    it("computes reporter trust score clamped to [0.5, 2.0]", () => {
      expect(computeTrustScore(0, 0)).toBe(1.0);
      expect(computeTrustScore(3, 0)).toBeCloseTo(1.3, 2);
      expect(computeTrustScore(25, 0)).toBe(2.0);
      expect(computeTrustScore(0, 10)).toBe(0.5);
    });

    it("links duplicate report within 30m/2h atomically and confirms existing instead of double-counting", async () => {
      const confirmSpy = jest
        .spyOn(ReportRepository, "confirmReport")
        .mockResolvedValueOnce({} as any);
      jest
        .spyOn(ReportRepository, "recomputeUserTrustScore")
        .mockResolvedValueOnce(1.1);
      const createAtomicSpy = jest
        .spyOn(ReportRepository, "createWithDuplicateCheck")
        .mockResolvedValueOnce({
          duplicateParent: { id: 77, user_id: 10 },
          report: {
            id: 78,
            user_id: 20,
            category: "lighting",
            title: "Broken street light",
            severity: 3,
            latitude: 30.3165,
            longitude: 78.0322,
            confirmations_count: 0,
            status: "active",
            duplicate_of: 77,
            created_at: new Date(),
          } as any,
        });

      const created = await ReportService.createReport({
        userId: 20,
        category: "lighting",
        title: "Broken street light",
        severity: 3,
        latitude: 30.3165,
        longitude: 78.0322,
      });

      expect(confirmSpy).toHaveBeenCalledWith(77, 20, "present");
      expect(createAtomicSpy).toHaveBeenCalledTimes(1);
      expect(created.duplicateOf).toBe(77);
    });

    it("recomputes trust score even when moderating a report to resolved", async () => {
      jest.spyOn(ReportRepository, "findById").mockResolvedValueOnce({
        id: 88,
        user_id: 12,
      } as any);
      jest
        .spyOn(ReportRepository, "updateStatus")
        .mockResolvedValueOnce(true);
      const trustSpy = jest
        .spyOn(ReportRepository, "recomputeUserTrustScore")
        .mockResolvedValueOnce(1.2);

      await ReportService.moderateReport(88, "resolved", "Fixed");
      expect(trustSpy).toHaveBeenCalledWith(12);
    });
  });

  describe("MAP-1 Map Config & MAP-3 Curated Dehradun Search", () => {
    it("returns OpenFreeMap remote-configurable light & true dark style URLs with visible attribution", () => {
      const res: any = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
      };
      getMapConfig({} as any, res);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          styleUrl: expect.stringContaining("openfreemap.org/styles/positron"),
          darkStyleUrl: expect.stringContaining("openfreemap.org/styles/dark"),
          attribution: expect.stringContaining("OpenFreeMap"),
        }),
      );
    });

    it("resolves Dehradun aliases, abbreviations & typos with DBUU at true Manduwala coords", () => {
      const ghanta = matchCuratedPlaces("Ghantaghar", 30.3165, 78.0322);
      expect(ghanta[0]?.name).toContain("Clock Tower");

      const isbt = matchCuratedPlaces("ISBT", 30.3165, 78.0322);
      expect(isbt[0]?.name).toContain("ISBT");

      const dbuu = matchCuratedPlaces("DBUU", 30.39, 77.94);
      expect(dbuu[0]?.name).toContain("Dev Bhoomi");
      expect(dbuu[0]?.latitude).toBeCloseTo(30.390455, 4);
      expect(dbuu[0]?.longitude).toBeCloseTo(77.941822, 4);

      const typo = matchCuratedPlaces("ghantagar", 30.3165, 78.0322);
      expect(typo.some((p) => p.name.includes("Clock Tower"))).toBe(true);
    });

    it("does not return Dehradun presets when user is far outside Uttarakhand", () => {
      const results = matchCuratedPlaces("Clock Tower", 19.076, 72.8777); // Mumbai
      expect(results).toHaveLength(0);
    });
  });

  describe("MAP-4 Polyline/Fallback & MAP-6 Safest Route", () => {
    it("encodes and decodes polylines accurately", () => {
      const pts = [
        { latitude: 30.3165, longitude: 78.0322 },
        { latitude: 30.3244, longitude: 78.0416 },
        { latitude: 30.3435, longitude: 77.9994 },
      ];
      const encoded = encodePolyline(pts);
      const decoded = decodePolyline(encoded, 5);
      expect(decoded).toHaveLength(3);
      expect(decoded[1].latitude).toBeCloseTo(30.3244, 4);
      expect(decoded[1].longitude).toBeCloseTo(78.0416, 4);
    });

    it("scores routes passing near active hazards lower than clear routes", () => {
      const coords = [
        { latitude: 30.3165, longitude: 78.0322 },
        { latitude: 30.3175, longitude: 78.0322 },
      ];
      const safe = scoreRouteAgainstHazards(coords, []);
      const risky = scoreRouteAgainstHazards(coords, [
        {
          lat: 30.317,
          lng: 78.0322,
          severity: 5,
          category: "lighting",
          confirmationsCount: 2,
          createdAt: new Date(),
          trustScore: 1.5,
        },
      ]);
      expect(safe.score).toBe(100);
      expect(risky.hazardCount).toBe(1);
      expect(risky.score).toBeLessThan(safe.score);
    });

    it("picks safest route within 1.3x duration and warns if safer exceeds 1.3x", () => {
      const makeRoute = (
        durationS: number,
        risk: number,
        hazardCount: number,
      ): ComputedRoute => ({
        geometry: "",
        coordinates: [],
        distanceM: durationS,
        durationS,
        steps: [],
        safety: { score: Math.max(0, 100 - risk * 10), hazardCount, risk },
        provider: "osrm",
      });

      const ok = selectBestRoutes(
        [makeRoute(600, 10, 2), makeRoute(720, 0, 0)],
        "safest",
      );
      expect(ok.routes[0].label).toBe("safest");
      expect(ok.routes[0].extraSeconds).toBe(120);
      expect(ok.routes[0].hazardsAvoided).toBe(2);
      expect(ok.warning).toBeNull();

      const tooSlow = selectBestRoutes(
        [makeRoute(600, 10, 2), makeRoute(900, 0, 0)], // 1.5x > 1.3x
        "safest",
      );
      expect(tooSlow.routes[0].label).toBe("fastest");
      expect(tooSlow.warning).toContain("+30%");
    });

    it("builds offline fallback with 1.25x winding factor and approximate flag", () => {
      const fallback = buildOfflineFallback({
        from: { lat: 30.3165, lng: 78.0322 },
        to: { lat: 30.3244, lng: 78.0416 },
        mode: "walk",
      });
      expect(fallback.provider).toBe("offline");
      expect(fallback.approximate).toBe(true);
      expect(fallback.distanceM).toBeGreaterThan(1200);
    });

    it("safely stops decodePolyline on truncated input and rejects equal/huge routes", () => {
      const encoded = encodePolyline([
        { latitude: 30.3165, longitude: 78.0322 },
        { latitude: 30.3244, longitude: 78.0416 },
      ]);
      const truncated = decodePolyline(encoded.slice(0, encoded.length - 3), 5);
      expect(truncated.length).toBeLessThanOrEqual(1);

      expect(
        computeRouteSchema.safeParse({
          from: { lat: 30.3165, lng: 78.0322 },
          to: { lat: 30.3165, lng: 78.0322 },
        }).success,
      ).toBe(false);

      expect(
        computeRouteSchema.safeParse({
          from: { lat: 30.3165, lng: 78.0322 },
          to: { lat: 19.076, lng: 72.8777 },
        }).success,
      ).toBe(false);
    });

    it("does not emit false +30% warning when slower route has equal risk", () => {
      const makeRoute = (durationS: number, risk: number, hazardCount: number): ComputedRoute => ({
        geometry: "",
        coordinates: [],
        distanceM: durationS,
        durationS,
        steps: [],
        safety: { score: 70, hazardCount, risk },
        provider: "osrm",
      });

      const res = selectBestRoutes(
        [makeRoute(900, 10, 2), makeRoute(600, 10, 2)],
        "safest",
      );
      expect(res.warning).toBeNull();
      expect(res.routes[0].label).toBe("fastest");
    });

    it("handles bicycle mode separately from motorcycle bike and widens vehicle corridor tolerances", () => {
      expect(
        computeRouteSchema.safeParse({
          from: { lat: 30.3165, lng: 78.0322 },
          to: { lat: 30.3265, lng: 78.0422 },
          mode: "bicycle",
        }).success,
      ).toBe(true);

      const bicycleFallback = buildOfflineFallback({
        from: { lat: 30.3165, lng: 78.0322 },
        to: { lat: 30.3265, lng: 78.0322 },
        mode: "bicycle",
      });
      const bikeFallback = buildOfflineFallback({
        from: { lat: 30.3165, lng: 78.0322 },
        to: { lat: 30.3265, lng: 78.0322 },
        mode: "bike",
      });
      expect(bicycleFallback.durationS).toBeGreaterThan(bikeFallback.durationS);

      expect(JourneyService.getCorridorThresholdForMode("walk")).toBe(150);
      expect(JourneyService.getCorridorThresholdForMode("bicycle")).toBeGreaterThanOrEqual(250);
      expect(JourneyService.getCorridorThresholdForMode("bike")).toBeGreaterThanOrEqual(350);
      expect(JourneyService.getCorridorThresholdForMode("car")).toBeGreaterThanOrEqual(350);
    });

    it("adjusts ETAs for IST rush hours, late-night free-flow, weather delays, and deduplicates near-identical paths", () => {
      // Wednesday 18:00 IST = 12:30 UTC (Heavy evening rush)
      const eveningRush = new Date("2026-12-30T12:30:00.000Z");
      // Thursday 02:00 IST = Wednesday 20:30 UTC (Late-night free-flow)
      const lateNight = new Date("2026-12-30T20:30:00.000Z");
      // Wednesday 15:30 IST = 10:00 UTC (Normal hour)
      const normalHour = new Date("2026-12-30T10:00:00.000Z");

      const carRush = computeRealisticEta(600, "car", "stadia", null, eveningRush);
      const carNight = computeRealisticEta(600, "car", "stadia", null, lateNight);
      const carNormal = computeRealisticEta(600, "car", "stadia", null, normalHour);
      expect(carRush.etaFactors.trafficLabel).toBe("Heavy rush");
      expect(carRush.durationS).toBeGreaterThan(carNormal.durationS);
      expect(carNight.etaFactors.trafficLabel).toBe("Free-flow");
      expect(carNight.durationS).toBeLessThan(carNormal.durationS);

      const bikeFallbackNormal = computeRealisticEta(600, "bike", "osrm", null, normalHour);
      expect(bikeFallbackNormal.durationS).toBeLessThan(carNormal.durationS);

      const stormWeather = {
        gridCell: "30.32,78.03",
        temperatureC: 22,
        precipitationMm: 12,
        windSpeedKmh: 40,
        weatherCode: 95,
        conditionLabel: "Thunderstorm",
        cautionBanner: null,
        waterloggingMultiplier: 1.5,
        attribution: "Open-Meteo",
        fetchedAt: normalHour.toISOString(),
      };
      const carStorm = computeRealisticEta(600, "car", "stadia", stormWeather, normalHour);
      expect(carStorm.etaFactors.weatherLabel).toBe("Storm delay");
      expect(carStorm.durationS).toBeGreaterThan(carNormal.durationS);

      const baseRoute = {
        coordinates: [
          { latitude: 30.31, longitude: 78.03 },
          { latitude: 30.315, longitude: 78.035 },
          { latitude: 30.32, longitude: 78.04 },
          { latitude: 30.325, longitude: 78.045 },
          { latitude: 30.33, longitude: 78.05 },
        ],
        distanceM: 2500,
        durationS: 420,
        steps: [],
        provider: "osrm" as const,
      };
      const dup = {
        ...baseRoute,
        distanceM: 2515,
        durationS: 428,
      };
      const distinct = {
        ...baseRoute,
        coordinates: [
          { latitude: 30.31, longitude: 78.03 },
          { latitude: 30.318, longitude: 78.048 },
          { latitude: 30.325, longitude: 78.052 },
          { latitude: 30.329, longitude: 78.051 },
          { latitude: 30.33, longitude: 78.05 },
        ],
        distanceM: 2850,
        durationS: 490,
      };
      expect(deduplicateRoutes([baseRoute, dup, distinct])).toHaveLength(2);
    });
  });
});
