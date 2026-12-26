import { Router, Request, Response, NextFunction } from "express";
import { optionalAuth } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import { routeRateLimiter } from "../middleware/rateLimiter";
import { computeRouteSchema } from "../validation/schemas";
import { RoutingService } from "../services/routingService";

const router = Router();

router.post(
  "/",
  optionalAuth as any,
  routeRateLimiter,
  validateBody(computeRouteSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await RoutingService.computeRoutes(req.body);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);

export default router;
