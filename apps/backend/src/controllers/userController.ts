import { Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { AuthenticatedRequest } from "../middleware/auth";
import { UserRepository } from "../repositories/userRepository";
import { UserModel } from "../models/User";
import { WatchdogService } from "../services/watchdogService";
import { EscalationService } from "../services/escalationService";
import { JourneyService } from "../services/journeyService";
import { RefreshTokenService } from "../services/refreshTokenService";
import { AccountDeletionService } from "../services/accountDeletionService";
import { CloudinaryService } from "../services/cloudinaryService";
import { MailService } from "../mail/mailService";
import { SafetyCodesService } from "../services/safetyCodesService";
import {
  disconnectUserSockets,
  broadcastJourneyEnded,
  evictUserFromChatRooms,
  evictUserFromJourneyRooms,
} from "../sockets/journeySocket";
import { db } from "../config/database";
import { AppError } from "../errors/AppError";

function parsePositiveIntId(raw: unknown): number | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  if (typeof raw === "string" && !/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

async function cleanupUserActiveState(userId: number): Promise<void> {
  try {
    const [activeRes, activeCheckinsRes, openSosRes] = await Promise.all([
      db.query(
        `SELECT id FROM journeys WHERE user_id = $1 AND status IN ('active', 'deviated');`,
        [userId],
      ),
      db.query(
        `SELECT id FROM checkins WHERE user_id = $1 AND status = 'active';`,
        [userId],
      ),
      db.query(
        `SELECT id FROM sos_alerts WHERE user_id = $1 AND status <> 'resolved';`,
        [userId],
      ),
    ]);
    for (const row of activeRes?.rows || []) {
      const journeyId = Number(row.id);
      JourneyService.clearDeviationSnooze(journeyId);
      WatchdogService.unregisterJourney(journeyId);
    }
    for (const row of activeCheckinsRes?.rows || []) {
      WatchdogService.unregisterCheckin(Number(row.id));
    }
    WatchdogService.clearScheduledWalksForUser(userId);
    for (const row of openSosRes?.rows || []) {
      EscalationService.clearActiveLadder(Number(row.id));
    }
  } catch (err) {
    console.warn("[WARN] Failed to clean up user active state:", err);
  }
  disconnectUserSockets(userId);
}

const ROLE_RANK: Record<string, number> = {
  user: 0,
  moderator: 1,
  admin: 2,
};

function maskEmail(email?: string | null): string | null {
  if (!email) return null;
  const trimmed = String(email).trim();
  const atIdx = trimmed.indexOf("@");
  if (atIdx <= 0) return "***";
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx);
  const prefix = local.slice(0, 1);
  return `${prefix}***${domain}`;
}

function maskPhone(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = String(phone).trim();
  if (digits.length <= 4) return "••••";
  return `••••••${digits.slice(-4)}`;
}

export async function listUsers(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    const search = req.query.search ? String(req.query.search) : undefined;
    const role = req.query.role ? String(req.query.role) : undefined;
    const rawPage = parseInt(String(req.query.page || "1"), 10);
    const page = Number.isFinite(rawPage) ? Math.max(1, rawPage) : 1;
    const rawLimit = parseInt(String(req.query.limit || "50"), 10);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(100, Math.max(1, rawLimit))
      : 50;
    const offset = (page - 1) * limit;

    const isModeratorView = req.user?.role === "moderator";
    const [rows, total] = await Promise.all([
      UserRepository.findAll({
        search,
        role,
        limit,
        offset,
        nameOnlySearch: isModeratorView,
      }),
      UserRepository.countAll({
        search,
        role,
        nameOnlySearch: isModeratorView,
      }),
    ]);

    const users = rows.map((row) => {
      const model = UserModel.fromRow(row);
      if (!isModeratorView) return model;
      return {
        ...model,
        email: maskEmail(model.email) || "",
        phone: maskPhone(model.phone) || undefined,
      };
    });

    res.status(200).json({
      success: true,
      users,
      total,
      page,
      totalPages: Math.ceil(total / limit),
      pagination: {
        page,
        limit,
        totalCount: total,
        totalPages: Math.ceil(total / limit) || 1,
        hasNextPage: page * limit < total,
        hasPrevPage: page > 1,
      },
    });
  } catch (err: unknown) {
    console.error("[UserController.listUsers]:", err);
    res.status(500).json({
      success: false,
      message: "Failed to fetch users",
    });
  }
}

