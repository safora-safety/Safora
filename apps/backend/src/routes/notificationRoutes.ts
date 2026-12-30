import { Router } from "express";
import {
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  deleteNotificationsBatch,
  clearAllNotifications,
} from "../controllers/sosController";
import { authMiddleware } from "../middleware/auth";

const router = Router();

router.use(authMiddleware as any);

router.get("/", getNotifications);
router.patch("/read-all", markAllNotificationsRead);
router.post("/delete-batch", deleteNotificationsBatch);
router.delete("/", clearAllNotifications);
router.patch("/:id/read", markNotificationRead);
router.delete("/:id", deleteNotification);

export default router;
