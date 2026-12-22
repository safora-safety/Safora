import { Router, Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { WatchdogService } from "../services/watchdogService";
import { RetentionService } from "../services/retentionService";

const router = Router();

function safeSecretEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function requireInternalSecret(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const secret = req.header("X-Internal-Secret");
  const expectedSecret = process.env.INTERNAL_TICK_SECRET;

  if (!expectedSecret || !secret || !safeSecretEqual(secret, expectedSecret)) {
    res.status(401).end();
    return;
  }

  next();
}

/**
 * POST /api/internal/tick
 * Protected by shared-secret header X-Internal-Secret (NOT JWT-protected).
 * Called by external pinger (cron-job.org) every 5 minutes to keep Render alive
 * and trigger an immediate watchdog deviation scan.
 */
router.post(
  "/tick",
  requireInternalSecret,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await WatchdogService.scan();
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST /api/internal/retention
 * Protected by shared-secret header X-Internal-Secret (NOT JWT-protected).
 * Runs the 30-day journey breadcrumb retention purge (defaults to dry-run mode).
 */
router.post(
  "/retention",
  requireInternalSecret,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = req.body || {};
      const dryRun = typeof body.dryRun === "boolean" ? body.dryRun : undefined;
      const result = await RetentionService.purgeExpiredBreadcrumbs({ dryRun });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);

export default router;