export async function getUserStats(
  _req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    const [total, adminCount, modCount, regularCount] = await Promise.all([
      UserRepository.countAll(),
      UserRepository.countAll({ role: "admin" }),
      UserRepository.countAll({ role: "moderator" }),
      UserRepository.countAll({ role: "user" }),
    ]);

    res.status(200).json({
      success: true,
      stats: {
        total,
        admins: adminCount,
        moderators: modCount,
        users: regularCount,
      },
    });
  } catch (err: unknown) {
    console.error("[UserController.getUserStats]:", err);
    res.status(500).json({
      success: false,
      message: "Failed to fetch user stats",
    });
  }
}

const createUserByAdminSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be between 2 and 120 characters.")
    .max(120, "Name must be between 2 and 120 characters."),
  email: z.string().trim().toLowerCase().email("Please provide a valid email address."),
  phone: z.string().trim().max(25).optional().nullable(),
  password: z
    .string()
    .min(8, "Password must be between 8 and 128 characters.")
    .max(128, "Password must be between 8 and 128 characters."),
  role: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(
      z.enum(["user", "moderator", "admin"], {
        errorMap: () => ({
          message: "Invalid role. Must be 'user', 'moderator', or 'admin'.",
        }),
      }),
    )
    .default("user"),
});

const updateUserRoleSchema = z.object({
  role: z.enum(["user", "moderator", "admin"], {
    errorMap: () => ({
      message: "Invalid role. Must be 'user', 'moderator', or 'admin'.",
    }),
  }),
});

const updateUserStatusSchema = z.object({
  isActive: z.boolean({
    required_error: "isActive must be a boolean",
    invalid_type_error: "isActive must be a boolean",
  }),
});

export async function createUserByAdmin(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    const parsed = createUserByAdminSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message || "Invalid user payload.",
      });
      return;
    }
    const {
      name: rawName,
      email: rawEmail,
      phone,
      password: rawPassword,
      role: rawRole,
    } = parsed.data;
    const rawPhone = phone || null;

    const existing = await UserRepository.findByEmail(rawEmail);
    if (existing) {
      res.status(409).json({
        success: false,
        message: "An account with this email already exists.",
      });
      return;
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(rawPassword, salt);
    const created = await UserRepository.createUserByAdmin({
      name: rawName,
      email: rawEmail,
      phone: rawPhone,
      passwordHash,
      role: rawRole as "user" | "moderator" | "admin",
    });

    // Audit log (best effort)
    db.query(
      `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
       VALUES ($1, 'user_created_by_admin', 'user', $2, $3::jsonb);`,
      [
        req.user?.id ?? null,
        created.id,
        JSON.stringify({ role: rawRole, actorRole: req.user?.role }),
      ],
    ).catch(() => {});

    // Send staff-welcome email with the admin-set temporary password (no OTP verification email).
    // MailService redacts vars from email_outbox immediately after delivery.
    MailService.enqueue(
      "staff-welcome",
      created.email,
      {
        name: created.name || "there",
        email: created.email,
        password: rawPassword,
        role: rawRole,
        portalUrl:
          process.env.ADMIN_PORTAL_URL ||
          process.env.ADMIN_WEB_URL ||
          "https://safora-admin.onrender.com",
      },
      1,
    ).catch(() => {});

    res.status(201).json({
      success: true,
      message: `Account created as ${rawRole}. Credentials sent via email.`,
      user: UserModel.fromRow(created),
    });
  } catch (err: any) {
    if (err?.code === "23505") {
      res.status(409).json({
        success: false,
        message: "An account with this email already exists.",
      });
      return;
    }
    console.error("[UserController.createUserByAdmin]:", err);
    res.status(500).json({
      success: false,
      message: "An internal server error occurred while creating user.",
    });
  }
}

