import crypto from "crypto";
import { Router, Response, NextFunction } from "express";
import { AuthenticatedRequest, authMiddleware } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import {
  chatMediaRateLimiter,
  chatMessageRateLimiter,
  deliveriesReadRateLimiter,
} from "../middleware/rateLimiter";
import {
  muteThreadSchema,
  openThreadSchema,
  reportMessageSchema,
  sendMessageSchema,
} from "../validation/schemas";
import { ChatService, CHT1_QUICK_REPLIES } from "../services/chatService";
import { db } from "../config/database";
import {
  chatMediaUploadMiddleware,
  CloudinaryService,
} from "../services/cloudinaryService";
import {
  broadcastChatDeleted,
  broadcastChatMessage,
  broadcastChatRead,
  evictUserFromChatRooms,
} from "../sockets/journeySocket";
import { AppError } from "../errors/AppError";

function parsePosInt(raw: string | string[]): number {
  const str = Array.isArray(raw) ? raw[0] : raw;
  if (!/^\d+$/.test(String(str).trim())) {
    throw new AppError("Invalid ID parameter", 400);
  }
  const n = Number(str);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AppError("Invalid ID parameter", 400);
  }
  return n;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(raw: string | string[]): string {
  const str = Array.isArray(raw) ? raw[0] : raw;
  if (!UUID_RE.test(str)) {
    throw new AppError("Invalid thread ID", 400);
  }
  return str;
}

export const contactsRouter = Router();
contactsRouter.use(authMiddleware as any);

contactsRouter.get(
  "/",
  deliveriesReadRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      await ChatService.syncAcceptedGuardiansForUser(req.user.id).catch(() => {});
      const contacts = await ChatService.listContacts(req.user.id);
      res.status(200).json({ success: true, contacts });
    } catch (err) {
      next(err);
    }
  },
);

contactsRouter.post(
  "/:userId/request",
  deliveriesReadRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const targetId = parsePosInt(req.params.userId);
      const result = await ChatService.requestContact(req.user.id, targetId);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  },
);

contactsRouter.post(
  "/:userId/accept",
  deliveriesReadRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const requesterId = parsePosInt(req.params.userId);
      const result = await ChatService.acceptContact(req.user.id, requesterId);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  },
);

contactsRouter.post(
  "/:userId/block",
  deliveriesReadRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const targetId = parsePosInt(req.params.userId);
      await ChatService.blockContact(req.user.id, targetId);
      // C3: Evict blocked user ONLY from chat rooms shared with the blocker
      const minId = Math.min(Number(req.user.id), targetId);
      const maxId = Math.max(Number(req.user.id), targetId);
      const sharedThreadsRes = await db
        .query(
          `SELECT id FROM threads
           WHERE (kind = 'direct' AND LEAST(user_a, user_b) = $1 AND GREATEST(user_a, user_b) = $2)
              OR (kind = 'journey' AND ref_id IN (SELECT id FROM journeys WHERE user_id = $3))
              OR (kind = 'sos' AND ref_id IN (SELECT id FROM sos_alerts WHERE user_id = $3));`,
          [minId, maxId, Number(req.user.id)],
        )
        .catch(() => ({ rows: [] as any[] }));
      const sharedThreadIds = (sharedThreadsRes?.rows || []).map((r: any) =>
        String(r.id),
      );
      if (sharedThreadIds.length > 0) {
        evictUserFromChatRooms(targetId, sharedThreadIds).catch(() => {});
      }
      res.status(200).json({ success: true, blocked: true });
    } catch (err) {
      next(err);
    }
  },
);

export const threadsRouter = Router();
threadsRouter.use(authMiddleware as any);

threadsRouter.get("/quick-replies", (_req, res: Response) => {
  res.status(200).json({ success: true, quickReplies: CHT1_QUICK_REPLIES });
});

threadsRouter.post(
  "/open",
  deliveriesReadRateLimiter,
  validateBody(openThreadSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const thread = await ChatService.openOrGetThread({
        kind: req.body.kind,
        refId: req.body.refId ?? null,
        peerUserId: req.body.peerUserId ?? null,
        requesterId: req.user.id,
        requesterRole: req.user.role,
      });
      res.status(200).json({ success: true, thread });
    } catch (err) {
      next(err);
    }
  },
);

threadsRouter.get(
  "/:id/messages",
  deliveriesReadRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const threadId = assertUuid(req.params.id);
      const messages = await ChatService.listMessages({
        threadId,
        requesterId: req.user.id,
        requesterRole: req.user.role,
        limit: Number(req.query.limit) || 100,
      });
      res.status(200).json({ success: true, messages });
    } catch (err) {
      next(err);
    }
  },
);

