import crypto from "crypto";
import { Router, Request, Response } from "express";
import { UserRepository } from "../repositories/userRepository";

const router = Router();

function safeSecretEqual(provided: string, expected: string): boolean {
  const hashA = crypto.createHash("sha256").update(provided, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

// Brevo events that indicate a permanent delivery failure or spam complaint.
// Intentionally excludes soft_bounce (temporary full inbox).
const PERMANENT_BOUNCE_EVENTS = new Set([
  "hard_bounce",
  "hardbounce",
  "blocked",
  "spam",
  "complaint",
  "invalid_email",
  "invalid",
]);

/**
 * POST /api/webhooks/brevo
 * Protected by BREVO_WEBHOOK_SECRET via header (X-Brevo-Secret or X-Webhook-Secret).
 * Disabled (503) when BREVO_WEBHOOK_SECRET is not configured.
 */
router.post("/brevo", async (req: Request, res: Response): Promise<void> => {
  const expectedSecret = process.env.BREVO_WEBHOOK_SECRET?.trim();
  if (!expectedSecret) {
    res.status(503).json({
      success: false,
      message: "Brevo webhook is not configured.",
    });
    return;
  }

  const headerSecret =
    req.header("X-Brevo-Secret") || req.header("X-Webhook-Secret") || "";

  if (!headerSecret || !safeSecretEqual(headerSecret, expectedSecret)) {
    res.status(401).end();
    return;
  }

  const payload = req.body;
  const events = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object"
      ? [payload]
      : [];
  let marked = 0;

  try {
    for (const evt of events) {
      if (!evt || typeof evt !== "object") continue;
      const eventName = String(evt.event || evt.type || "")
        .toLowerCase()
        .trim();
      const email = String(evt.email || "").toLowerCase().trim();
      if (!email || !PERMANENT_BOUNCE_EVENTS.has(eventName)) {
        continue;
      }
      const updated = await UserRepository.markEmailBounced(email);
      if (updated) marked++;
    }

    res.status(200).json({ success: true, processed: events.length, marked });
  } catch (err) {
    console.error("[Webhook:Brevo] Failed to process event:", err);
    res.status(500).json({ success: false, message: "Webhook processing error" });
  }
});

export default router;