export async function updateUserRole(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    const rawId = Array.isArray(req.params.id)
      ? req.params.id[0]
      : req.params.id;
    const id = parsePositiveIntId(rawId);
    if (!id) {
      res.status(400).json({ success: false, message: "Invalid user ID" });
      return;
    }
    const parsedRole = updateUserRoleSchema.safeParse(req.body || {});
    if (!parsedRole.success) {
      res.status(400).json({
        success: false,
        message:
          parsedRole.error.issues[0]?.message ||
          "Invalid role. Must be 'user', 'moderator', or 'admin'.",
      });
      return;
    }
    const { role } = parsedRole.data;

    if (String(req.user?.id) === String(id) && role !== "admin") {
      res.status(400).json({
        success: false,
        message: "Administrators cannot demote their own account.",
      });
      return;
    }

    const existing = await UserRepository.findById(id);
    if (!existing) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }

    const previousRole = String(existing.role || "user");
    const isDowngrade = (ROLE_RANK[role] ?? 0) < (ROLE_RANK[previousRole] ?? 0);

    const updated = await UserRepository.updateRole(id, role, isDowngrade);
    if (!updated) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }

    // Disconnect active sockets & revoke refresh tokens on any role downgrade
    // (including admin -> moderator) so reduced clearance applies immediately.
    if (isDowngrade) {
      await RefreshTokenService.revokeAllForUser(id).catch(() => {});
      disconnectUserSockets(id);
    }

    // Record staff audit entry (best effort; do not block if audit query mocked/unavailable)
    if (previousRole !== role) {
      db.query(
        `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
         VALUES ($1, 'user_role_change', 'user', $2, $3::jsonb);`,
        [
          req.user?.id ?? null,
          id,
          JSON.stringify({
            previousRole,
            newRole: role,
            actorRole: req.user?.role,
          }),
        ],
      ).catch(() => {});

      // Non-blocking role-update email notification
      if (updated.email && !updated.email_bounced_at) {
        MailService.enqueue(
          "role-updated",
          updated.email,
          {
            name: updated.name || "there",
            previousRole,
            newRole: role,
            changedAt: new Date().toISOString(),
            portalUrl:
              process.env.ADMIN_PORTAL_URL ||
              process.env.ADMIN_WEB_URL ||
              "https://safora-admin.onrender.com",
          },
          2,
        ).catch(() => {});
      }
    }

    res.status(200).json({
      success: true,
      message: `User role updated to ${role}`,
      user: UserModel.fromRow(updated),
    });
  } catch (err: unknown) {
    console.error("[UserController.updateUserRole]:", err);
    res.status(500).json({
      success: false,
      message: "An internal server error occurred while updating user role",
    });
  }
}

