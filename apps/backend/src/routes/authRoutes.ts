import { Router } from "express";
import {
  register,
  login,
  googleAuth,
  getMe,
  updateProfile,
  changePassword,
} from "../controllers/authController";
import { authMiddleware } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import {
  registerIpRateLimiter,
  registerEmailRateLimiter,
  loginEmailRateLimiter,
  loginIpRateLimiter,
  changePasswordRateLimiter,
} from "../middleware/rateLimiter";
import {
  registerSchema,
  loginSchema,
  googleAuthSchema,
  updateProfileSchema,
  changePasswordSchema,
} from "../validation/schemas";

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
router.get("/me", authMiddleware as any, getMe);
router.patch(
  "/profile",
  authMiddleware as any,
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

export default router;
