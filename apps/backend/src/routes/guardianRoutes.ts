import { Router, Response, NextFunction } from "express";
import { authMiddleware, AuthenticatedRequest } from "../middleware/auth";
import {
  contactCreateRateLimiter,
  deliveriesReadRateLimiter,
} from "../middleware/rateLimiter";
import { AppError } from "../errors/AppError";
import { GuardianInviteService } from "../services/guardianInviteService";

const router = Router();
router.use(authMiddleware as any);

function parsePositiveIntId(raw: unknown, label = "link ID"): number {
  const s = Array.isArray(raw) ? raw[0] : String(raw ?? "").trim();
  if (!/^\d+$/.test(s)) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  return n;
}

// GET /api/guardian/links — people who added me as their guardian (pending & accepted)
router.get(
  "/links",
  deliveriesReadRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user?.id) throw new AppError("Unauthorized", 401);
      const links = await GuardianInviteService.getGuardianLinks(req.user.id);
      res.status(200).json({ success: true, count: links.length, links });
    } catch (err) {
      next(err);
    }
  },
);

// DELETE /api/guardian/links/:id — guardian leaves
router.delete(
  "/links/:id",
  contactCreateRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user?.id) throw new AppError("Unauthorized", 401);
      const linkId = parsePositiveIntId(req.params.id);
      await GuardianInviteService.leaveLink(linkId, req.user.id);
      res.status(200).json({
        success: true,
        message: "You have stepped down as a Safety Guardian.",
      });
    } catch (err) {
      next(err);
    }
  },
);

// POST /api/guardian/links/:id/block — "I don't know this person"
router.post(
  "/links/:id/block",
  contactCreateRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user?.id) throw new AppError("Unauthorized", 401);
      const linkId = parsePositiveIntId(req.params.id);
      const reason =
        typeof req.body?.reason === "string" ? req.body.reason : undefined;
      await GuardianInviteService.blockWardFromLink(
        linkId,
        req.user.id,
        reason,
      );
      res.status(200).json({
        success: true,
        message:
          "Invitation revoked and future guardian requests from this user are blocked.",
      });
    } catch (err) {
      next(err);
    }
  },
);

// POST /api/guardian/invites/:token/accept — accept invite token (requires verified email)
router.post(
  "/invites/:token/accept",
  contactCreateRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user?.id) throw new AppError("Unauthorized", 401);
      const rawToken = Array.isArray(req.params.token)
        ? req.params.token[0]
        : String(req.params.token || "");
      const contact = await GuardianInviteService.acceptInviteByToken(
        rawToken,
        req.user.id,
      );
      res.status(200).json({
        success: true,
        message:
          "Guardian invitation accepted! You will now receive Safe Walk escorts and SOS alerts.",
        contact,
      });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
