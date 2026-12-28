import { Router } from "express";
import {
  createReport,
  getReports,
  getNearbyReports,
  getSafetyScore,
  confirmReport,
  moderateReport,
  getAnalyticsSummary,
  getDbscanClusters,
} from "../controllers/reportController";
import { authMiddleware, requireStaff, optionalAuth } from "../middleware/auth";
import { validateBody, validateQuery } from "../middleware/validate";
import {
  reportCreateRateLimiter,
  photoUploadRateLimiter,
  reportConfirmRateLimiter,
  spatialReadRateLimiter,
} from "../middleware/rateLimiter";
import {
  createReportSchema,
  moderateReportSchema,
  confirmReportSchema,
  nearbyReportsQuerySchema,
} from "../validation/schemas";
import {
  uploadMiddleware,
  CloudinaryService,
} from "../services/cloudinaryService";
import { parseJpegExif } from "../utils/exifParser";
import { AppError } from "../errors/AppError";

const router = Router();

// Public / Authenticated read routes (Identity stripped unless staff)
router.get("/", optionalAuth as any, spatialReadRateLimiter, getReports);
router.get("/clusters", spatialReadRateLimiter, getDbscanClusters);
router.get(
  "/analytics/summary",
  authMiddleware as any,
  requireStaff as any,
  getAnalyticsSummary,
);
router.get(
  "/nearby",
  optionalAuth as any,
  spatialReadRateLimiter,
  validateQuery(nearbyReportsQuerySchema),
  getNearbyReports,
);
router.get("/safety-score", spatialReadRateLimiter, getSafetyScore);

// Mutation routes
router.post(
  "/",
  authMiddleware as any,
  reportCreateRateLimiter,
  validateBody(createReportSchema),
  createReport,
);
router.post(
  "/upload-photo",
  authMiddleware as any,
  photoUploadRateLimiter,
  uploadMiddleware.single("photo"),
  async (req: any, res, next) => {
    try {
      if (!req.file) {
        throw new AppError("No photo file provided", 400);
      }
      // MAP-9e: Non-blocking pure-TS EXIF extraction (never throws or rejects valid photos)
      const exif = parseJpegExif(req.file.buffer);
      const result = await CloudinaryService.uploadHazardPhoto(
        req.file.buffer,
        req.file.originalname,
      );
      res.status(200).json({
        success: true,
        photoUrl: result.url,
        publicId: result.publicId,
        exif,
      });
    } catch (err) {
      next(err);
    }
  },
);
router.patch(
  "/:id/confirm",
  authMiddleware as any,
  reportConfirmRateLimiter,
  validateBody(confirmReportSchema),
  confirmReport,
);
router.patch(
  "/:id/moderate",
  authMiddleware as any,
  requireStaff as any,
  validateBody(moderateReportSchema),
  moderateReport,
);

export default router;
