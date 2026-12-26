import { describe, it, expect, jest, beforeEach } from "@jest/globals";
import { Response, NextFunction } from "express";
import { RetentionService } from "../services/retentionService";
import { ReportRepository } from "../repositories/reportRepository";
import { ReportService } from "../services/reportService";
import { AbuseFlagRepository } from "../repositories/abuseFlagRepository";
import { UserRepository } from "../repositories/userRepository";
import { db } from "../config/database";
import { AppError } from "../errors/AppError";
import {
  AuthenticatedRequest,
  requireAdmin,
  requireStaff,
} from "../middleware/auth";
import {
  createAbuseFlag,
  listAbuseFlags,
  updateAbuseFlag,
} from "../controllers/abuseFlagController";
import abuseFlagRoutes from "../routes/abuseFlagRoutes";

function mockResponse() {
  let statusCode: number | null = null;
  let jsonData: any = null;
  const res: Partial<Response> = {
    status(code: number) {
      statusCode = code;
      return res as Response;
    },
    json(data: any) {
      jsonData = data;
      return res as Response;
    },
  };
  return {
    res: res as Response,
    get statusCode() {
      return statusCode;
    },
    get jsonData() {
      return jsonData;
    },
  };
}

describe("Phase 0 — RetentionService", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    delete process.env.RETENTION_DAYS;
    delete process.env.RETENTION_DRY_RUN;
  });

  it("defaults to dry-run mode and runs SELECT COUNT(*) without deleting", async () => {
    const querySpy = jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({ rows: [{ count: 42 }], rowCount: 1 } as never);

    const result = await RetentionService.purgeExpiredBreadcrumbs();

    expect(querySpy).toHaveBeenCalledTimes(1);
    const [sql, params] = querySpy.mock.calls[0] as unknown as [
      string,
      unknown[],
    ];
    expect(sql).toMatch(/SELECT COUNT/i);
    expect(sql).not.toMatch(/DELETE FROM/i);
    expect(params).toEqual([30]);
    expect(result.dryRun).toBe(true);
    expect(result.retentionDays).toBe(30);
    expect(result.breadcrumbsMatched).toBe(42);
    expect(result.breadcrumbsDeleted).toBe(0);
    expect(typeof result.executedAt).toBe("string");
  });

  it("deletes expired breadcrumbs when dryRun is explicitly false", async () => {
    const querySpy = jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({ rows: [], rowCount: 17 } as never);

    const result = await RetentionService.purgeExpiredBreadcrumbs({
      dryRun: false,
      retentionDays: 14,
    });

    expect(querySpy).toHaveBeenCalledTimes(1);
    const [sql, params] = querySpy.mock.calls[0] as unknown as [
      string,
      unknown[],
    ];
    expect(sql).toMatch(/DELETE FROM journey_breadcrumbs/i);
    expect(params).toEqual([14]);
    expect(result.dryRun).toBe(false);
    expect(result.retentionDays).toBe(14);
    expect(result.breadcrumbsMatched).toBe(17);
    expect(result.breadcrumbsDeleted).toBe(17);
  });

  it("clamps invalid retentionDays to default 30 or minimum 1", async () => {
    jest
      .spyOn(db, "query")
      .mockResolvedValueOnce({ rows: [{ count: 0 }], rowCount: 1 } as never);

    const result = await RetentionService.purgeExpiredBreadcrumbs({
      retentionDays: 0,
      dryRun: true,
    });

    expect(result.retentionDays).toBe(30);
  });
});

