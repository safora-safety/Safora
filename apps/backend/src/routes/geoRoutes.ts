import { Router } from "express";
import { reverseGeocode, searchGeocode } from "../controllers/geoController";
import { optionalAuth } from "../middleware/auth";
import {
  geoReverseRateLimiter,
  geoSearchRateLimiter,
} from "../middleware/rateLimiter";

const router = Router();

router.get(
  "/reverse",
  optionalAuth as any,
  geoReverseRateLimiter,
  reverseGeocode,
);

router.get("/search", optionalAuth as any, geoSearchRateLimiter, searchGeocode);

export default router;