export async function updateUserStatus(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    const rawId = Array.isArray(req.params.id)
      ? req.params.id[0]
      : req.params.id;
    const id = parsePositiveIntId(rawId);
    if (!id) {
      res.status(400).json({ success: false, message: "Invalid user ID" });
      return;
    }
    const parsedStatus = updateUserStatusSchema.safeParse(req.body || {});
    if (!parsedStatus.success) {
      res
        .status(400)
        .json({ success: false, message: "isActive must be a boolean" });
      return;
    }
    const { isActive } = parsedStatus.data;

    if (String(req.user?.id) === String(id) && !isActive) {
      res.status(400).json({
        success: false,
        message: "Administrators cannot suspend their own account.",
      });
      return;
    }

    const updated = await UserRepository.updateStatus(id, isActive);
    if (!updated) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }

    const reason =
      typeof req.body?.reason === "string" ? req.body.reason.trim() : undefined;

    if (!isActive) {
      await RefreshTokenService.revokeAllForUser(id);
      await cleanupUserActiveState(id);
    }

    // Record staff audit entry (best effort; do not block if audit query mocked/unavailable)
    db.query(
      `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
       VALUES ($1, 'user_status_change', 'user', $2, $3::jsonb);`,
      [
        req.user?.id ?? null,
        id,
        JSON.stringify({
          isActive,
          actorRole: req.user?.role,
          ...(reason ? { reason } : {}),
        }),
      ],
    ).catch(() => {});

    // Non-blocking status change email notification
    if (updated.email && !updated.email_bounced_at) {
      MailService.enqueue(
        isActive ? "account-reactivated" : "account-suspended",
        updated.email,
        {
          name: updated.name || "there",
          changedAt: new Date().toISOString(),
          ...(reason ? { reason } : {}),
        },
        2,
      ).catch(() => {});
    }

    res.status(200).json({
      success: true,
      message: `User status set to ${isActive ? "active" : "suspended"}`,
      user: UserModel.fromRow(updated),
    });
  } catch (err: unknown) {
    console.error("[UserController.updateUserStatus]:", err);
    res.status(500).json({
      success: false,
      message: "An internal server error occurred while updating user status",
    });
  }
}

export async function updateFcmToken(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }
    const { token } = req.body || {};
    if (token !== null && (typeof token !== "string" || token.length > 4096)) {
      res.status(400).json({
        success: false,
        message: "token must be a string up to 4096 characters or null",
      });
      return;
    }

    const normalizedToken =
      typeof token === "string" && token.trim() ? token.trim() : null;
    if (normalizedToken) {
      // Clear this device token from any previous account on a shared phone before assigning
      await db.query(
        `UPDATE users SET fcm_token = NULL WHERE fcm_token = $1 AND id <> $2;`,
        [normalizedToken, req.user.id],
      );
    }

    await UserRepository.updateUser(req.user.id, {
      fcm_token: normalizedToken,
    });
    res.status(200).json({
      success: true,
      message: "Push notification token updated successfully",
    });
  } catch (err: unknown) {
    console.error("[UserController.updateFcmToken]:", err);
    res.status(500).json({
      success: false,
      message: "An internal server error occurred while updating push token",
    });
  }
}

export async function deleteMyAccount(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    if (!req.user?.id) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }

    const result = await AccountDeletionService.requestDeletion(req.user.id, {
      password: req.body?.password,
      confirmEmail: req.body?.confirmEmail,
      reason: req.body?.reason,
    });

    res.status(202).json({
      success: true,
      status: result.status,
      scheduledFor: result.scheduledFor,
      graceDays: result.graceDays,
      message:
        "Your account deletion request has been submitted for admin review with a 7-day grace window. You can cancel anytime before it is finalized.",
    });
  } catch (err: unknown) {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        success: false,
        message: err.message,
      });
      return;
    }
    console.error("[UserController.deleteMyAccount]:", err);
    res.status(500).json({
      success: false,
      message: "An error occurred while scheduling your account deletion",
    });
  }
}

export async function cancelMyDeletionRequest(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    if (!req.user?.id) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }

    const result = await AccountDeletionService.cancelDeletionRequest(
      req.user.id,
    );

    res.status(200).json({
      success: true,
      status: result.status,
      message: "Your account deletion request has been cancelled.",
    });
  } catch (err: unknown) {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        success: false,
        message: err.message,
      });
      return;
    }
    console.error("[UserController.cancelMyDeletionRequest]:", err);
    res.status(500).json({
      success: false,
      message: "Failed to cancel account deletion request",
    });
  }
}

