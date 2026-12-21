import { Response } from "express";
import { AuthenticatedRequest } from "../middleware/auth";
import { UserRepository } from "../repositories/userRepository";
import { UserModel } from "../models/User";
import { WatchdogService } from "../services/watchdogService";
import { JourneyService } from "../services/journeyService";
import { disconnectUserSockets } from "../sockets/journeySocket";
import { db } from "../config/database";

function parsePositiveIntId(raw: unknown): number | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  if (typeof raw === "string" && !/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

async function cleanupUserActiveState(userId: number): Promise<void> {
  try {
    const activeRes = await db.query(
      `SELECT id FROM journeys WHERE user_id = $1 AND status IN ('active', 'deviated');`,
      [userId],
    );
    for (const row of activeRes.rows) {
      const journeyId = Number(row.id);
      JourneyService.clearDeviationSnooze(journeyId);
      WatchdogService.unregisterJourney(journeyId);
    }
  } catch (err) {
    console.warn("[WARN] Failed to unregister user active journeys:", err);
  }
  disconnectUserSockets(userId);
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

    const [rows, total] = await Promise.all([
      UserRepository.findAll({ search, role, limit, offset }),
      UserRepository.countAll({ search, role }),
    ]);

    const users = rows.map((row) => UserModel.fromRow(row));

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
    const { role } = req.body || {};

    if (!role || !["user", "moderator", "admin"].includes(role)) {
      res.status(400).json({
        success: false,
        message: "Invalid role. Must be 'user', 'moderator', or 'admin'.",
      });
      return;
    }

    if (String(req.user?.id) === String(id) && role !== "admin") {
      res.status(400).json({
        success: false,
        message: "Administrators cannot demote their own account.",
      });
      return;
    }

    const updated = await UserRepository.updateRole(id, role);
    if (!updated) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }

    // Disconnect active sockets so role downgrades take effect immediately
    // (staff room membership is assigned at handshake time).
    if (role === "user") {
      disconnectUserSockets(id);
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
    const { isActive } = req.body || {};

    if (typeof isActive !== "boolean") {
      res
        .status(400)
        .json({ success: false, message: "isActive must be a boolean" });
      return;
    }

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

    if (!isActive) {
      await cleanupUserActiveState(id);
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

    await UserRepository.updateUser(req.user.id, {
      fcm_token: token ? token.trim() : null,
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

    const userId = req.user.id;
    let activeJourneyIds: number[] = [];
    try {
      const activeRes = await db.query(
        `SELECT id FROM journeys WHERE user_id = $1 AND status IN ('active', 'deviated');`,
        [userId],
      );
      activeJourneyIds = activeRes.rows.map((r: any) => Number(r.id));
    } catch (err) {
      console.warn(
        "[WARN] Failed to snapshot active journeys before delete:",
        err,
      );
    }

    const deleted = await UserRepository.deleteUser(userId);
    if (!deleted) {
      res
        .status(404)
        .json({ success: false, message: "User account not found" });
      return;
    }

    for (const jId of activeJourneyIds) {
      JourneyService.clearDeviationSnooze(jId);
      WatchdogService.unregisterJourney(jId);
    }
    disconnectUserSockets(userId);

    res.status(200).json({
      success: true,
      message: "Your account and personal data have been permanently deleted.",
    });
  } catch (err: unknown) {
    console.error("[UserController.deleteMyAccount]:", err);
    res.status(500).json({
      success: false,
      message: "An error occurred while deleting your account",
    });
  }
}
