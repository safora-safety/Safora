import { Router, Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { WatchdogService } from "../services/watchdogService";
import { RetentionService } from "../services/retentionService";
import { ChatService } from "../services/chatService";
import { WeatherService } from "../services/weatherService";

const router = Router();

function safeSecretEqual(provided: string, expected: string): boolean {
  const hashA = crypto.createHash("sha256").update(provided, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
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
 * Called by external pinger (cron-job.org) every 60 seconds to keep Render alive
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
      const chatResult = await ChatService.purgeExpiredMessages(result.dryRun);
      res.status(200).json({ ...result, chat: chatResult });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST /api/internal/quake-check
 * Polls USGS earthquake feed (WX-2) and inserts time-limited advisories.
 */
router.post(
  "/quake-check",
  requireInternalSecret,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await WeatherService.pollUsgsEarthquakes();
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST /api/internal/sachet-check
 * Polls NDMA Sachet CAP/RSS feed for Uttarakhand advisories (M8).
 * Soft-fails cleanly when upstream blocks cloud IPs or times out.
 */
router.post(
  "/sachet-check",
  requireInternalSecret,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await WeatherService.pollSachetAlerts();
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