export async function listDeletionRequests(
  _req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    const requests = await AccountDeletionService.listDeletionRequests();
    res.status(200).json({
      success: true,
      requests,
    });
  } catch (err: unknown) {
    console.error("[UserController.listDeletionRequests]:", err);
    res.status(500).json({
      success: false,
      message: "Failed to load account deletion requests",
    });
  }
}

export async function approveDeletionRequest(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    const rawId = Array.isArray(req.params.id)
      ? req.params.id[0]
      : req.params.id;
    const targetId = parsePositiveIntId(rawId);
    if (!targetId) {
      res.status(400).json({ success: false, message: "Invalid user ID" });
      return;
    }

    const targetRes = await db.query(
      `SELECT id, deletion_status, deletion_requested_at, deletion_scheduled_for
       FROM users
       WHERE id = $1
       LIMIT 1;`,
      [targetId],
    );
    const target = targetRes.rows[0];
    if (!target) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }
    if (target.deletion_status !== "pending_review") {
      res.status(409).json({
        success: false,
        message: "This user does not have a pending account deletion request.",
      });
      return;
    }

    const outcome = await AccountDeletionService.deleteAccount(targetId, {
      adminApproved: true,
      requirePendingStatus: true,
    });

    await db
      .query(
        `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
         VALUES ($1, 'account_deletion_approved', 'user', $2, $3::jsonb);`,
        [
          req.user?.id ?? null,
          targetId,
          JSON.stringify({
            subjectDeleted: true,
            graceDays: AccountDeletionService.GRACE_DAYS,
            requestedAt: target.deletion_requested_at || null,
            scheduledFor: target.deletion_scheduled_for || null,
          }),
        ],
      )
      .catch((auditErr: unknown) => {
        console.warn("[Audit] Failed to log account_deletion_approved:", auditErr);
      });

    res.status(200).json({
      success: true,
      message: "Account deletion approved and permanently completed.",
      audioDeleted: outcome.audioDeleted,
      audioFailed: outcome.audioFailed,
      avatarDeleted: outcome.avatarDeleted,
    });
  } catch (err: unknown) {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        success: false,
        message: err.message,
      });
      return;
    }
    console.error("[UserController.approveDeletionRequest]:", err);
    res.status(500).json({
      success: false,
      message: "Failed to approve account deletion request",
    });
  }
}

export async function rejectDeletionRequest(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    const rawId = Array.isArray(req.params.id)
      ? req.params.id[0]
      : req.params.id;
    const targetId = parsePositiveIntId(rawId);
    if (!targetId) {
      res.status(400).json({ success: false, message: "Invalid user ID" });
      return;
    }

    const targetRes = await db.query(
      `SELECT id, deletion_status
       FROM users
       WHERE id = $1
       LIMIT 1;`,
      [targetId],
    );
    const target = targetRes.rows[0];
    if (!target) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }
    if (target.deletion_status !== "pending_review") {
      res.status(409).json({
        success: false,
        message: "This user does not have a pending account deletion request.",
      });
      return;
    }

    const note =
      typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : undefined;

    await AccountDeletionService.cancelDeletionRequest(targetId, {
      rejectedByAdmin: true,
      note,
    });

    await db
      .query(
        `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
         VALUES ($1, 'account_deletion_rejected', 'user', $2, $3::jsonb);`,
        [
          req.user?.id ?? null,
          targetId,
          JSON.stringify({ note: note || null }),
        ],
      )
      .catch((auditErr: unknown) => {
        console.warn("[Audit] Failed to log account_deletion_rejected:", auditErr);
      });

    res.status(200).json({
      success: true,
      status: "cancelled",
      message: "Account deletion request rejected and account restored.",
    });
  } catch (err: unknown) {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        success: false,
        message: err.message,
      });
      return;
    }
    console.error("[UserController.rejectDeletionRequest]:", err);
    res.status(500).json({
      success: false,
      message: "Failed to reject account deletion request",
    });
  }
}

