import { Router } from "express";
import {
  listUsers,
  getUserStats,
  createUserByAdmin,
  updateUserRole,
  updateUserStatus,
  updateFcmToken,
  deleteMyAccount,
  cancelMyDeletionRequest,
  listDeletionRequests,
  approveDeletionRequest,
  rejectDeletionRequest,
  uploadMyAvatar,
  deleteMyAvatar,
  getMyVisibility,
  getMySafetyCodes,
  updateMySafetyCodes,
  safeExit,
} from "../controllers/userController";
import { authMiddleware, requireStaff, requireAdmin } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import {
  createRateLimiter,
  deleteAccountRateLimiter,
  userOrIpKeyGenerator,
} from "../middleware/rateLimiter";
import { avatarUploadMiddleware } from "../services/cloudinaryService";
import {
  deleteAccountSchema,
  rejectDeletionRequestSchema,
  safetyCodesSchema,
} from "../validation/schemas";

const safetyCodesRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many safety code updates. Please try again later.",
});

const avatarRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many avatar updates. Please try again later.",
});

const fcmTokenRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many push token updates. Please try again later.",
});

const router = Router();

router.use(authMiddleware as any);

// User-level endpoints (any authenticated user)
router.get("/me/visibility", getMyVisibility);
router.get("/me/safety-codes", getMySafetyCodes);
router.put(
  "/me/safety-codes",
  safetyCodesRateLimiter,
  validateBody(safetyCodesSchema),
  updateMySafetyCodes,
);
router.post("/me/safe-exit", deleteAccountRateLimiter, safeExit);
router.post(
  "/me/avatar",
  avatarRateLimiter,
  avatarUploadMiddleware.single("avatar"),
  uploadMyAvatar,
);
router.delete("/me/avatar", avatarRateLimiter, deleteMyAvatar);
router.post("/fcm-token", fcmTokenRateLimiter, updateFcmToken);
router.delete(
  "/me",
  deleteAccountRateLimiter,
  validateBody(deleteAccountSchema),
  deleteMyAccount,
);
router.post(
  "/me/cancel-deletion",
  deleteAccountRateLimiter,
  cancelMyDeletionRequest,
);

// Admin deletion review queue (must be registered before /:id/* routes)
router.get("/deletion-requests", requireAdmin as any, listDeletionRequests);
router.post(
  "/deletion-requests/:id/approve",
  requireAdmin as any,
  approveDeletionRequest,
);
router.post(
  "/deletion-requests/:id/reject",
  requireAdmin as any,
  validateBody(rejectDeletionRequestSchema),
  rejectDeletionRequest,
);

// Staff and Admins can view user directory and statistics
router.get("/", requireStaff as any, listUsers);
router.get("/stats", requireStaff as any, getUserStats);

// Admin-only user/staff creation (skips OTP verification, emails temporary password)
router.post("/", requireAdmin as any, createUserByAdmin);

// Elevation or suspension actions require Super/Admin role
router.patch("/:id/role", requireAdmin as any, updateUserRole);
router.patch("/:id/status", requireAdmin as any, updateUserStatus);

export default router;