threadsRouter.post(
  "/:id/messages",
  chatMessageRateLimiter,
  validateBody(sendMessageSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const threadId = assertUuid(req.params.id);
      const { message, duplicate } = await ChatService.sendMessage({
        threadId,
        senderId: req.user.id,
        senderRole: req.user.role,
        clientId: req.body.clientId,
        kind: req.body.kind,
        body: req.body.body,
      });
      if (!duplicate) {
        broadcastChatMessage(threadId, message);
      }
      res.status(duplicate ? 200 : 201).json({
        success: true,
        duplicate,
        message,
      });
    } catch (err) {
      next(err);
    }
  },
);

threadsRouter.post(
  "/:id/media",
  chatMediaRateLimiter,
  chatMediaUploadMiddleware.single("media"),
  async (req: any, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const threadId = assertUuid(req.params.id);
      if (!req.file) throw new AppError("No media file provided", 400);

      const clientId = String(req.body?.clientId || crypto.randomUUID());
      if (!UUID_RE.test(clientId)) {
        throw new AppError("Invalid clientId UUID", 400);
      }

      const isImageMime = String(req.file.mimetype || "")
        .toLowerCase()
        .startsWith("image/");
      let seconds: number | null = null;
      const rawSeconds = req.body?.seconds;
      if (
        !isImageMime &&
        rawSeconds !== undefined &&
        rawSeconds !== null &&
        String(rawSeconds).trim() !== ""
      ) {
        const parsedSec = Number(rawSeconds);
        if (!Number.isFinite(parsedSec) || parsedSec < 0 || parsedSec > 120) {
          throw new AppError("Voice notes must be between 0 and 120 seconds.", 400);
        }
        seconds = Math.round(parsedSec);
      }

      // H3: Check access AND closed_at BEFORE uploading to Cloudinary
      const { thread } = await ChatService.assertThreadAccess(
        threadId,
        req.user.id,
        req.user.role,
      );
      if (thread.closed_at && new Date(thread.closed_at).getTime() <= Date.now()) {
        throw new AppError(
          "This thread is closed (24 hours after the walk/SOS ended).",
          403,
        );
      }
      await ChatService.assertMediaQuota(req.user.id, seconds);

      const uploaded = await CloudinaryService.uploadChatMedia(
        req.file.buffer,
        req.file.mimetype,
        req.user.id,
      );
      const kind = uploaded.resourceType === "image" ? "image" : "voice";
      const caption =
        typeof req.body?.caption === "string"
          ? req.body.caption.trim().slice(0, 200) || null
          : null;

      try {
        const { message, duplicate } = await ChatService.sendMessage({
          threadId,
          senderId: req.user.id,
          senderRole: req.user.role,
          clientId,
          kind,
          body: caption,
          media: {
            publicId: uploaded.publicId,
            resourceType: uploaded.resourceType,
            format: uploaded.format,
            url: uploaded.url,
            bytes: uploaded.bytes,
            seconds,
          },
        });
        if (duplicate) {
          // Clean up duplicate upload so Cloudinary never accumulates orphans
          CloudinaryService.deleteChatMedia(
            uploaded.publicId,
            uploaded.resourceType,
          ).catch(() => {});
        } else {
          broadcastChatMessage(threadId, message);
        }
        res.status(duplicate ? 200 : 201).json({ success: true, duplicate, message });
      } catch (persistErr) {
        CloudinaryService.deleteChatMedia(
          uploaded.publicId,
          uploaded.resourceType,
        ).catch(() => {});
        throw persistErr;
      }
    } catch (err) {
      next(err);
    }
  },
);

threadsRouter.post(
  "/:id/read",
  deliveriesReadRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const threadId = assertUuid(req.params.id);
      const updated = await ChatService.markThreadRead(
        threadId,
        req.user.id,
        req.user.role,
      );
      if (updated > 0) {
        broadcastChatRead(threadId, req.user.id);
      }
      res.status(200).json({ success: true, updated });
    } catch (err) {
      next(err);
    }
  },
);

threadsRouter.patch(
  "/:id/mute",
  deliveriesReadRateLimiter,
  validateBody(muteThreadSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const threadId = assertUuid(req.params.id);
      await ChatService.muteThread(
        threadId,
        req.user.id,
        req.body.muted,
        req.user.role,
      );
      res.status(200).json({ success: true, muted: req.body.muted });
    } catch (err) {
      next(err);
    }
  },
);

threadsRouter.delete(
  "/messages/:messageId",
  deliveriesReadRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const msgId = parsePosInt(req.params.messageId);
      const { threadId, deleted } = await ChatService.deleteMessage(
        msgId,
        req.user.id,
      );
      broadcastChatDeleted(threadId, msgId);
      res.status(200).json({ success: true, deleted });
    } catch (err) {
      next(err);
    }
  },
);

threadsRouter.post(
  "/messages/:messageId/report",
  deliveriesReadRateLimiter,
  validateBody(reportMessageSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const msgId = parsePosInt(req.params.messageId);
      const result = await ChatService.reportMessage(
        msgId,
        req.user.id,
        req.body.reason,
        req.user.role,
      );
      res.status(201).json({
        success: true,
        message: "Message reported to moderators.",
        ...result,
      });
    } catch (err) {
      next(err);
    }
  },
);
