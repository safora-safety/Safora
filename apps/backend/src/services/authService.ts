import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { OAuth2Client } from "google-auth-library";
import { AppError } from "../errors/AppError";
import { User } from "@safora/shared-types";
import { UserRepository } from "../repositories/userRepository";
import { UserModel } from "../models/User";
import { disconnectUserSockets } from "../sockets/journeySocket";
import { db } from "../config/database";
import { RefreshTokenService } from "./refreshTokenService";
import { OtpService } from "./otpService";
import { MailService } from "../mail/mailService";

const JWT_SECRET: string = process.env.JWT_SECRET || "";
if (!JWT_SECRET) {
  throw new Error("FATAL: JWT_SECRET environment variable is missing.");
}
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "15m";

function signAccessToken(payload: {
  id: number;
  email: string;
  role: string;
  tokenVersion: number;
  passwordChangedAt?: Date | string | null;
}): string {
  const claims: Record<string, unknown> = {
    id: payload.id,
    email: payload.email,
    role: payload.role,
    tv: payload.tokenVersion,
  };
  if (payload.passwordChangedAt) {
    const changedAtMs = new Date(payload.passwordChangedAt).getTime();
    if (!Number.isNaN(changedAtMs)) {
      claims.iat = Math.max(
        Math.floor(Date.now() / 1000),
        Math.ceil(changedAtMs / 1000),
      );
    }
  }
  return jwt.sign(claims, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN as any });
}

const VERIFY_EMAIL_COOLDOWN_MS = 60 * 1000;

