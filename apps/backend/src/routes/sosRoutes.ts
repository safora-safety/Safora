import { Router } from "express";
import {
  triggerSOS,
  attachAudio,
  streamAudioChunk,
  getAlerts,
  updateStatus,
  getContacts,
  addContact,
  updateContact,
  deleteContact,
  resendContactInvite,
  checkGuardian,
  testGuardian,
  getPendingGuardianRequests,
  getWardsForGuardian,
  respondToGuardianRequest,
  acknowledgeSosAlert,
  reportSmsStatus,
  getSosDeliveries,
} from "../controllers/sosController";
import { authMiddleware, requireStaff } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import {
  sosRateLimiter,
  audioChunkRateLimiter,
  checkGuardianRateLimiter,
  uploadAudioRateLimiter,
  testGuardianRateLimiter,
  contactCreateRateLimiter,
  guardianInviteDailyRateLimiter,
  guardianResendRateLimiter,
  sosAckRateLimiter,
  smsStatusRateLimiter,
  deliveriesReadRateLimiter,
  citizenDrillRateLimiter,
} from "../middleware/rateLimiter";
import {
  sosAlertSchema,
  trustedContactSchema,
  attachAudioSchema,
  streamAudioChunkSchema,
  updateSosStatusSchema,
  testGuardianSchema,
  smsStatusSchema,
} from "../validation/schemas";
import {
  audioUploadMiddleware,
  CloudinaryService,
} from "../services/cloudinaryService";
import { MedicalCardService } from "../services/medicalCardService";
import { registerSosOpsRoutes } from "./adminOpsRoutes";
import { AppError } from "../errors/AppError";

const router = Router();

router.use(authMiddleware as any);

// SOS (apply extra per-user drill limiter whenever is_test/isTest is requested)
router.post(
  "/",
  sosRateLimiter,
  (req, res, next) => {
    if (req.body?.is_test || req.body?.isTest) {
      return citizenDrillRateLimiter(req, res, next);
    }
    return next();
  },
  validateBody(sosAlertSchema),
  triggerSOS,
);

// Real Admin Emergency Alert Queue & Status Updates (Staff Only)
router.get("/alerts", requireStaff, getAlerts);
router.patch(
  "/:id/status",
  requireStaff,
  validateBody(updateSosStatusSchema),
  updateStatus,
);

// TRK-11: Escalation ladder ack, SMS delivery reporting, delivery status
router.post("/:id/ack", sosAckRateLimiter, acknowledgeSosAlert);
router.post(
  "/:id/sms-status",
  smsStatusRateLimiter,
  validateBody(smsStatusSchema),
  reportSmsStatus,
);
router.get("/:id/deliveries", deliveriesReadRateLimiter, getSosDeliveries);

// MED-1: SOS-scoped encrypted medical card view (Scenario S9; audited for staff)
router.get(
  "/:id/medical-card",
  deliveriesReadRateLimiter,
  async (req: any, res, next) => {
    try {
      const rawSosId = String(req.params.id || "").trim();
      if (!/^\d+$/.test(rawSosId)) {
        throw new AppError("Invalid SOS alert ID", 400);
      }
      const sosId = Number(rawSosId);
      if (!Number.isSafeInteger(sosId) || sosId <= 0) {
        throw new AppError("Invalid SOS alert ID", 400);
      }
      if (!req.user) throw new AppError("Unauthorized", 401);
      const data = await MedicalCardService.getCardForSos({
        sosId,
        requesterId: Number(req.user.id),
        requesterRole: req.user.role,
      });
      res.status(200).json({ success: true, ...data });
    } catch (err) {
      next(err);
    }
  },
);

// Attach audio evidence to SOS alert
router.patch("/:id/audio", validateBody(attachAudioSchema), attachAudio);

// Stream real-time ambient audio chunk (HTTP fallback for background/locked-screen streaming)
router.post(
  "/:id/audio-chunk",
  audioChunkRateLimiter,
  validateBody(streamAudioChunkSchema),
  streamAudioChunk,
);
router.post(
  "/audio-chunk",
  audioChunkRateLimiter,
  validateBody(streamAudioChunkSchema),
  streamAudioChunk,
);

// Upload real SOS audio evidence (Rate-limited to 30 per 15 min)
router.post(
  "/upload-audio",
  uploadAudioRateLimiter,
  audioUploadMiddleware.single("audio"),
  async (req: any, res, next) => {
    try {
      if (!req.file) {
        throw new AppError("No audio file provided", 400);
      }
      const result = await CloudinaryService.uploadAudioEvidence(
        req.file.buffer,
        `sos-user-${req.user?.id || "alert"}`,
      );
      res.status(200).json({
        success: true,
        audioUrl: result.url,
        publicId: result.publicId,
      });
    } catch (err) {
      next(err);
    }
  },
);

// Guardian verification and test alert (Rate-limited and ownership validated)
router.get("/check-guardian", checkGuardianRateLimiter, checkGuardian);
router.post(
  "/test-guardian",
  testGuardianRateLimiter,
  validateBody(testGuardianSchema),
  testGuardian,
);

// Guardian Handshake & Escalation
router.get("/guardians/pending", getPendingGuardianRequests);
router.get("/guardians/wards", getWardsForGuardian);
router.post(
  "/guardians/requests/:id/respond",
  contactCreateRateLimiter,
  respondToGuardianRequest,
);

// Trusted Contacts
router.get("/contacts", getContacts);
router.post(
  "/contacts",
  contactCreateRateLimiter,
  guardianInviteDailyRateLimiter,
  validateBody(trustedContactSchema),
  addContact,
);
router.post(
  "/contacts/:id/resend",
  guardianResendRateLimiter,
  resendContactInvite,
);
router.put(
  "/contacts/:id",
  contactCreateRateLimiter,
  (req, res, next) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
    if (email) {
      return guardianInviteDailyRateLimiter(req, res, next);
    }
    return next();
  },
  validateBody(trustedContactSchema),
  updateContact,
);
router.delete("/contacts/:id", deleteContact);

// ADM-1 & ADM-4: Staff SOS operational timeline, responder assignment & evidence packet
registerSosOpsRoutes(router);

export default router;