export async function uploadMyAvatar(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    if (!req.user?.id) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }
    const file = (req as any).file as
      | { buffer?: Buffer; mimetype?: string }
      | undefined;
    if (!file?.buffer) {
      res.status(400).json({
        success: false,
        message: "Please attach an image file in the 'avatar' field.",
      });
      return;
    }

    const current = await UserRepository.findById(req.user.id);
    if (!current) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }
    const oldPublicId = current.avatar_public_id
      ? String(current.avatar_public_id)
      : null;

    const { url, publicId } = await CloudinaryService.uploadAvatar(
      file.buffer,
      req.user.id,
      file.mimetype,
    );

    const updated = await UserRepository.updateUser(req.user.id, {
      avatar_url: url,
      avatar_public_id: publicId,
    });
    if (!updated) {
      await CloudinaryService.deleteAvatar(publicId).catch(() => {});
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }

    if (oldPublicId && oldPublicId !== publicId) {
      CloudinaryService.deleteAvatar(oldPublicId).catch(() => {});
    }

    res.status(200).json({
      success: true,
      message: "Profile photo updated successfully",
      avatarUrl: url,
      user: UserModel.fromRow(updated),
    });
  } catch (err: unknown) {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        success: false,
        message: err.message,
      });
      return;
    }
    console.error("[UserController.uploadMyAvatar]:", err);
    res.status(500).json({
      success: false,
      message: "Failed to upload profile photo",
    });
  }
}

export async function deleteMyAvatar(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    if (!req.user?.id) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }

    const current = await UserRepository.findById(req.user.id);
    if (!current) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }
    const oldPublicId = current.avatar_public_id
      ? String(current.avatar_public_id)
      : null;

    const updated = await UserRepository.updateUser(req.user.id, {
      avatar_url: null,
      avatar_public_id: null,
    });
    if (!updated) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }

    if (oldPublicId) {
      CloudinaryService.deleteAvatar(oldPublicId).catch(() => {});
    }

    res.status(200).json({
      success: true,
      message: "Profile photo removed successfully",
      user: UserModel.fromRow(updated),
    });
  } catch (err: unknown) {
    console.error("[UserController.deleteMyAvatar]:", err);
    res.status(500).json({
      success: false,
      message: "Failed to remove profile photo",
    });
  }
}

/**
 * D8 (Anti-Coercion): Shows who can currently see the user —
 * active/deviated journeys, accepted guardians, and pending invites.
 */