const GOOGLE_CLIENT_IDS = (
  process.env.GOOGLE_CLIENT_IDS ||
  process.env.GOOGLE_CLIENT_ID ||
  "586932371847-8kr8epdn0u64jdma6e6s8is1hdodv5pt.apps.googleusercontent.com"
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const GOOGLE_CLIENT_ID = GOOGLE_CLIENT_IDS[0];
const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

export class AuthService {
  static async loginWithGoogle(
    idToken: string,
    userAgent?: string | null,
  ): Promise<{ user: User; token: string; refreshToken: string }> {
    if (!idToken || !idToken.trim()) {
      throw new AppError("Google ID token is required", 400);
    }

    let payload:
      | {
          sub: string;
          email?: string;
          name?: string;
          picture?: string;
          email_verified?: boolean;
        }
      | undefined;

    try {
      const ticket = await googleClient.verifyIdToken({
        idToken: idToken.trim(),
        audience:
          GOOGLE_CLIENT_IDS.length > 1 ? GOOGLE_CLIENT_IDS : GOOGLE_CLIENT_ID,
      });
      const googlePayload = ticket.getPayload();
      if (!googlePayload) {
        throw new AppError("Invalid Google token payload", 401);
      }
      payload = {
        sub: googlePayload.sub,
        email: googlePayload.email,
        name: googlePayload.name,
        picture: googlePayload.picture,
        email_verified: googlePayload.email_verified,
      };
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      // Do NOT send invalid/expired/tampered tokens to tokeninfo URL query string;
      // only fall back for transient certificate/JWKS fetch failures.
      if (
        /wrong number of segments|invalid token signature|token used too late|token used too early|wrong recipient|invalid token payload|malformed/i.test(
          errMsg,
        )
      ) {
        throw new AppError("Invalid or expired Google ID token", 401);
      }
      // Fallback: tokeninfo endpoint check with 5s timeout
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(
          `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken.trim())}`,
          { signal: controller.signal },
        );
        if (!response.ok) {
          throw new Error("Tokeninfo returned non-200");
        }
        const data = (await response.json()) as any;
        if (data.error_description || !data.sub || !data.email) {
          throw new Error(
            data.error_description || "Invalid tokeninfo response",
          );
        }

        // Audience validation: Ensure token was issued specifically for Safora
        if (!data.aud || !GOOGLE_CLIENT_IDS.includes(data.aud)) {
          throw new Error("Token was not issued for this application");
        }

        payload = {
          sub: data.sub,
          email: data.email,
          name: data.name,
          picture: data.picture,
          email_verified:
            data.email_verified === "true" || data.email_verified === true,
        };
      } catch (fallbackErr: unknown) {
        const msg =
          fallbackErr instanceof Error
            ? fallbackErr.message
            : err instanceof Error
              ? err.message
              : String(err);
        throw new AppError(`Google authentication failed: ${msg}`, 401);
      } finally {
        clearTimeout(timeoutId);
      }
    }

    if (!payload?.email) {
      throw new AppError(
        "Google account does not provide an email address",
        400,
      );
    }

    // Require verified email: Prevent account takeover or linking unverified accounts
    if (payload.email_verified !== true) {
      throw new AppError("Google account email is not verified", 401);
    }

    const email = payload.email.toLowerCase().trim();
    const name = payload.name?.trim() || email.split("@")[0] || "Safora User";
    const googleId = payload.sub;
    const avatarUrl = payload.picture;

    // Check if user already exists by email
    let row = await UserRepository.findByEmail(email);

    if (row) {
      if (row.is_active === false) {
        throw new AppError("Account suspended", 403);
      }

      if (row.google_id && row.google_id !== googleId) {
        throw new AppError(
          "This email is already linked to a different Google account",
          409,
        );
      }

      // User exists: link Google credentials if not present
      const updates: {
        google_id?: string;
        avatar_url?: string;
        auth_provider?: string;
        password?: string | null;
        password_changed_at?: "CURRENT_TIMESTAMP";
        email_verified_at?: "CURRENT_TIMESTAMP";
      } = {};
      const isLinkingLocalAccount =
        !row.google_id &&
        row.auth_provider !== "google" &&
        Boolean(row.password);
      if (!row.google_id) updates.google_id = googleId;
      if (!row.avatar_url && avatarUrl) updates.avatar_url = avatarUrl;
      if (!row.auth_provider || row.auth_provider === "local") {
        updates.auth_provider = "google";
      }
      if (!row.email_verified_at) {
        updates.email_verified_at = "CURRENT_TIMESTAMP";
      }
      // Mitigate pre-account takeover: invalidate any pre-registered local password upon verified Google link
      if (isLinkingLocalAccount) {
        updates.password = null;
        updates.password_changed_at = "CURRENT_TIMESTAMP";
      }

      if (Object.keys(updates).length > 0) {
        const updatedRow = await UserRepository.updateUser(row.id, updates);
        if (updatedRow) row = updatedRow;
      }
      if (isLinkingLocalAccount) {
        await UserRepository.incrementTokenVersion(row.id);
        await RefreshTokenService.revokeAllForUser(row.id);
        disconnectUserSockets(row.id);
        const refreshed = await UserRepository.findById(row.id);
        if (refreshed) row = refreshed;
      }
    } else {
      // Create new user via Google Sign-In (Option B: direct login, phone optional)
      row = await UserRepository.createGoogleUser({
        name,
        email,
        googleId,
        avatarUrl,
      });
      if (row?.email) {
        MailService.enqueue(
          "welcome",
          row.email,
          { name: row.name || name || "there" },
          3,
        ).catch(() => {});
      }
    }

    const user = UserModel.fromRow(row);
    const tokenVersion = Number(row.token_version ?? 0);

    const token = signAccessToken({
      id: Number(user.id),
      email: user.email,
      role: user.role || "user",
      tokenVersion,
      passwordChangedAt: row.password_changed_at,
    });
    const issuedRefresh = await RefreshTokenService.issueToken({
      userId: Number(user.id),
      userAgent,
    });

    // Wire new-device-login template non-blocking for verified accounts signing in from an unseen device
    this.maybeNotifyNewDeviceLogin(row, userAgent).catch(() => {});

    return { user, token, refreshToken: issuedRefresh.refreshToken };
  }

  static async register(
    userData: {
      name: string;
      email: string;
      phone?: string;
      password: string;
    },
    userAgent?: string | null,
  ): Promise<{ user: User; token: string; refreshToken: string }> {
    const email = userData.email.toLowerCase().trim();

    const existing = await UserRepository.findByEmail(email);
    if (existing) {
      throw new AppError("An account with this email already exists", 409);
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(userData.password, salt);

    let row;
    try {
      row = await UserRepository.createUser({
        name: userData.name,
        email,
        phone: userData.phone,
        passwordHash: hashedPassword,
      });
    } catch (err: any) {
      if (err?.code === "23505") {
        throw new AppError("An account with this email already exists", 409);
      }
      throw err;
    }

    const user = UserModel.fromRow(row);
    const tokenVersion = Number(row.token_version ?? 0);

    const token = signAccessToken({
      id: Number(user.id),
      email: user.email,
      role: user.role || "user",
      tokenVersion,
      passwordChangedAt: row.password_changed_at,
    });
    const issuedRefresh = await RefreshTokenService.issueToken({
      userId: Number(user.id),
      userAgent,
    });

    // Best-effort welcome verification email (never fail registration if mail hiccups)
    try {
      const { code } = await OtpService.issueCode({
        userId: Number(user.id),
        email: user.email,
        purpose: "verify_email",
      });
      await MailService.enqueue(
        "verify-email",
        user.email,
        { name: user.name, code, isWelcome: true },
        1,
      );
    } catch (mailErr) {
      console.warn(
        "[Auth] Failed to enqueue welcome verification email:",
        mailErr instanceof Error ? mailErr.message : String(mailErr),
      );
    }

    return { user, token, refreshToken: issuedRefresh.refreshToken };
  }

  static async login(
    emailInput: string,
    passwordInput: string,
    userAgent?: string | null,
  ): Promise<{ user: User; token: string; refreshToken: string }> {
    const email = emailInput.toLowerCase().trim();

    const row = await UserRepository.findByEmail(email);
    if (!row || !row.password) {
      throw new AppError("Invalid email or password", 401);
    }

    if (row.is_active === false) {
      throw new AppError("Account suspended", 403);
    }

    const isMatch = await bcrypt.compare(passwordInput, row.password);
    if (!isMatch) {
      throw new AppError("Invalid email or password", 401);
    }

    const user = UserModel.fromRow(row);
    const tokenVersion = Number(row.token_version ?? 0);

    const token = signAccessToken({
      id: Number(user.id),
      email: user.email,
      role: user.role || "user",
      tokenVersion,
      passwordChangedAt: row.password_changed_at,
    });
    const issuedRefresh = await RefreshTokenService.issueToken({
      userId: Number(user.id),
      userAgent,
    });

    // Wire new-device-login template non-blocking for verified accounts signing in from an unseen device
    this.maybeNotifyNewDeviceLogin(row, userAgent).catch(() => {});

    return { user, token, refreshToken: issuedRefresh.refreshToken };
  }

  private static async maybeNotifyNewDeviceLogin(
    row: any,
    userAgent?: string | null,
  ): Promise<void> {
    const cleanUa = String(userAgent || "").trim().slice(0, 500);
    if (!cleanUa || !row?.email || !row?.email_verified_at) return;
    try {
      const priorRes = await db.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE user_agent = $2)::int AS same_ua
         FROM refresh_tokens
         WHERE user_id = $1
           AND created_at >= NOW() - INTERVAL '30 days';`,
        [row.id, cleanUa],
      );
      const total = Number(priorRes.rows?.[0]?.total ?? 0);
      const sameUa = Number(priorRes.rows?.[0]?.same_ua ?? 0);
      // Only notify if the user already has prior session history (> 1 includes the just-issued token)
      // and this User-Agent has not been seen before.
      if (total > 1 && sameUa <= 1) {
        await MailService.enqueue(
          "new-device-login",
          row.email,
          {
            name: row.name,
            deviceHint: cleanUa.slice(0, 200),
            loggedInAt: new Date().toISOString(),
          },
          3,
        );
      }
    } catch {
      // Never block or fail login on advisory security notice errors
    }
  }

  static async refreshSession(
    refreshToken: string,
    userAgent?: string | null,
  ): Promise<{ token: string; refreshToken: string; user: User }> {
    const result = await RefreshTokenService.rotateToken({
      refreshToken,
      userAgent,
    });
    if (!result.ok) {
      // Return HTTP 409 for benign concurrent rotation so older clients also treat it as transient
      const statusCode = result.code === "TOKEN_ALREADY_ROTATED" ? 409 : 401;
      throw new AppError(result.message, statusCode, undefined, result.code);
    }

    const row = await UserRepository.findById(result.userId);
    if (!row || row.is_active === false) {
      await RefreshTokenService.revokeAllForUser(result.userId);
      throw new AppError("User account is inactive or suspended", 401);
    }

    const user = UserModel.fromRow(row);
    const token = signAccessToken({
      id: Number(user.id),
      email: user.email,
      role: user.role || "user",
      tokenVersion: Number(row.token_version ?? 0),
      passwordChangedAt: row.password_changed_at,
    });

    return { token, refreshToken: result.refreshToken, user };
  }

  static async logout(refreshToken?: string): Promise<void> {
    if (refreshToken) {
      await RefreshTokenService.revokeFamilyByToken(refreshToken);
    }
  }

  static async logoutAll(userId: string | number): Promise<void> {
    await UserRepository.incrementTokenVersion(userId);
    await RefreshTokenService.revokeAllForUser(userId);
    disconnectUserSockets(userId);
  }

  static async getUserProfile(userId: string | number): Promise<User> {
    const row = await UserRepository.findById(userId);
    if (!row) {
      throw new AppError("User not found", 404);
    }
    return UserModel.fromRow(row);
  }

  static async updateUserProfile(
    userId: string | number,
    data: {
      name?: string;
      email?: string;
      phone?: string | null;
      blood_group?: string | null;
      emergency_notes?: string | null;
      age?: number | null;
      age_notice_ack?: boolean | null;
      ageNoticeAck?: boolean | null;
      ageConfirmed18Plus?: boolean | null;
      age_confirmed_18_plus?: boolean | null;
      ageConfirmedAt?: string | null;
      age_confirmed_at?: string | null;
      consents?: Record<string, boolean>;
      terms_accepted_at?: string | null;
      termsAcceptedAt?: string | null;
    },
  ): Promise<User> {
    const normalizedEmail = data.email
      ? data.email.toLowerCase().trim()
      : undefined;
    let emailChanged = false;
    let previousEmail: string | null = null;
    if (normalizedEmail) {
      const current = await UserRepository.findById(userId);
      if (current && current.email.toLowerCase().trim() !== normalizedEmail) {
        if (current.google_id) {
          throw new AppError(
            "Email is managed by your Google account and cannot be changed here.",
            400,
          );
        }
        emailChanged = true;
        previousEmail = current.email.toLowerCase().trim();
      }
      const existing = await UserRepository.findByEmail(normalizedEmail);
      if (existing && String(existing.id) !== String(userId)) {
        throw new AppError(
          "Another account already uses this email address",
          409,
        );
      }
    }

    const nextAge18 =
      data.ageConfirmed18Plus !== undefined
        ? data.ageConfirmed18Plus
        : data.age_confirmed_18_plus;
    const hasTermsFlag =
      data.termsAcceptedAt !== undefined || data.terms_accepted_at !== undefined;

    const payload: Parameters<typeof UserRepository.updateUser>[1] = {
      name: data.name,
      email: normalizedEmail,
      phone: data.phone,
      blood_group: data.blood_group,
      emergency_notes: data.emergency_notes,
      age: data.age,
      age_notice_ack:
        data.ageNoticeAck !== undefined
          ? data.ageNoticeAck
          : data.age_notice_ack,
      age_confirmed_18_plus: nextAge18,
      // Always stamp confirmation timestamps server-side (never trust client-supplied dates)
      age_confirmed_at:
        nextAge18 === true
          ? "CURRENT_TIMESTAMP"
          : nextAge18 === false
            ? null
            : undefined,
      consents: data.consents,
      terms_accepted_at: hasTermsFlag ? "CURRENT_TIMESTAMP" : undefined,
      ...(emailChanged
        ? { email_verified_at: null, email_bounced_at: null }
        : {}),
    };

    let updatedRow;
    try {
      updatedRow = await UserRepository.updateUser(userId, payload);
    } catch (err: any) {
      if (err?.code === "23505") {
        throw new AppError(
          "Another account already uses this email address",
          409,
        );
      }
      throw err;
    }
    if (!updatedRow) {
      throw new AppError("User not found", 404);
    }

    if (emailChanged) {
      try {
        await db.query(
          `UPDATE otp_codes
           SET used_at = NOW()
           WHERE used_at IS NULL
             AND (user_id = $1 OR ($2::text IS NOT NULL AND email = $2));`,
          [userId, previousEmail],
        );
      } catch (otpErr) {
        console.warn(
          "[Auth] Failed to invalidate stale OTPs after email change:",
          otpErr instanceof Error ? otpErr.message : String(otpErr),
        );
      }
      if (previousEmail) {
        MailService.enqueue(
          "email-changed",
          previousEmail,
          {
            name: updatedRow.name || "there",
            newEmail: normalizedEmail,
            changedAt: new Date().toISOString(),
          },
          2,
        ).catch(() => {});
      }
      // Send a fresh email verification OTP to the newly set email address (non-blocking)
      this.requestEmailVerification(Number(userId)).catch(() => {});
    }

    return UserModel.fromRow(updatedRow);
  }

  static async changePassword(
    userId: string | number,
    oldPassword: string,
    newPassword: string,
    options: { userAgent?: string | null; deviceHint?: string | null } = {},
  ): Promise<{ token: string; refreshToken: string }> {
    if (!newPassword || newPassword.length < 8) {
      throw new AppError(
        "New password must be at least 8 characters long",
        400,
      );
    }

    const userRow = await db.query(
      "SELECT id, name, email, role, password FROM users WHERE id = $1 LIMIT 1;",
      [userId],
    );
    if (userRow.rows.length === 0 || !userRow.rows[0].password) {
      throw new AppError("User password record not found", 404);
    }

    const isMatch = await bcrypt.compare(oldPassword, userRow.rows[0].password);
    if (!isMatch) {
      throw new AppError("Incorrect current password", 401);
    }

    const salt = await bcrypt.genSalt(10);
    const newHashed = await bcrypt.hash(newPassword, salt);

    const updatedRes = await db.query(
      `UPDATE users
       SET password = $1,
           password_changed_at = CURRENT_TIMESTAMP,
           token_version = token_version + 1
       WHERE id = $2
       RETURNING id, name, email, role, token_version, password_changed_at;`,
      [newHashed, userId],
    );
    const updatedUser = updatedRes.rows[0] || userRow.rows[0];
    const tokenVersion = Number(updatedUser.token_version ?? 0);

    await RefreshTokenService.revokeAllForUser(userId);
    disconnectUserSockets(userId);

    const token = signAccessToken({
      id: Number(updatedUser.id),
      email: updatedUser.email,
      role: updatedUser.role || "user",
      tokenVersion,
      passwordChangedAt: updatedUser.password_changed_at,
    });
    const issuedRefresh = await RefreshTokenService.issueToken({
      userId: Number(updatedUser.id),
      userAgent: options.userAgent,
    });

    try {
      await MailService.enqueue(
        "password-changed",
        updatedUser.email,
        {
          name: updatedUser.name || "there",
          changedAt: new Date().toISOString(),
          deviceHint: options.deviceHint || options.userAgent || "Unknown device",
        },
        2,
      );
    } catch (mailErr) {
      console.warn(
        "[Auth] Failed to enqueue password-changed notice:",
        mailErr instanceof Error ? mailErr.message : String(mailErr),
      );
    }

    return { token, refreshToken: issuedRefresh.refreshToken };
  }

  static async requestEmailVerification(
    userId: number,
  ): Promise<{ alreadyVerified: boolean; cooldownSeconds?: number }> {
    const user = await UserRepository.findById(userId);
    if (!user) {
      throw new AppError("User not found", 404);
    }
    if (user.email_verified_at) {
      return { alreadyVerified: true };
    }

    const recentRes = await db.query(
      `SELECT created_at
       FROM otp_codes
       WHERE user_id = $1
         AND purpose = 'verify_email'
       ORDER BY created_at DESC, id DESC
       LIMIT 1;`,
      [userId],
    );
    const lastCreatedAt = recentRes.rows[0]?.created_at;
    if (lastCreatedAt) {
      const elapsedMs = Date.now() - new Date(lastCreatedAt).getTime();
      if (elapsedMs >= 0 && elapsedMs < VERIFY_EMAIL_COOLDOWN_MS) {
        const retryAfter = Math.ceil(
          (VERIFY_EMAIL_COOLDOWN_MS - elapsedMs) / 1000,
        );
        throw new AppError(
          `Please wait ${retryAfter} seconds before requesting another verification code.`,
          429,
        );
      }
    }

    const { code } = await OtpService.issueCode({
      userId,
      email: user.email,
      purpose: "verify_email",
    });

    await MailService.enqueue(
      "verify-email",
      user.email,
      { name: user.name, code, isWelcome: false },
      1,
    );

    return { alreadyVerified: false, cooldownSeconds: 60 };
  }

  static async confirmEmailVerification(
    userId: number,
    code: string,
  ): Promise<{ user: User }> {
    const user = await UserRepository.findById(userId);
    if (!user) {
      throw new AppError("User not found", 404);
    }
    if (user.email_verified_at) {
      return { user: UserModel.fromRow(user) };
    }

    const result = await OtpService.verifyAndConsumeCode({
      email: user.email,
      purpose: "verify_email",
      code,
    });

    if (!result.ok) {
      if (result.reason === "max_attempts") {
        throw new AppError(
          "Too many incorrect attempts. Please request a new verification code.",
          429,
        );
      }
      if (result.reason === "expired_or_missing") {
        throw new AppError(
          "Verification code expired or not found. Please request a new code.",
          400,
        );
      }
      throw new AppError("Invalid verification code.", 400);
    }

    const updated = await UserRepository.updateUser(userId, {
      email_verified_at: "CURRENT_TIMESTAMP",
    });
    if (!updated) {
      throw new AppError("User not found", 404);
    }

    // Non-blocking welcome email after successful verification
    MailService.enqueue(
      "welcome",
      updated.email,
      { name: updated.name || "there" },
      3,
    ).catch(() => {});

    return { user: UserModel.fromRow(updated) };
  }

  static async forgotPassword(emailInput: string): Promise<void> {
    const email = emailInput.toLowerCase().trim();
    const row = await UserRepository.findByEmail(email);

    if (!row || row.is_active === false || !row.password) {
      OtpService.performDummyWork(email);
      return;
    }

    const { code } = await OtpService.issueCode({
      userId: row.id,
      email,
      purpose: "reset_password",
    });

    await MailService.enqueue(
      "reset-password",
      email,
      { name: row.name, code },
      1,
    );
  }

  static async resetPassword(
    emailInput: string,
    code: string,
    newPassword: string,
    options: { deviceHint?: string | null } = {},
  ): Promise<void> {
    const email = emailInput.toLowerCase().trim();
    if (!newPassword || newPassword.length < 8) {
      throw new AppError(
        "New password must be at least 8 characters long",
        400,
      );
    }

    const otpResult = await OtpService.verifyAndConsumeCode({
      email,
      purpose: "reset_password",
      code,
    });

    if (!otpResult.ok) {
      if (otpResult.reason === "max_attempts") {
        throw new AppError(
          "Too many incorrect attempts. Please request a new reset code.",
          429,
        );
      }
      throw new AppError(
        "Invalid or expired reset code. Please request a new code.",
        400,
      );
    }

    const userRow = await UserRepository.findByEmail(email);
    if (!userRow || userRow.is_active === false || !userRow.password) {
      throw new AppError(
        "Invalid or expired reset code. Please request a new code.",
        400,
      );
    }
    if (
      otpResult.userId == null ||
      Number(otpResult.userId) !== Number(userRow.id)
    ) {
      throw new AppError(
        "Invalid or expired reset code. Please request a new code.",
        400,
      );
    }

    const salt = await bcrypt.genSalt(10);
    const newHashed = await bcrypt.hash(newPassword, salt);

    await db.query(
      `UPDATE users
       SET password = $1,
           password_changed_at = CURRENT_TIMESTAMP,
           token_version = token_version + 1
       WHERE id = $2;`,
      [newHashed, userRow.id],
    );

    await RefreshTokenService.revokeAllForUser(userRow.id);
    disconnectUserSockets(userRow.id);

    try {
      await MailService.enqueue(
        "password-changed",
        email,
        {
          name: userRow.name || "there",
          changedAt: new Date().toISOString(),
          deviceHint: options.deviceHint || "Password reset flow",
        },
        2,
      );
    } catch (mailErr) {
      console.warn(
        "[Auth] Failed to enqueue password-changed notice after reset:",
        mailErr instanceof Error ? mailErr.message : String(mailErr),
      );
    }
  }
}
