import { Router } from "express";
import {
  register,
  login,
  googleAuth,
  refresh,
  logout,
  logoutAll,
  getMe,
  updateProfile,
  changePassword,
  requestVerifyEmail,
  confirmVerifyEmail,
  forgotPassword,
  resetPassword,
  deleteAccount,
  cancelDeletionRequest,
} from "../controllers/authController";
import { authMiddleware } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import {
  createRateLimiter,
  userOrIpKeyGenerator,
  registerIpRateLimiter,
  registerEmailRateLimiter,
  loginEmailRateLimiter,
  loginIpRateLimiter,
  changePasswordRateLimiter,
  refreshTokenRateLimiter,
  logoutRateLimiter,
  verifyEmailRequestRateLimiter,
  verifyEmailConfirmRateLimiter,
  forgotPasswordEmailRateLimiter,
  forgotPasswordIpRateLimiter,
  resetPasswordRateLimiter,
  deleteAccountRateLimiter,
} from "../middleware/rateLimiter";
import {
  registerSchema,
  loginSchema,
  googleAuthSchema,
  refreshTokenSchema,
  logoutSchema,
  updateProfileSchema,
  changePasswordSchema,
  verifyEmailConfirmSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  deleteAccountSchema,
} from "../validation/schemas";

const profileUpdateRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many profile updates. Please try again later.",
});

const router = Router();

router.post(
  "/register",
  registerIpRateLimiter,
  registerEmailRateLimiter,
  validateBody(registerSchema),
  register,
);
router.post(
  "/login",
  loginIpRateLimiter,
  loginEmailRateLimiter,
  validateBody(loginSchema),
  login,
);
router.post(
  "/google",
  loginIpRateLimiter,
  validateBody(googleAuthSchema),
  googleAuth,
);
router.post(
  "/refresh",
  refreshTokenRateLimiter,
  validateBody(refreshTokenSchema),
  refresh,
);
router.post("/logout", logoutRateLimiter, validateBody(logoutSchema), logout);
router.post(
  "/logout-all",
  authMiddleware as any,
  logoutRateLimiter,
  logoutAll,
);

router.get("/me", authMiddleware as any, getMe);
router.patch(
  "/profile",
  authMiddleware as any,
  profileUpdateRateLimiter,
  validateBody(updateProfileSchema),
  updateProfile,
);
router.post(
  "/change-password",
  authMiddleware as any,
  changePasswordRateLimiter,
  validateBody(changePasswordSchema),
  changePassword,
);

router.post(
  "/verify-email/request",
  authMiddleware as any,
  verifyEmailRequestRateLimiter,
  requestVerifyEmail,
);
router.post(
  "/verify-email/confirm",
  authMiddleware as any,
  verifyEmailConfirmRateLimiter,
  validateBody(verifyEmailConfirmSchema),
  confirmVerifyEmail,
);
router.post(
  "/forgot-password",
  forgotPasswordIpRateLimiter,
  forgotPasswordEmailRateLimiter,
  validateBody(forgotPasswordSchema),
  forgotPassword,
);
router.post(
  "/reset-password",
  resetPasswordRateLimiter,
  validateBody(resetPasswordSchema),
  resetPassword,
);

router.delete(
  "/account",
  authMiddleware as any,
  deleteAccountRateLimiter,
  validateBody(deleteAccountSchema),
  deleteAccount,
);
router.post(
  "/account/cancel-deletion",
  authMiddleware as any,
  deleteAccountRateLimiter,
  cancelDeletionRequest,
);

export default router;