describe("Phase 0 — SEC-3 Unique Report Confirmations", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  function createMockClient(queryImpl: (sql: string, params?: any[]) => any) {
    const queries: Array<{ sql: string; params?: any[] }> = [];
    const client = {
      query: jest.fn(async (sql: string, params?: any[]) => {
        queries.push({ sql, params });
        return queryImpl(sql, params);
      }),
      release: jest.fn(),
    };
    jest.spyOn(db, "connect").mockResolvedValueOnce(client as never);
    return { client, queries };
  }

  it("blocks self-confirmation with 403 AppError and rolls back", async () => {
    const { client, queries } = createMockClient(async (sql) => {
      if (sql.includes("SELECT id, user_id, status, duplicate_of FROM reports")) {
        return { rows: [{ id: 10, user_id: 7, status: "active" }] };
      }
      return { rows: [] };
    });

    await expect(
      ReportRepository.confirmReport(10, 7, "present"),
    ).rejects.toMatchObject({
      statusCode: 403,
      message: "You cannot confirm your own hazard report",
    });

    expect(queries.some((q) => q.sql === "ROLLBACK")).toBe(true);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it("throws 409 for non-active report and returns null for missing report", async () => {
    const { client } = createMockClient(async (sql) => {
      if (sql.includes("SELECT id, user_id, status, duplicate_of FROM reports")) {
        return { rows: [{ id: 11, user_id: 1, status: "resolved" }] };
      }
      return { rows: [] };
    });

    await expect(
      ReportRepository.confirmReport(11, 2, "present"),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(client.release).toHaveBeenCalledTimes(1);

    const { client: client2 } = createMockClient(async (sql) => {
      if (sql.includes("SELECT id, user_id, status, duplicate_of FROM reports")) {
        return { rows: [] };
      }
      return { rows: [] };
    });

    const missing = await ReportRepository.confirmReport(999, 2, "present");
    expect(missing).toBeNull();
    expect(client2.release).toHaveBeenCalledTimes(1);
  });

  it("marks alreadyConfirmed=true on duplicate same vote and false when switching vote", async () => {
    createMockClient(async (sql) => {
      if (sql.includes("SELECT id, user_id, status, duplicate_of FROM reports")) {
        return { rows: [{ id: 12, user_id: 1, status: "active" }] };
      }
      if (sql.includes("SELECT vote FROM report_confirmations")) {
        return { rows: [{ vote: "present" }] };
      }
      if (sql.includes("INSERT INTO report_confirmations")) {
        return { rows: [] };
      }
      if (sql.includes("FILTER (WHERE vote = 'present')")) {
        return { rows: [{ present_count: 3, cleared_count: 0 }] };
      }
      if (sql.includes("UPDATE reports")) {
        return {
          rows: [
            {
              id: 12,
              user_id: 1,
              category: "lighting",
              title: "Dark lane",
              severity: 3,
              latitude: 30.31,
              longitude: 78.03,
              confirmations_count: 3,
              status: "active",
              created_at: new Date().toISOString(),
            },
          ],
        };
      }
      return { rows: [] };
    });

    const sameVote = await ReportService.confirmReport(12, 2, "present");
    expect(sameVote.alreadyConfirmed).toBe(true);
    expect(sameVote.confirmationsCount).toBe(3);

    createMockClient(async (sql) => {
      if (sql.includes("SELECT id, user_id, status, duplicate_of FROM reports")) {
        return { rows: [{ id: 12, user_id: 1, status: "active" }] };
      }
      if (sql.includes("SELECT vote FROM report_confirmations")) {
        return { rows: [{ vote: "present" }] };
      }
      if (sql.includes("INSERT INTO report_confirmations")) {
        return { rows: [] };
      }
      if (sql.includes("FILTER (WHERE vote = 'present')")) {
        return { rows: [{ present_count: 2, cleared_count: 1 }] };
      }
      if (sql.includes("UPDATE reports")) {
        return {
          rows: [
            {
              id: 12,
              user_id: 1,
              category: "lighting",
              title: "Dark lane",
              severity: 3,
              latitude: 30.31,
              longitude: 78.03,
              confirmations_count: 2,
              status: "active",
              created_at: new Date().toISOString(),
            },
          ],
        };
      }
      return { rows: [] };
    });

    const switched = await ReportService.confirmReport(12, 2, "cleared");
    expect(switched.alreadyConfirmed).toBe(false);
    expect(switched.vote).toBe("cleared");
    expect(switched.clearedCount).toBe(1);
    expect(switched.autoResolved).toBe(false);
  });

  it("auto-resolves report when cleared votes reach >= 2", async () => {
    const { queries } = createMockClient(async (sql) => {
      if (sql.includes("SELECT id, user_id, status, duplicate_of FROM reports")) {
        return { rows: [{ id: 15, user_id: 1, status: "active" }] };
      }
      if (sql.includes("INSERT INTO report_confirmations")) {
        return { rows: [{ is_new: true }] };
      }
      if (sql.includes("FILTER (WHERE vote = 'present')")) {
        return { rows: [{ present_count: 1, cleared_count: 2 }] };
      }
      if (sql.includes("UPDATE reports")) {
        return {
          rows: [
            {
              id: 15,
              user_id: 1,
              category: "road_hazard",
              title: "Debris cleared",
              severity: 2,
              latitude: 30.31,
              longitude: 78.03,
              confirmations_count: 1,
              status: "resolved",
              created_at: new Date().toISOString(),
            },
          ],
        };
      }
      return { rows: [] };
    });

    const result = await ReportService.confirmReport(15, 9, "cleared");
    expect(result.alreadyConfirmed).toBe(false);
    expect(result.vote).toBe("cleared");
    expect(result.clearedCount).toBe(2);
    expect(result.autoResolved).toBe(true);
    expect(result.report.status).toBe("resolved");

    const updateQuery = queries.find((q) => q.sql.includes("UPDATE reports"));
    expect(updateQuery?.params).toEqual([1, true, 15, "cleared", false, null]);
  });
});

describe("Phase 0 — SEC-10 Abuse Flag Routes & Guards", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  function getRouteStack(method: "post" | "get" | "patch", path: string) {
    const stack = (abuseFlagRoutes as any).stack || [];
    const layer = stack.find(
      (l: any) => l.route && l.route.path === path && l.route.methods?.[method],
    );
    return layer?.route?.stack?.map((s: any) => s.handle) || [];
  }

  it("wires requireStaff on POST / and requireAdmin on GET / and PATCH /:id", () => {
    const postHandles = getRouteStack("post", "/");
    const getHandles = getRouteStack("get", "/");
    const patchHandles = getRouteStack("patch", "/:id");

    expect(postHandles).toContain(requireStaff);
    expect(postHandles).not.toContain(requireAdmin);

    expect(getHandles).toContain(requireAdmin);
    expect(patchHandles).toContain(requireAdmin);
  });

  it("allows moderator to pass POST guard and rejects regular user with 403", () => {
    const modReq = {
      user: { id: 2, email: "mod@safora.safety", role: "moderator" },
    } as AuthenticatedRequest;
    const modMock = mockResponse();
    let modNext = false;
    requireStaff(modReq, modMock.res, () => {
      modNext = true;
    });
    expect(modNext).toBe(true);

    const userReq = {
      user: { id: 3, email: "user@safora.safety", role: "user" },
    } as AuthenticatedRequest;
    const userMock = mockResponse();
    let userNext = false;
    requireStaff(userReq, userMock.res, () => {
      userNext = true;
    });
    expect(userNext).toBe(false);
    expect(userMock.statusCode).toBe(403);
  });

  it("blocks moderator and user from GET/PATCH admin guard with 403", () => {
    for (const role of ["moderator", "user"]) {
      const req = {
        user: { id: 10, email: `${role}@safora.safety`, role },
      } as AuthenticatedRequest;
      const mock = mockResponse();
      let nextCalled = false;
      requireAdmin(req, mock.res, () => {
        nextCalled = true;
      });
      expect(nextCalled).toBe(false);
      expect(mock.statusCode).toBe(403);
    }

    const adminReq = {
      user: { id: 1, email: "admin@safora.safety", role: "admin" },
    } as AuthenticatedRequest;
    const adminMock = mockResponse();
    let adminNext = false;
    requireAdmin(adminReq, adminMock.res, () => {
      adminNext = true;
    });
    expect(adminNext).toBe(true);
  });

  it("creates an abuse flag without suspending the target user", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValueOnce({
      id: 22,
      name: "Suspect User",
      email: "suspect@example.com",
      role: "user",
      is_active: true,
    } as never);
    const updateStatusSpy = jest.spyOn(UserRepository, "updateStatus");
    jest.spyOn(AbuseFlagRepository, "create").mockResolvedValueOnce({
      id: 100,
      flaggedUserId: 22,
      flaggedBy: 5,
      reason: "Repeated fake hazard reports",
      evidenceReportIds: [101, 102],
      status: "open",
      createdAt: new Date().toISOString(),
    });

    const req = {
      user: { id: 5, email: "mod@safora.safety", role: "moderator" },
      body: {
        flaggedUserId: 22,
        reason: "Repeated fake hazard reports",
        evidenceReportIds: [101, 102],
      },
    } as unknown as AuthenticatedRequest;
    const mock = mockResponse();
    const next = jest.fn() as unknown as NextFunction;

    await createAbuseFlag(req, mock.res, next);

    expect(next).not.toHaveBeenCalled();
    expect(mock.statusCode).toBe(201);
    expect(mock.jsonData?.success).toBe(true);
    expect(mock.jsonData?.flag?.status).toBe("open");
    expect(updateStatusSpy).not.toHaveBeenCalled();
  });

  it("prevents flagging self with 400 AppError", async () => {
    const req = {
      user: { id: 5, email: "mod@safora.safety", role: "moderator" },
      body: {
        flaggedUserId: 5,
        reason: "Self flag test reason",
        evidenceReportIds: [],
      },
    } as unknown as AuthenticatedRequest;
    const mock = mockResponse();
    const next = jest.fn();

    await createAbuseFlag(req, mock.res, next);

    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0][0] as AppError;
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(400);
  });

  it("allows admin controller to list and update abuse flags", async () => {
    jest.spyOn(AbuseFlagRepository, "findAll").mockResolvedValueOnce([
      {
        id: 1,
        flaggedUserId: 22,
        reason: "Spamming reports",
        evidenceReportIds: [12],
        status: "open",
        totalOpenFlagsForUser: 2,
        createdAt: new Date().toISOString(),
      },
    ]);
    jest.spyOn(AbuseFlagRepository, "countByStatus").mockResolvedValueOnce({
      open: 1,
      actioned: 2,
      dismissed: 3,
    });

    const listReq = {
      user: { id: 1, email: "admin@safora.safety", role: "admin" },
      query: { status: "open" },
    } as unknown as AuthenticatedRequest;
    const listMock = mockResponse();
    await listAbuseFlags(listReq, listMock.res, jest.fn());
    expect(listMock.statusCode).toBe(200);
    expect(listMock.jsonData?.count).toBe(1);
    expect(listMock.jsonData?.counts).toEqual({ open: 1, actioned: 2, dismissed: 3 });

    jest.spyOn(AbuseFlagRepository, "updateStatus").mockResolvedValueOnce({
      id: 1,
      flaggedUserId: 22,
      reason: "Spamming reports",
      evidenceReportIds: [12],
      status: "actioned",
      reviewedBy: 1,
      reviewedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    });

    const patchReq = {
      user: { id: 1, email: "admin@safora.safety", role: "admin" },
      params: { id: "1" },
      body: { status: "actioned" },
    } as unknown as AuthenticatedRequest;
    const patchMock = mockResponse();
    await updateAbuseFlag(patchReq, patchMock.res, jest.fn());
    expect(patchMock.statusCode).toBe(200);
    expect(patchMock.jsonData?.flag?.status).toBe("actioned");
  });
});
