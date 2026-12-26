import {
  createUserByAdmin,
  listUsers,
  updateUserRole,
} from "../controllers/userController";
import { renderMailTemplate } from "../mail/templates";
import { listMyAbuseFlags } from "../controllers/abuseFlagController";
import { UserRepository } from "../repositories/userRepository";
import { AbuseFlagRepository } from "../repositories/abuseFlagRepository";
import { RefreshTokenService } from "../services/refreshTokenService";
import { MailService } from "../mail/mailService";
import * as journeySocket from "../sockets/journeySocket";
import { db } from "../config/database";

function createMockRes() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

describe("Moderator permissions, PII masking & role downgrade hardening", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("masks email and phone in listUsers for moderator callers", async () => {
    const findSpy = jest.spyOn(UserRepository, "findAll").mockResolvedValueOnce([
      {
        id: 12,
        name: "Asha Rawat",
        email: "asha.rawat@gmail.com",
        phone: "+919876543210",
        role: "user",
        is_active: true,
        created_at: new Date().toISOString(),
      } as any,
    ]);
    const countSpy = jest.spyOn(UserRepository, "countAll").mockResolvedValueOnce(1);

    const res = createMockRes();
    await listUsers(
      { user: { id: 2, email: "mod@safora.app", role: "moderator" }, query: { search: "9876" } } as any,
      res,
    );

    expect(findSpy).toHaveBeenCalledWith(expect.objectContaining({ nameOnlySearch: true }));
    expect(countSpy).toHaveBeenCalledWith(expect.objectContaining({ nameOnlySearch: true }));
    expect(res.status).toHaveBeenCalledWith(200);
    const returned = res.json.mock.calls[0][0].users[0];
    expect(returned.email).toBe("a***@gmail.com");
    expect(returned.phone).toBe("••••••3210");
  });

  it("returns unmasked email and phone in listUsers for admin callers", async () => {
    const findSpy = jest.spyOn(UserRepository, "findAll").mockResolvedValueOnce([
      {
        id: 12,
        name: "Asha Rawat",
        email: "asha.rawat@gmail.com",
        phone: "+919876543210",
        role: "user",
        is_active: true,
        created_at: new Date().toISOString(),
      } as any,
    ]);
    const countSpy = jest.spyOn(UserRepository, "countAll").mockResolvedValueOnce(1);

    const res = createMockRes();
    await listUsers(
      { user: { id: 1, email: "admin@safora.app", role: "admin" }, query: { search: "9876" } } as any,
      res,
    );

    expect(findSpy).toHaveBeenCalledWith(expect.objectContaining({ nameOnlySearch: false }));
    expect(countSpy).toHaveBeenCalledWith(expect.objectContaining({ nameOnlySearch: false }));
    expect(res.status).toHaveBeenCalledWith(200);
    const returned = res.json.mock.calls[0][0].users[0];
    expect(returned.email).toBe("asha.rawat@gmail.com");
    expect(returned.phone).toBe("+919876543210");
  });

  it("bumps token_version, revokes tokens, disconnects sockets, audits, and emails on admin->moderator downgrade", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValueOnce({
      id: 9,
      name: "Former Admin",
      email: "former@safora.app",
      role: "admin",
      is_active: true,
    } as any);
    const updateSpy = jest.spyOn(UserRepository, "updateRole").mockResolvedValueOnce({
      id: 9,
      name: "Former Admin",
      email: "former@safora.app",
      role: "moderator",
      is_active: true,
      created_at: new Date().toISOString(),
    } as any);
    const revokeSpy = jest
      .spyOn(RefreshTokenService, "revokeAllForUser")
      .mockResolvedValueOnce(undefined as any);
    const socketSpy = jest
      .spyOn(journeySocket, "disconnectUserSockets")
      .mockImplementation(() => {});
    const dbSpy = jest.spyOn(db, "query").mockResolvedValueOnce({ rows: [] } as any);
    const mailSpy = jest
      .spyOn(MailService, "enqueue")
      .mockResolvedValueOnce(undefined as any);

    const res = createMockRes();
    await updateUserRole(
      {
        user: { id: 1, email: "admin@safora.app", role: "admin" },
        params: { id: "9" },
        body: { role: "moderator" },
      } as any,
      res,
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(updateSpy).toHaveBeenCalledWith(9, "moderator", true);
    expect(revokeSpy).toHaveBeenCalledWith(9);
    expect(socketSpy).toHaveBeenCalledWith(9);
    expect(dbSpy).toHaveBeenCalled();
    expect(mailSpy).toHaveBeenCalledWith(
      "role-updated",
      "former@safora.app",
      expect.objectContaining({ previousRole: "admin", newRole: "moderator" }),
      2,
    );
  });

  it("listMyAbuseFlags returns only flags submitted by the caller with status counts", async () => {
    const findSpy = jest
      .spyOn(AbuseFlagRepository, "findByFlagger")
      .mockResolvedValueOnce([
        {
          id: 5,
          flaggedUserId: 22,
          flaggedUserName: "Test User",
          flaggedBy: 2,
          reason: "Repeated fake hazards",
          evidenceReportIds: [],
          status: "open",
          createdAt: new Date().toISOString(),
        },
        {
          id: 6,
          flaggedUserId: 23,
          flaggedUserName: "Other User",
          flaggedBy: 2,
          reason: "Spam reports",
          evidenceReportIds: [],
          status: "actioned",
          createdAt: new Date().toISOString(),
        },
      ] as any);

    const res = createMockRes();
    const next = jest.fn();
    await listMyAbuseFlags(
      { user: { id: 2, email: "mod@safora.app", role: "moderator" }, query: {} } as any,
      res,
      next,
    );

    expect(findSpy).toHaveBeenCalledWith(2, undefined);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].counts).toEqual({
      open: 1,
      actioned: 1,
      dismissed: 0,
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("createUserByAdmin creates pre-verified moderator, audits, and queues staff-welcome email with password", async () => {
    jest.spyOn(UserRepository, "findByEmail").mockResolvedValueOnce(null);
    const createSpy = jest
      .spyOn(UserRepository, "createUserByAdmin")
      .mockResolvedValueOnce({
        id: 77,
        name: "Field Mod",
        email: "fieldmod@safora.app",
        role: "moderator",
        is_active: true,
        email_verified_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      } as any);
    const dbSpy = jest.spyOn(db, "query").mockResolvedValueOnce({ rows: [] } as any);
    const mailSpy = jest
      .spyOn(MailService, "enqueue")
      .mockResolvedValueOnce(undefined as any);

    const res = createMockRes();
    await createUserByAdmin(
      {
        user: { id: 1, email: "admin@safora.app", role: "admin" },
        body: {
          name: "Field Mod",
          email: "fieldmod@safora.app",
          password: "TempPassword#123",
          role: "moderator",
        },
      } as any,
      res,
    );

    expect(res.status).toHaveBeenCalledWith(201);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({ email: "fieldmod@safora.app", role: "moderator" }),
    );
    expect(dbSpy).toHaveBeenCalled();
    expect(mailSpy).toHaveBeenCalledWith(
      "staff-welcome",
      "fieldmod@safora.app",
      expect.objectContaining({
        role: "moderator",
        password: "TempPassword#123",
      }),
      1,
    );
  });

  it("renders Safora logo image (not plain S box) and temporary password in staff-welcome template", () => {
    const rendered = renderMailTemplate("staff-welcome", {
      name: "Field Mod",
      email: "fieldmod@safora.app",
      password: "TempPassword#123",
      role: "moderator",
      portalUrl: "https://safora-admin.onrender.com",
    });

    expect(rendered.subject).toContain("MODERATOR");
    expect(rendered.html).toContain("<img ");
    expect(rendered.html).toContain("favicon.png");
    expect(rendered.html).toContain("TempPassword#123");
    expect(rendered.text).toContain("TempPassword#123");
  });
});
