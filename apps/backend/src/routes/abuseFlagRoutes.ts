import { Router } from "express";
import {
  createAbuseFlag,
  listAbuseFlags,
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
