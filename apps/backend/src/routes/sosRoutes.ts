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
  checkGuardian,
  testGuardian,
  getPendingGuardianRequests,
  getWardsForGuardian,
  respondToGuardianRequest,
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
} from "../middleware/rateLimiter";
import {
  sosAlertSchema,
  trustedContactSchema,
  attachAudioSchema,
  streamAudioChunkSchema,
  updateSosStatusSchema,
  testGuardianSchema,
} from "../validation/schemas";
import {
  audioUploadMiddleware,
  CloudinaryService,
} from "../services/cloudinaryService";
import { AppError } from "../errors/AppError";

const router = Router();

router.use(authMiddleware as any);

// SOS
router.post("/", sosRateLimiter, validateBody(sosAlertSchema), triggerSOS);

// Real Admin Emergency Alert Queue & Status Updates (Staff Only)
router.get("/alerts", requireStaff, getAlerts);
router.patch(
  "/:id/status",
  requireStaff,
  validateBody(updateSosStatusSchema),
  updateStatus,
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
router.post("/guardians/requests/:id/respond", respondToGuardianRequest);

// Trusted Contacts
router.get("/contacts", getContacts);
router.post(
  "/contacts",
  contactCreateRateLimiter,
  validateBody(trustedContactSchema),
  addContact,
);
router.put("/contacts/:id", validateBody(trustedContactSchema), updateContact);
router.delete("/contacts/:id", deleteContact);

export default router;
