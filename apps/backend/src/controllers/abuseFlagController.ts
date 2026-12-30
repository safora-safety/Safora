import { Response, NextFunction } from "express";
import { AbuseFlagStatus } from "@safora/shared-types";
import { AuthenticatedRequest } from "../middleware/auth";
import { AbuseFlagRepository } from "../repositories/abuseFlagRepository";
import { UserRepository } from "../repositories/userRepository";
import { AppError } from "../errors/AppError";

const VALID_STATUSES: AbuseFlagStatus[] = ["open", "actioned", "dismissed"];

function parsePositiveIntId(raw: unknown, label = "ID"): number {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new AppError(`Invalid ${label}`, 400);
    }
    const n = Number(trimmed);
    if (!Number.isSafeInteger(n) || n <= 0) {
      throw new AppError(`Invalid ${label}`, 400);
    }
    return n;
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  return n;
}

export async function createAbuseFlag(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user?.id) {
      throw new AppError("Authentication required", 401);
    }

    const { flaggedUserId, reason, evidenceReportIds } = req.body;

    if (String(flaggedUserId) === String(req.user.id)) {
      throw new AppError("You cannot flag your own account", 400);
    }

    const targetUser = await UserRepository.findById(flaggedUserId);
    if (!targetUser) {
      throw new AppError("Target user not found", 404);
    }

    // Never auto-suspend users when creating an abuse flag; admins review the queue.
    let flag;
    try {
      flag = await AbuseFlagRepository.create({
        flaggedUserId: Number(flaggedUserId),
        flaggedBy: Number(req.user.id),
        reason,
        evidenceReportIds: Array.isArray(evidenceReportIds)
          ? evidenceReportIds.map(Number)
          : [],
      });
    } catch (dbErr: any) {
      if (dbErr?.code === "23503") {
        throw new AppError("Target user not found", 404);
      }
      throw dbErr;
    }

    res.status(201).json({
      success: true,
      message: "Abuse flag submitted for admin review",
      flag,
    });
  } catch (err) {
    next(err);
  }
}

export async function listMyAbuseFlags(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user?.id) {
      throw new AppError("Authentication required", 401);
    }

    const rawStatus = req.query.status as string | undefined;
    let status: AbuseFlagStatus | undefined;

    if (rawStatus !== undefined && rawStatus !== "") {
      if (!VALID_STATUSES.includes(rawStatus as AbuseFlagStatus)) {
        throw new AppError(
          "Invalid status filter. Allowed values: open, actioned, dismissed",
          400,
        );
      }
      status = rawStatus as AbuseFlagStatus;
    }

    const flags = await AbuseFlagRepository.findByFlagger(
      Number(req.user.id),
      status,
    );

    const counts = { open: 0, actioned: 0, dismissed: 0 };
    for (const f of flags) {
      if (f.status === "open") counts.open += 1;
      else if (f.status === "actioned") counts.actioned += 1;
      else if (f.status === "dismissed") counts.dismissed += 1;
    }

    res.status(200).json({
      success: true,
      count: flags.length,
      counts,
      flags,
    });
  } catch (err) {
    next(err);
  }
}

export async function listAbuseFlags(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawStatus = req.query.status as string | undefined;
    let status: AbuseFlagStatus | undefined;

    if (rawStatus !== undefined && rawStatus !== "") {
      if (!VALID_STATUSES.includes(rawStatus as AbuseFlagStatus)) {
        throw new AppError(
          "Invalid status filter. Allowed values: open, actioned, dismissed",
          400,
        );
      }
      status = rawStatus as AbuseFlagStatus;
    }

    const [flags, counts] = await Promise.all([
      AbuseFlagRepository.findAll(status),
      AbuseFlagRepository.countByStatus(),
    ]);

    res.status(200).json({
      success: true,
      count: flags.length,
      counts,
      flags,
    });
  } catch (err) {
    next(err);
  }
}

export async function listGlobalBlocks(
  _req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const blocks = await AbuseFlagRepository.listGlobalBlocks();
    res.status(200).json({
      success: true,
      ...blocks,
    });
  } catch (err) {
    next(err);
  }
}

export async function updateAbuseFlag(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user?.id) {
      throw new AppError("Authentication required", 401);
    }

    const rawId = Array.isArray(req.params.id)
      ? req.params.id[0]
      : req.params.id;
    const id = parsePositiveIntId(rawId, "abuse flag ID");
    const { status } = req.body as { status: "actioned" | "dismissed" };

    const flag = await AbuseFlagRepository.updateStatus(
      id,
      status,
      Number(req.user.id),
    );
    if (!flag) {
      const existing = await AbuseFlagRepository.findById(id);
      if (existing && existing.status !== "open") {
        throw new AppError("Abuse flag has already been reviewed", 409);
      }
      throw new AppError("Abuse flag not found", 404);
    }

    res.status(200).json({
      success: true,
      message: `Abuse flag marked as ${status}`,
      flag,
    });
  } catch (err) {
    next(err);
  }
}
