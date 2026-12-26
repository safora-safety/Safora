import { describe, it, expect, jest, beforeEach } from "@jest/globals";
import {
  GuardianInviteService,
  generateInviteToken,
  hashInviteToken,
} from "../services/guardianInviteService";
import { SosService } from "../services/sosService";
import { SosRepository } from "../repositories/sosRepository";
import { UserRepository } from "../repositories/userRepository";
import { renderMailTemplate } from "../mail/templates";
import { db } from "../config/database";
import { AppError } from "../errors/AppError";

describe("V2 Phase 2 — Verified Guardian Handshake (ACC-5)", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it("generates high-entropy invite tokens and hashes deterministically", () => {
    const t1 = generateInviteToken();
    const t2 = generateInviteToken();
    expect(t1.length).toBeGreaterThanOrEqual(24);
    expect(t1).not.toBe(t2);
    expect(hashInviteToken(t1)).toHaveLength(64);
    expect(hashInviteToken(t1)).toBe(hashInviteToken(`  ${t1}  `));
  });

  it("renders guardian-invite template with escaped content, block notice, and 112 disclaimer", () => {
    const tpl = renderMailTemplate("guardian-invite", {
      name: "Parent <script>",
      wardName: "Aditi",
      inviteToken: "test-invite-token-sample",
    });
    expect(tpl.subject).toContain("Aditi");
    expect(tpl.html).not.toContain("<script>");
    expect(tpl.html).toContain("&lt;script&gt;");
    expect(tpl.text).toContain("test-invite-token-sample");
    expect(tpl.text).toContain("I don't know this person");
    expect(tpl.text).toContain("112");
  });

  it("rejects accepting a guardian request if guardian email is NOT verified", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 20,
      name: "Unverified User",
      email: "unv@example.com",
      role: "user",
      is_active: true,
      email_verified_at: null,
      created_at: new Date(),
    } as any);

    await expect(
      SosService.respondToGuardianRequest(1, 20, "accept"),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("rejects accepting an invite token if guardian email is NOT verified", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 20,
      name: "Unverified User",
      email: "unv@example.com",
      role: "user",
      is_active: true,
      email_verified_at: null,
      created_at: new Date(),
    } as any);

    await expect(
      GuardianInviteService.acceptInviteByToken("a".repeat(32), 20),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("rejects test drill to pending guardian (does NOT leak app push before acceptance)", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 10,
      name: "Walker",
      email: "walker@example.com",
      role: "user",
      is_active: true,
      created_at: new Date(),
    } as any);
    jest.spyOn(SosRepository, "findContactsByUserId").mockResolvedValue([
      {
        id: 5,
        user_id: 10,
        name: "Guardian",
        phone: "+919876543210",
        email: "g@example.com",
        status: "pending",
        guardian_user_id: 20,
        created_at: new Date(),
      },
    ]);
    const notifSpy = jest.spyOn(SosRepository, "createNotification");

    const res = await SosService.testGuardianAlert(10, { contactId: 5 });
    expect(res.success).toBe(true);
    expect(res.deliveredToApp).toBe(false);
    expect(notifSpy).not.toHaveBeenCalled();
  });

  it("rejects test drill to revoked guardian with 400", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 10,
      name: "Walker",
      email: "walker@example.com",
      role: "user",
      is_active: true,
      created_at: new Date(),
    } as any);
    jest.spyOn(SosRepository, "findContactsByUserId").mockResolvedValue([
      {
        id: 6,
        user_id: 10,
        name: "Old Guardian",
        phone: "+919876543210",
        status: "revoked",
        guardian_user_id: 20,
        created_at: new Date(),
      },
    ]);

    await expect(
      SosService.testGuardianAlert(10, { contactId: 6 }),
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      SosService.testGuardianAlert(10, { contactId: 6 }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("enforces 10-minute resend cooldown on guardian invitations", async () => {
    const querySpy = jest.spyOn(db, "query") as jest.MockedFunction<any>;
    querySpy
      .mockResolvedValueOnce({
        rows: [
          {
            id: 7,
            user_id: 10,
            name: "Mom",
            email: "mom@example.com",
            status: "pending",
            guardian_user_id: null,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ created_at: new Date(Date.now() - 60_000) }],
      });

    await expect(
      GuardianInviteService.resendInvite(10, 7),
    ).rejects.toMatchObject({ statusCode: 429 });
  });

  it("accepts valid invite token when verified guardian email matches", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 20,
      name: "Mom",
      email: "mom@example.com",
      role: "user",
      is_active: true,
      email_verified_at: new Date(),
      created_at: new Date(),
    } as any);

    const clientQuery = jest.fn<any>();
    const client = { query: clientQuery, release: jest.fn() };
    jest.spyOn(db, "connect").mockResolvedValue(client as any);

    clientQuery
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({
        rows: [
          {
            invite_id: "inv-1",
            contact_id: 5,
            expires_at: new Date(Date.now() + 86400_000),
            used_at: null,
            ward_user_id: 10,
            contact_email: "mom@example.com",
            contact_status: "pending",
            guardian_user_id: 20,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // guardian_blocks check
      .mockResolvedValueOnce({}) // mark invites used
      .mockResolvedValueOnce({
        rows: [{ id: 5, user_id: 10, guardian_user_id: 20, status: "accepted" }],
      })
      .mockResolvedValueOnce({}); // COMMIT

    const accepted = await GuardianInviteService.acceptInviteByToken(
      "t".repeat(32),
      20,
    );
    expect(accepted.status).toBe("accepted");
  });

  it("rejects invite token when verified email does NOT match contact email", async () => {
    jest.spyOn(UserRepository, "findById").mockResolvedValue({
      id: 99,
      name: "Stranger",
      email: "stranger@example.com",
      role: "user",
      is_active: true,
      email_verified_at: new Date(),
      created_at: new Date(),
    } as any);

    const clientQuery = jest.fn<any>();
    const client = { query: clientQuery, release: jest.fn() };
    jest.spyOn(db, "connect").mockResolvedValue(client as any);

    clientQuery
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({
        rows: [
          {
            invite_id: "inv-2",
            contact_id: 5,
            expires_at: new Date(Date.now() + 86400_000),
            used_at: null,
            ward_user_id: 10,
            contact_email: "mom@example.com",
            contact_status: "pending",
            guardian_user_id: null,
          },
        ],
      })
      .mockResolvedValueOnce({}); // ROLLBACK

    await expect(
      GuardianInviteService.acceptInviteByToken("x".repeat(32), 99),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
