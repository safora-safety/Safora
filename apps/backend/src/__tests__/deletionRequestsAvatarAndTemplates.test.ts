import { describe, it, expect, jest, beforeEach } from "@jest/globals";
import bcrypt from "bcryptjs";
import { renderMailTemplate } from "../mail/templates";
import { MailService } from "../mail/mailService";
import { AccountDeletionService } from "../services/accountDeletionService";
import { CloudinaryService } from "../services/cloudinaryService";
import { db } from "../config/database";
import { MailTemplateName } from "../mail/types";
import { UserModel } from "../models/User";

describe("Deletion requests, profile avatar & upgraded email templates", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  describe("upgraded email templates", () => {
    const newTemplates: Array<{ name: MailTemplateName; vars: Record<string, unknown> }> = [
      { name: "welcome", vars: { name: "Aditi <script>x</script>" } },
      { name: "guardian-accepted", vars: { name: "Aditi", guardianName: "Mom", acceptedAt: "2026-12-26T05:00:00Z" } },
      { name: "guardian-declined", vars: { name: "Aditi", guardianName: "Alex", action: "revoked" } },
      { name: "account-deletion-requested", vars: { name: "Aditi", scheduledFor: "2027-01-02T05:00:00Z", graceDays: 7, reason: "Taking a break" } },
      { name: "account-deletion-cancelled", vars: { name: "Aditi", rejectedByAdmin: true, note: "Verified active" } },
      { name: "account-suspended", vars: { name: "Aditi", reason: "Abuse report", changedAt: "2026-12-26T05:00:00Z" } },
      { name: "account-reactivated", vars: { name: "Aditi", changedAt: "2026-12-26T05:00:00Z" } },
      { name: "sos-escalation-notice", vars: { name: "Mom", walkerName: "Aditi", tier: 2, reason: "Overdue walk", locationText: "30.31, 78.03", mapUrl: "https://maps.google.com/?q=30.31,78.03" } },
      { name: "new-device-login", vars: { name: "Aditi", deviceHint: "Pixel 9", locationHint: "Dehradun", loggedInAt: "2026-12-26T05:00:00Z" } },
    ];

    it.each(newTemplates)("renders $name safely with 112 disclaimer and responsive header", ({ name, vars }) => {
      const rendered = renderMailTemplate(name, vars);
      expect(rendered.subject.length).toBeGreaterThan(5);
      expect(rendered.text).toContain("112");
      expect(rendered.html).toContain("112");
      expect(rendered.html).toContain("SAFORA");
      expect(rendered.html).not.toContain("<script>");
    });
  });

  describe("UserModel.fromRow", () => {
    it("exposes avatarUrl and deletion fields without exposing avatar_public_id", () => {
      const entity = UserModel.fromRow({
        id: 1,
        name: "Test",
        email: "t@example.com",
        role: "user",
        avatar_url: "https://res.cloudinary.com/demo/image/upload/v1/safora/avatars/u1.jpg",
        avatar_public_id: "safora/avatars/u1",
        deletion_status: "pending_review",
        deletion_requested_at: "2026-12-26T00:00:00.000Z",
        deletion_scheduled_for: "2027-01-02T00:00:00.000Z",
        created_at: "2026-01-01T00:00:00.000Z",
      });
      expect(entity.avatarUrl).toContain("safora/avatars/u1.jpg");
      expect(entity.deletionStatus).toBe("pending_review");
      expect(entity.deletionScheduledFor).toBe("2027-01-02T00:00:00.000Z");
      expect((entity as any).avatar_public_id).toBeUndefined();
      expect((entity as any).avatarPublicId).toBeUndefined();
    });
  });

  describe("AccountDeletionService 7-day request workflow", () => {
    it("requestDeletion verifies password, schedules +7 days, and enqueues email", async () => {
      const hash = await bcrypt.hash("secret123", 4);
      const scheduled = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const querySpy = jest.spyOn(db, "query") as jest.MockedFunction<any>;
      querySpy
        .mockResolvedValueOnce({
          rows: [
            {
              id: 42,
              name: "Riya",
              email: "riya@example.com",
              password: hash,
              role: "user",
              is_active: true,
              email_bounced_at: null,
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [{ deletion_scheduled_for: scheduled }],
        });
      const mailSpy = jest
        .spyOn(MailService, "enqueue")
        .mockResolvedValue({ id: 1, status: "queued" });

      const result = await AccountDeletionService.requestDeletion(42, {
        password: "secret123",
        reason: "No longer needed",
      });
      expect(result.status).toBe("pending_review");
      expect(result.graceDays).toBe(7);
      expect(result.scheduledFor).toBe(scheduled.toISOString());
      expect(mailSpy).toHaveBeenCalledWith(
        "account-deletion-requested",
        "riya@example.com",
        expect.objectContaining({ name: "Riya", graceDays: 7 }),
        2,
      );
    });

    it("requestDeletion blocks deleting the last active admin", async () => {
      const hash = await bcrypt.hash("adminpass", 4);
      const querySpy = jest.spyOn(db, "query") as jest.MockedFunction<any>;
      querySpy
        .mockResolvedValueOnce({
          rows: [
            {
              id: 1,
              name: "Sole Admin",
              email: "admin@example.com",
              password: hash,
              role: "admin",
              is_active: true,
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [{ id: 1 }],
        });

      await expect(
        AccountDeletionService.requestDeletion(1, { password: "adminpass" }),
      ).rejects.toMatchObject({ statusCode: 409 });
    });

    it("cancelDeletionRequest clears pending state and enqueues email", async () => {
      const querySpy = jest.spyOn(db, "query") as jest.MockedFunction<any>;
      querySpy.mockResolvedValueOnce({
        rows: [
          {
            id: 42,
            name: "Riya",
            email: "riya@example.com",
            email_bounced_at: null,
          },
        ],
      });
      const mailSpy = jest
        .spyOn(MailService, "enqueue")
        .mockResolvedValue({ id: 2, status: "queued" });

      const res = await AccountDeletionService.cancelDeletionRequest(42);
      expect(res.status).toBe("cancelled");
      expect(mailSpy).toHaveBeenCalledWith(
        "account-deletion-cancelled",
        "riya@example.com",
        expect.objectContaining({ name: "Riya", rejectedByAdmin: false }),
        2,
      );
    });

    it("deleteAccount with adminApproved=true skips password and deletes avatar", async () => {
      const querySpy = jest.spyOn(db, "query") as jest.MockedFunction<any>;
      querySpy
        .mockResolvedValueOnce({
          rows: [
            {
              id: 42,
              name: "Riya",
              email: "riya@example.com",
              password: "hashed-password",
              role: "user",
              is_active: true,
              email_bounced_at: null,
              avatar_public_id: "safora/avatars/u42-abc",
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [] }) // active journeys
        .mockResolvedValueOnce({ rows: [] }) // active check-ins
        .mockResolvedValueOnce({ rows: [] }) // open sos alerts
        .mockResolvedValueOnce({ rows: [] }) // sos audio
        .mockResolvedValueOnce({ rows: [] }) // notif audio
        .mockResolvedValueOnce({ rows: [] }); // chat media

      const clientQuery = jest.fn<any>().mockResolvedValue({ rowCount: 1, rows: [] });
      jest.spyOn(db, "connect").mockResolvedValue({
        query: clientQuery,
        release: jest.fn(),
      } as any);

      const avatarSpy = jest
        .spyOn(CloudinaryService, "deleteAvatar")
        .mockResolvedValue(true);
      const mailSpy = jest
        .spyOn(MailService, "enqueue")
        .mockResolvedValue({ id: 3, status: "queued" });

      const res = await AccountDeletionService.deleteAccount(42, {
        adminApproved: true,
      });
      expect(res.avatarDeleted).toBe(true);
      expect(avatarSpy).toHaveBeenCalledWith("safora/avatars/u42-abc");
      const notifAudioQuery = querySpy.mock.calls.find((c: any[]) =>
        String(c[0]).includes("FROM notifications"),
      );
      expect(String(notifAudioQuery?.[0] || "")).toContain(
        "WHERE sender_id = $1 AND audio_url IS NOT NULL",
      );
      expect(String(notifAudioQuery?.[0] || "")).not.toContain("user_id = $1");
      expect(mailSpy).toHaveBeenCalledWith(
        "account-deleted",
        "riya@example.com",
        expect.objectContaining({ name: "Riya" }),
        3,
        { skipBounceCheck: true },
      );
    });

    it("listDeletionRequests returns pending rows without password hash", async () => {
      const soon = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
      jest.spyOn(db, "query").mockResolvedValueOnce({
        rows: [
          {
            id: 42,
            name: "Riya",
            email: "riya@example.com",
            phone: null,
            role: "user",
            auth_provider: "local",
            avatar_url: null,
            deletion_requested_at: "2026-12-22T00:00:00.000Z",
            deletion_scheduled_for: soon,
            deletion_reason: "Moving away",
            deletion_status: "pending_review",
          },
        ],
      } as any);

      const rows = await AccountDeletionService.listDeletionRequests();
      expect(rows).toHaveLength(1);
      expect(rows[0].daysRemaining).toBeGreaterThanOrEqual(2);
      expect((rows[0] as any).password).toBeUndefined();
      expect((rows[0] as any).avatar_public_id).toBeUndefined();
    });
  });

  describe("CloudinaryService.uploadAvatar", () => {
    it("rejects files over 1 MB and invalid magic bytes", async () => {
      await expect(
        CloudinaryService.uploadAvatar(Buffer.alloc(1024 * 1024 + 1), 1, "image/png"),
      ).rejects.toMatchObject({ statusCode: 400 });

      await expect(
        CloudinaryService.uploadAvatar(
          Buffer.from("not-really-a-jpeg-file"),
          1,
          "image/jpeg",
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });
});