export async function getMyVisibility(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    if (!req.user?.id) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }
    const userId = req.user.id;

    const [journeysRes, guardiansRes, pendingRes, checkinsRes, sosRes] =
      await Promise.all([
        db.query(
          `SELECT id, type, status, started_at, expected_arrival_at, trusted_contact_ids
           FROM journeys
           WHERE user_id = $1 AND status IN ('active', 'deviated')
           ORDER BY started_at DESC;`,
          [userId],
        ),
        db.query(
          `SELECT id, name, phone, email, relationship, priority_tier, accepted_at
           FROM trusted_contacts
           WHERE user_id = $1 AND status = 'accepted'
           ORDER BY priority_tier ASC, accepted_at DESC NULLS LAST;`,
          [userId],
        ),
        db.query(
          `SELECT tc.id, tc.name, tc.phone, tc.email, tc.relationship, tc.priority_tier, tc.created_at,
                  MAX(gi.expires_at) AS invite_expires_at
           FROM trusted_contacts tc
           LEFT JOIN guardian_invites gi
             ON gi.contact_id = tc.id AND gi.used_at IS NULL
           WHERE tc.user_id = $1 AND tc.status = 'pending'
           GROUP BY tc.id
           ORDER BY tc.created_at DESC;`,
          [userId],
        ),
        db.query(
          `SELECT id, due_at, status
           FROM checkins
           WHERE user_id = $1 AND status = 'active'
           ORDER BY due_at ASC;`,
          [userId],
        ),
        db.query(
          `SELECT id, status, created_at
           FROM sos_alerts
           WHERE user_id = $1
             AND status <> 'resolved'
             AND COALESCE(is_test, FALSE) = FALSE
           ORDER BY created_at DESC;`,
          [userId],
        ),
      ]);

    res.status(200).json({
      success: true,
      visibility: {
        activeJourneys: journeysRes.rows.map((r: any) => ({
          id: Number(r.id),
          type: r.type || "safe_walk",
          status: r.status,
          startedAt:
            r.started_at instanceof Date
              ? r.started_at.toISOString()
              : String(r.started_at),
          expectedArrivalAt: r.expected_arrival_at
            ? new Date(r.expected_arrival_at).toISOString()
            : null,
          trustedContactIds: Array.isArray(r.trusted_contact_ids)
            ? r.trusted_contact_ids.map((id: any) => Number(id))
            : [],
        })),
        guardiansWhoCanSeeYou: guardiansRes.rows.map((r: any) => ({
          id: Number(r.id),
          name: r.name,
          phone: r.phone,
          email: r.email || null,
          relationship: r.relationship || null,
          priorityTier: (Number(r.priority_tier) || 1) as 1 | 2 | 3,
          acceptedAt: r.accepted_at
            ? new Date(r.accepted_at).toISOString()
            : null,
        })),
        pendingInvites: pendingRes.rows.map((r: any) => ({
          id: Number(r.id),
          name: r.name,
          phone: r.phone,
          email: r.email || null,
          relationship: r.relationship || null,
          priorityTier: (Number(r.priority_tier) || 1) as 1 | 2 | 3,
          inviteExpiresAt: r.invite_expires_at
            ? new Date(r.invite_expires_at).toISOString()
            : null,
          createdAt:
            r.created_at instanceof Date
              ? r.created_at.toISOString()
              : String(r.created_at),
        })),
        activeCheckins: checkinsRes.rows.map((r: any) => ({
          id: Number(r.id),
          dueAt:
            r.due_at instanceof Date
              ? r.due_at.toISOString()
              : String(r.due_at),
          status: r.status,
        })),
        activeSosAlerts: sosRes.rows.map((r: any) => ({
          id: Number(r.id),
          status: r.status,
          createdAt:
            r.created_at instanceof Date
              ? r.created_at.toISOString()
              : String(r.created_at),
        })),
      },
    });
  } catch (err: unknown) {
    console.error("[UserController.getMyVisibility]:", err);
    res.status(500).json({
      success: false,
      message: "Failed to load visibility summary",
    });
  }
}

/**
 * D10 (Anti-Coercion): Transactionally stops all sharing in one safe action:
 * completes active journeys, invalidates pending guardian invites, revokes all
 * trusted_contacts where user is ward, and unregisters journeys from watchdog.
 */
export async function getMySafetyCodes(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }
    const codes = await SafetyCodesService.getForUser(Number(userId));
    res.status(200).json({ success: true, ...codes });
  } catch (err) {
    console.error("[UserController.getMySafetyCodes]:", err);
    res.status(500).json({
      success: false,
      message: "Failed to load saved safety codes.",
    });
  }
}

export async function updateMySafetyCodes(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }
    const codes = await SafetyCodesService.updateForUser(Number(userId), {
      duressPin: req.body?.duressPin,
      duressCodeword: req.body?.duressCodeword,
    });
    res.status(200).json({ success: true, ...codes });
  } catch (err) {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    console.error("[UserController.updateMySafetyCodes]:", err);
    res.status(500).json({
      success: false,
      message: "Failed to save safety codes.",
    });
  }
}

