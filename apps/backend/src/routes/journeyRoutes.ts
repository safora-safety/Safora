import { Router } from "express";
import {
  startJourney,
  updateLocation,
  completeJourney,
  cancelJourney,
  confirmSafe,
  getActiveJourneys,
  getAllJourneys,
  getActiveEscort,
  deleteJourney,
  updateJourneyStatus,
  getCorridorConfig,
  updateCorridorConfig,
  extendJourney,
  recordBatteryWarning,
  getJourneyStatus,
} from "../controllers/journeyController";
import { authMiddleware, requireStaff, requireAdmin } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import {
  startJourneySchema,
  updateLocationSchema,
  extendJourneySchema,
  batteryWarningSchema,
} from "../validation/schemas";
import {
  createRateLimiter,
  userOrIpKeyGenerator,
  journeyExtendRateLimiter,
  batteryWarningRateLimiter,
  journeyStatusReadRateLimiter,
} from "../middleware/rateLimiter";
import { registerJourneyTrackingLinkRoutes } from "./trackingLinkRoutes";

const journeyStartRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many journey starts. Please try again shortly.",
});

const journeyLocationRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many location updates. Please slow down.",
});

const router = Router();

router.use(authMiddleware as any);

router.get("/config/corridor", getCorridorConfig);
router.patch("/config/corridor", requireAdmin as any, updateCorridorConfig);
router.get("/escorting", getActiveEscort);
router.get("/active", requireStaff as any, getActiveJourneys);
router.get("/", requireStaff as any, getAllJourneys);
router.post(
  "/start",
  journeyStartRateLimiter,
  validateBody(startJourneySchema),
  startJourney,
);
router.patch(
  "/:id/location",
  journeyLocationRateLimiter,
  validateBody(updateLocationSchema),
  updateLocation,
);
router.post("/:id/confirm-safe", confirmSafe);
router.post(
  "/:id/extend",
  journeyExtendRateLimiter,
  validateBody(extendJourneySchema),
  extendJourney,
);
router.post(
  "/:id/battery-warning",
  batteryWarningRateLimiter,
  validateBody(batteryWarningSchema),
  recordBatteryWarning,
);
router.get("/:id/status", journeyStatusReadRateLimiter, getJourneyStatus);
router.patch("/:id/complete", completeJourney);
router.patch("/:id/cancel", cancelJourney);
router.patch("/:id/status", requireStaff as any, updateJourneyStatus);
router.delete("/:id", deleteJourney);
registerJourneyTrackingLinkRoutes(router);

export default router;
