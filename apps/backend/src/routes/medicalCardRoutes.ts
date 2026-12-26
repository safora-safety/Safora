import { Router, Response, NextFunction } from "express";
import { AuthenticatedRequest, authMiddleware, requireAdmin } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import { deliveriesReadRateLimiter } from "../middleware/rateLimiter";
import { medicalCardSchema } from "../validation/schemas";
import { MedicalCardService } from "../services/medicalCardService";
import { AppError } from "../errors/AppError";

const router = Router();
router.use(authMiddleware as any);
router.use(deliveriesReadRateLimiter);

router.get("/", async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const card = await MedicalCardService.getOwnCard(req.user.id);
    res.status(200).json({ success: true, card });
  } catch (err) {
    next(err);
  }
});

router.put(
  "/",
  validateBody(medicalCardSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const card = await MedicalCardService.upsertOwnCard(req.user.id, req.body);
      res.status(200).json({
        success: true,
        message: "Encrypted medical card saved.",
        card,
      });
    } catch (err) {
      next(err);
    }
  },
);

router.delete("/", async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const deleted = await MedicalCardService.deleteOwnCard(req.user.id);
    res.status(200).json({
      success: true,
      deleted,
      message: deleted
        ? "Medical card permanently removed."
        : "No medical card was saved.",
    });
  } catch (err) {
    next(err);
  }
});

// Admin-only sensitive access audit history (matches abuseFlagRoutes & diagnostics)
router.get(
  "/audit-log",
  requireAdmin as any,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const limit = Number(req.query.limit) || 50;
      const entries = await MedicalCardService.getAuditLog(limit);
      res.status(200).json({ success: true, entries });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
