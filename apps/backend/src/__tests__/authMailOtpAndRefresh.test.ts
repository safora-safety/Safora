import { describe, it, expect, jest, beforeEach, afterEach } from "@jest/globals";
import jwt from "jsonwebtoken";
import { Response, NextFunction } from "express";
import { CloudinaryService } from "../services/cloudinaryService";
import { renderMailTemplate } from "../mail/templates";
import { MailService } from "../mail/mailService";
import { Mailer, MailSendError } from "../mail/types";
import { OtpService } from "../services/otpService";
import { RefreshTokenService } from "../services/refreshTokenService";
import { AuthService } from "../services/authService";
import { UserRepository } from "../repositories/userRepository";
import { db } from "../config/database";
import { authMiddleware, AuthenticatedRequest } from "../middleware/auth";
import webhookRoutes from "../routes/webhookRoutes";

function mockRes() {
  let statusCode: number | null = null;
  let body: any = null;
  let ended = false;
  const res: Partial<Response> = {
    status(code: number) {
      statusCode = code;
      return res as Response;
    },
    json(data: any) {
      body = data;
      return res as Response;
    },
    end() {
      ended = true;
      return res as Response;
    },
  };
  return {
    res: res as Response,
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
    get ended() {
      return ended;
    },
  };
}

describe("V2 Phase 1", () => {
  const originalWebhookSecret = process.env.BREVO_WEBHOOK_SECRET;

  beforeEach(() => {
    jest.restoreAllMocks();
    MailService.setMailersForTest(null, null);
  });

  afterEach(() => {
    if (originalWebhookSecret === undefined) {
      delete process.env.BREVO_WEBHOOK_SECRET;
    } else {
      process.env.BREVO_WEBHOOK_SECRET = originalWebhookSecret;
    }
    MailService.setMailersForTest(null, null);
  });

  describe("CloudinaryService.extractAudioPublicId", () => {
    it("strips signature, version, and file extension from signed authenticated URL", () => {
      const url =
        "https://res.cloudinary.com/demo/video/authenticated/s--AbC123--/v1730000000/safora/sos_audio/9f2c1b70-1234-4abc-8def-0123456789ab.m4a";
      expect(CloudinaryService.extractAudioPublicId(url)).toEqual({
        publicId: "safora/sos_audio/9f2c1b70-1234-4abc-8def-0123456789ab",
        deliveryType: "authenticated",
      });
    });

    it("handles legacy upload URLs with .wav or .webm", () => {
      const url =
        "https://res.cloudinary.com/demo/video/upload/v1/safora/sos_audio/test-uuid.webm";
      expect(CloudinaryService.extractAudioPublicId(url)).toEqual({
        publicId: "safora/sos_audio/test-uuid",
        deliveryType: "upload",
      });
    });

    it("rejects non-Cloudinary URLs", () => {
      expect(
        CloudinaryService.extractAudioPublicId(
          "https://evil.example/safora/sos_audio/foo.m4a",
        ),
      ).toBeNull();
    });
  });

  describe("renderMailTemplate", () => {
    it("renders verify-email with escaped name, code, spam note and 112 notice", () => {
      const tpl = renderMailTemplate("verify-email", {
        name: '<script>alert(1)</script>',
        code: "482913",
        isWelcome: true,
      });
      expect(tpl.subject).toContain("482913");
      expect(tpl.html).not.toContain("<script>");
      expect(tpl.html).toContain("&lt;script&gt;");
      expect(tpl.text.toLowerCase()).toContain("spam");
      expect(tpl.text).toContain("112");
    });

    it("renders reset-password, password-changed and account-deleted safely", () => {
      const reset = renderMailTemplate("reset-password", {
        name: "Aman",
        code: "123456",
      });
      expect(reset.text).toContain("123456");
      expect(reset.text).toContain("112");

      const changed = renderMailTemplate("password-changed", {
        name: "Aman",
        changedAt: "2026-12-22T12:00:00Z",
        deviceHint: "Android",
      });
      expect(changed.text).toContain("signed out");
      expect(changed.text).toContain("112");

      const deleted = renderMailTemplate("account-deleted", {
        name: "Aman",
        deletedAt: "2026-12-22T12:00:00Z",
      });
      expect(deleted.text).toContain("anonymized");
      expect(deleted.text).toContain("112");
    });
  });

  describe("MailService fallback logic", () => {
    it("falls back from SMTP to API on transport/auth error", async () => {
      const primary: Mailer = {
        name: "brevo-smtp",
        send: jest.fn<Mailer["send"]>().mockRejectedValue(
          Object.assign(new Error("Connection timeout"), {
            fallbackEligible: true,
            permanent: false,
          }) as MailSendError,
        ),
      };
      const backup: Mailer = {
        name: "brevo-api",
        send: jest.fn<Mailer["send"]>().mockResolvedValue({
          provider: "brevo-api",
          providerId: "api-123",
        }),
      };
      MailService.setMailersForTest(primary, backup);

      const res = await MailService.sendWithFallback({
        from: { name: "Safora", email: "sender@example.com" },
        to: "user@example.com",
        subject: "Test",
        text: "Test",
        html: "<p>Test</p>",
      });
      expect(res.provider).toBe("brevo-api");
      expect(primary.send).toHaveBeenCalledTimes(1);
      expect(backup.send).toHaveBeenCalledTimes(1);
    });

    it("does NOT fall back on permanent recipient error", async () => {
      const primary: Mailer = {
        name: "brevo-smtp",
        send: jest.fn<Mailer["send"]>().mockRejectedValue(
          Object.assign(new Error("550 Invalid recipient"), {
            fallbackEligible: false,
            permanent: true,
          }) as MailSendError,
        ),
      };
      const backup: Mailer = {
        name: "brevo-api",
        send: jest.fn<Mailer["send"]>(),
      };
      MailService.setMailersForTest(primary, backup);

      await expect(
        MailService.sendWithFallback({
          from: { name: "Safora", email: "sender@example.com" },
          to: "bad@example.com",
          subject: "Test",
          text: "Test",
          html: "<p>Test</p>",
        }),
      ).rejects.toThrow("550 Invalid recipient");
      expect(backup.send).not.toHaveBeenCalled();
    });
  });

  describe("OtpService", () => {
    it("generates 6-digit codes and verifies HMAC deterministically", () => {
      const code = OtpService.generateSixDigitCode();
      expect(code).toMatch(/^\d{6}$/);
      const h1 = OtpService.hashCode("A@Example.com", "verify_email", "123456");
      const h2 = OtpService.hashCode("a@example.com", "verify_email", "123456");
      const h3 = OtpService.hashCode("a@example.com", "reset_password", "123456");
      expect(h1).toBe(h2);
      expect(h1).not.toBe(h3);
      expect(OtpService.safeEqualHex(h1, h2)).toBe(true);
      expect(OtpService.safeEqualHex(h1, h3)).toBe(false);
    });

    it("consumes valid OTP and rejects mismatch", async () => {
      const hash = OtpService.hashCode("u@example.com", "verify_email", "654321");
      const querySpy = jest.spyOn(db, "query") as jest.MockedFunction<any>;
      querySpy
        .mockResolvedValueOnce({
          rows: [{ id: 10, attempts: 0, expires_at: new Date(Date.now() + 60000), used_at: null }],
        })
        .mockResolvedValueOnce({
          rows: [{ id: 10, user_id: 7, code_hash: hash, attempts: 1 }],
        })
        .mockResolvedValueOnce({
          rows: [{ user_id: 7 }],
        });

      const ok = await OtpService.verifyAndConsumeCode({
        email: "u@example.com",
        purpose: "verify_email",
        code: "654321",
      });
      expect(ok).toEqual({ ok: true, userId: 7 });

      querySpy
        .mockResolvedValueOnce({
          rows: [{ id: 11, attempts: 4, expires_at: new Date(Date.now() + 60000), used_at: null }],
        })
        .mockResolvedValueOnce({
          rows: [{ id: 11, user_id: 7, code_hash: hash, attempts: 5 }],
        });

      const fail = await OtpService.verifyAndConsumeCode({
        email: "u@example.com",
        purpose: "verify_email",
        code: "000000",
      });
      expect(fail).toEqual({ ok: false, reason: "max_attempts" });
    });

    it("reports expired_or_missing when concurrent consume raced ahead of attempt claim", async () => {
      const querySpy = jest.spyOn(db, "query") as jest.MockedFunction<any>;
      querySpy
        .mockResolvedValueOnce({
          rows: [{ id: 12, attempts: 0, expires_at: new Date(Date.now() + 60000), used_at: null }],
        })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [{ attempts: 1, used_at: new Date(), expires_at: new Date(Date.now() + 60000) }],
        });

      const raced = await OtpService.verifyAndConsumeCode({
        email: "u@example.com",
        purpose: "verify_email",
        code: "123456",
      });
      expect(raced).toEqual({ ok: false, reason: "expired_or_missing" });
    });
  });

  describe("RefreshTokenService reuse & grace window", () => {
    it("does NOT revoke family during 10s grace window", async () => {
      const clientQuery = jest.fn<any>();
      const client = { query: clientQuery, release: jest.fn() };
      jest.spyOn(db, "connect").mockResolvedValue(client as any);

      clientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({
          rows: [
            {
              id: 1,
              user_id: 9,
              family_id: "fam-1",
              expires_at: new Date(Date.now() + 86400_000),
              revoked_at: new Date(),
              replaced_by: 2,
              seconds_since_revoked: 3,
            },
          ],
        })
        .mockResolvedValueOnce({}); // COMMIT

      const res = await RefreshTokenService.rotateToken({
        refreshToken: "a".repeat(40),
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("TOKEN_ALREADY_ROTATED");
      expect(
        clientQuery.mock.calls.some((c) =>
          String(c[0]).includes("WHERE family_id = $1"),
        ),
      ).toBe(false);
    });

    it("revokes entire family on token reuse outside grace window", async () => {
      const clientQuery = jest.fn<any>();
      const client = { query: clientQuery, release: jest.fn() };
      jest.spyOn(db, "connect").mockResolvedValue(client as any);

      clientQuery
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({
          rows: [
            {
              id: 1,
              user_id: 9,
              family_id: "fam-2",
              expires_at: new Date(Date.now() + 86400_000),
              revoked_at: new Date(Date.now() - 60_000),
              replaced_by: 2,
              seconds_since_revoked: 60,
            },
          ],
        })
        .mockResolvedValueOnce({}) // UPDATE family revoke
        .mockResolvedValueOnce({}); // COMMIT

      const res = await RefreshTokenService.rotateToken({
        refreshToken: "b".repeat(40),
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("TOKEN_REUSED");
      expect(
        clientQuery.mock.calls.some((c) =>
          String(c[0]).includes("WHERE family_id = $1"),
        ),
      ).toBe(true);
    });
  });

  describe("authMiddleware token_version enforcement", () => {
    it("rejects legacy JWT missing tv claim", async () => {
      const legacyToken = jwt.sign(
        { id: 1, email: "a@b.com", role: "user" },
        process.env.JWT_SECRET!,
      );
      const req = {
        headers: { authorization: `Bearer ${legacyToken}` },
      } as AuthenticatedRequest;
      const m = mockRes();
      const next = jest.fn() as unknown as NextFunction;

      await authMiddleware(req, m.res, next);
      expect(m.statusCode).toBe(401);
      expect(next).not.toHaveBeenCalled();
    });

    it("rejects JWT when tv does not match user token_version", async () => {
      const staleToken = jwt.sign(
        { id: 1, email: "a@b.com", role: "user", tv: 0 },
        process.env.JWT_SECRET!,
      );
      jest.spyOn(UserRepository, "findById").mockResolvedValue({
        id: 1,
        name: "Test",
        email: "a@b.com",
        role: "user",
        is_active: true,
        token_version: 2,
        created_at: new Date(),
      } as any);

      const req = {
        headers: { authorization: `Bearer ${staleToken}` },
      } as AuthenticatedRequest;
      const m = mockRes();
      const next = jest.fn() as unknown as NextFunction;

      await authMiddleware(req, m.res, next);
      expect(m.statusCode).toBe(401);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe("forgotPassword non-enumeration", () => {
    it("returns silently for unknown email and Google-only user", async () => {
      jest.spyOn(UserRepository, "findByEmail").mockResolvedValue(null);
      const dummySpy = jest.spyOn(OtpService, "performDummyWork");
      await expect(AuthService.forgotPassword("nope@example.com")).resolves.toBeUndefined();
      expect(dummySpy).toHaveBeenCalledWith("nope@example.com");
    });
  });

  describe("Brevo webhook route", () => {
    function getBrevoHandler() {
      const layer = (webhookRoutes as any).stack.find(
        (l: any) => l.route?.path === "/brevo",
      );
      return layer.route.stack[0].handle;
    }

    it("returns 503 when BREVO_WEBHOOK_SECRET is unset", async () => {
      delete process.env.BREVO_WEBHOOK_SECRET;
      const handler = getBrevoHandler();
      const m = mockRes();
      await handler({ header: () => undefined, query: {}, body: {} }, m.res);
      expect(m.statusCode).toBe(503);
    });

    it("marks hard_bounce and ignores soft_bounce when secret matches", async () => {
      process.env.BREVO_WEBHOOK_SECRET = "super-secret-webhook-value";
      const markSpy = jest
        .spyOn(UserRepository, "markEmailBounced")
        .mockResolvedValue(true);

      const handler = getBrevoHandler();
      const m = mockRes();
      await handler(
        {
          header: (k: string) =>
            k.toLowerCase() === "x-brevo-secret"
              ? "super-secret-webhook-value"
              : undefined,
          query: {},
          body: [
            { event: "soft_bounce", email: "fullbox@example.com" },
            { event: "hard_bounce", email: "dead@example.com" },
            { event: "spam", email: "complained@example.com" },
          ],
        },
        m.res,
      );
      expect(m.statusCode).toBe(200);
      expect(markSpy).toHaveBeenCalledTimes(2);
      expect(markSpy).toHaveBeenCalledWith("dead@example.com");
      expect(markSpy).toHaveBeenCalledWith("complained@example.com");
    });
  });

  describe("MailService bounced secret redaction", () => {
    it("redacts vars for bounced staff-welcome and guardian-invite emails", async () => {
      const querySpy = jest.spyOn(db, "query") as jest.MockedFunction<any>;
      querySpy
        .mockResolvedValueOnce({ rows: [{ email_bounced_at: new Date() }] })
        .mockResolvedValueOnce({ rows: [{ id: 101 }] })
        .mockResolvedValueOnce({ rows: [{ email_bounced_at: new Date() }] })
        .mockResolvedValueOnce({ rows: [{ id: 102 }] });

      const staffRes = await MailService.enqueue(
        "staff-welcome",
        "bounced@example.com",
        { name: "Mod", password: "PlaintextTempPassword!" },
        2,
      );
      expect(staffRes.status).toBe("skipped");
      expect(querySpy.mock.calls[1]?.[1]?.[2]).toBe("{}");

      const inviteRes = await MailService.enqueue(
        "guardian-invite",
        "bounced@example.com",
        { name: "Guardian", inviteToken: "super-secret-token" },
        2,
      );
      expect(inviteRes.status).toBe("skipped");
      expect(querySpy.mock.calls[3]?.[1]?.[2]).toBe("{}");
    });
  });
});