export async function safeExit(
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> {
  if (!req.user?.id) {
    res.status(401).json({ success: false, message: "Unauthorized" });
    return;
  }
  const userId = Number(req.user.id);
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const journeysRes = await client.query(
      `UPDATE journeys
       SET status = 'completed', ended_at = CURRENT_TIMESTAMP
       WHERE user_id = $1 AND status IN ('active', 'deviated')
       RETURNING id, trusted_contact_ids;`,
      [userId],
    );
    const completedJourneyIds = journeysRes.rows.map((r: any) => Number(r.id));

    const invitesRes = await client.query(
      `UPDATE guardian_invites gi
       SET used_at = CURRENT_TIMESTAMP
       FROM trusted_contacts tc
       WHERE gi.contact_id = tc.id
         AND tc.user_id = $1
         AND gi.used_at IS NULL
       RETURNING gi.id;`,
      [userId],
    );

    const contactsRes = await client.query(
      `UPDATE trusted_contacts
       SET status = 'revoked', revoked_at = CURRENT_TIMESTAMP
       WHERE user_id = $1 AND status IN ('accepted', 'pending')
       RETURNING id, guardian_user_id;`,
      [userId],
    );

    const checkinsRes = await client.query(
      `UPDATE checkins
       SET status = 'cancelled', resolved_at = CURRENT_TIMESTAMP
       WHERE user_id = $1 AND status = 'active'
       RETURNING id;`,
      [userId],
    );

    let closedThreadIds: string[] = [];
    if (completedJourneyIds.length > 0) {
      const threadsRes = await client.query(
        `UPDATE threads
         SET closed_at = COALESCE(closed_at, NOW() + INTERVAL '24 hours')
         WHERE kind = 'journey' AND ref_id = ANY($1::int[])
         RETURNING id;`,
        [completedJourneyIds],
      );
      closedThreadIds = (threadsRes?.rows || []).map((r: any) => String(r.id));
    }

    await client.query("COMMIT");

    const revokedGuardianIds = Array.from(
      new Set(
        [
          ...(contactsRes.rows || []).map((r: any) => r.guardian_user_id),
          ...(journeysRes.rows || []).flatMap((r: any) =>
            Array.isArray(r.trusted_contact_ids) ? r.trusted_contact_ids : [],
          ),
        ]
          .map((id) => Number(id))
          .filter((id) => Number.isSafeInteger(id) && id > 0),
      ),
    );

    const cancelledCheckinIds = checkinsRes.rows.map((r: any) => Number(r.id));
    for (const jRow of journeysRes.rows) {
      const journeyId = Number(jRow.id);
      JourneyService.clearDeviationSnooze(journeyId);
      WatchdogService.unregisterJourney(journeyId);
      broadcastJourneyEnded({
        journeyId,
        userId,
        status: "completed",
        guardianUserIds:
          Array.isArray(jRow.trusted_contact_ids) &&
          jRow.trusted_contact_ids.length > 0
            ? jRow.trusted_contact_ids
            : revokedGuardianIds,
      });
    }
    for (const checkinId of cancelledCheckinIds) {
      WatchdogService.unregisterCheckin(checkinId);
    }
    for (const guardianId of revokedGuardianIds) {
      if (completedJourneyIds.length > 0) {
        void evictUserFromJourneyRooms(guardianId, completedJourneyIds);
      }
      if (closedThreadIds.length > 0) {
        void evictUserFromChatRooms(guardianId, closedThreadIds);
      }
    }

    res.status(200).json({
      success: true,
      message: "Safe exit completed. All active tracking and guardian access revoked.",
      completedJourneys: completedJourneyIds.length,
      revokedContacts: contactsRes.rowCount ?? contactsRes.rows.length,
      invalidatedInvites: invitesRes.rowCount ?? invitesRes.rows.length,
      cancelledCheckins: checkinsRes.rowCount ?? checkinsRes.rows.length,
    });
  } catch (err: unknown) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("[UserController.safeExit]:", err);
    res.status(500).json({
      success: false,
      message: "Failed to complete safe exit",
    });
  } finally {
    client.release();
  }
}
