import { Router } from "express";
import {
  createAbuseFlag,
  listAbuseFlags,
  listGlobalBlocks,
  listMyAbuseFlags,
  updateAbuseFlag,
} from "../controllers/abuseFlagController";
import { authMiddleware, requireAdmin, requireStaff } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import {
  createAbuseFlagSchema,
  updateAbuseFlagSchema,
} from "../validation/schemas";

const router = Router();

// Moderators and admins can flag suspicious accounts for review (never auto-suspends)
router.post(
  "/",
  authMiddleware as any,
  requireStaff as any,
  validateBody(createAbuseFlagSchema),
  createAbuseFlag as any,
);

// Staff can view the status of abuse flags they personally submitted
router.get(
  "/mine",
  authMiddleware as any,
  requireStaff as any,
  listMyAbuseFlags as any,
);

// Admin-only global chat & guardian block list summary (PUB-3)
router.get(
  "/blocks",
  authMiddleware as any,
  requireAdmin as any,
  listGlobalBlocks as any,
);

// Admin-only abuse flag queue management
router.get(
  "/",
  authMiddleware as any,
  requireAdmin as any,
  listAbuseFlags as any,
);

router.patch(
  "/:id",
  authMiddleware as any,
  requireAdmin as any,
  validateBody(updateAbuseFlagSchema),
  updateAbuseFlag as any,
);

export default router;
