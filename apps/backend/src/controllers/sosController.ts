import { Response, NextFunction } from "express";
import { AuthenticatedRequest } from "../middleware/auth";
import { SosService } from "../services/sosService";
import { GuardianInviteService } from "../services/guardianInviteService";
import { EscalationService } from "../services/escalationService";
import { processSosAudioChunk } from "../services/sosAudioService";
import { AppError } from "../errors/AppError";

function maskEmail(email?: string | null): string | undefined {
  if (!email) return undefined;
  const trimmed = String(email).trim();
  const atIdx = trimmed.indexOf("@");
  if (atIdx <= 0) return "***";
  return `${trimmed.slice(0, 1)}***${trimmed.slice(atIdx)}`;
}

function maskPhone(phone?: string | null): string | undefined {
  if (!phone) return undefined;
  const digits = String(phone).trim();
  return digits.length <= 4 ? "••••" : `••••••${digits.slice(-4)}`;
}

function parsePositiveIntId(raw: unknown, label = "ID"): number {
  if (typeof raw !== "string" && typeof raw !== "number") {
    throw new AppError(`Invalid ${label}`, 400);
  }
  if (typeof raw === "string" && !/^\d+$/.test(raw.trim())) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  return n;
}

export async function triggerSOS(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);

    const body = req.body || {};
    const requestedIsTest = Boolean(body.is_test ?? body.isTest);
    const isStaff = req.user.role === "admin" || req.user.role === "moderator";
    // V2 Phase 3: Drills are strictly isolated from staff (skipStaff: true) and never coerced into a real SOS.
    const isTest = requestedIsTest;
    const requestedSource = body.source;
    const allowedCitizenSources = new Set([
      "user",
      "lockscreen_notification",
      "guard_notification",
      "shake",
      "quick_tile",
      "widget",
      "volume_pattern",
      "accessibility_button",
    ]);
    const source = isTest
      ? "test"
      : isStaff
        ? requestedSource || "user"
        : allowedCitizenSources.has(requestedSource)
          ? requestedSource
          : "user";

    const result = await SosService.triggerSOS({
      userId: req.user.id,
      latitude: body.latitude,
      longitude: body.longitude,
      accuracy: body.accuracy,
      batteryPercentage: body.battery_percentage,
      journeyId: body.journey_id ?? body.journeyId,
      audioUrl: body.audio_url || body.audioUrl,
      isTest,
      source,
      clientAlertId: body.client_alert_id ?? body.clientAlertId ?? null,
    });

    res.status(201).json({
      success: true,
      message: "Emergency SOS dispatched",
      ...result,
    });
  } catch (err) {
    next(err);
  }
}

export async function getContacts(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);

    const contacts = await SosService.getContacts(req.user.id);
    res.status(200).json({
      success: true,
      count: contacts.length,
      contacts,
    });
  } catch (err) {
    next(err);
  }
}

export async function addContact(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);

    const contact = await SosService.addContact(req.user.id, req.body);
    res.status(201).json({
      success: true,
      message: "Trusted contact added",
      contact,
    });
  } catch (err) {
    next(err);
  }
}

export async function updateContact(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);

    const contactId = parsePositiveIntId(req.params.id, "contact ID");
    const contact = await SosService.updateContact(
      req.user.id,
      contactId,
      req.body,
    );
    res.status(200).json({
      success: true,
      message: "Trusted contact updated",
      contact,
    });
  } catch (err) {
    next(err);
  }
}

export async function deleteContact(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);

    const contactId = parsePositiveIntId(req.params.id, "contact ID");
    await SosService.deleteContact(req.user.id, contactId);
    res.status(200).json({
      success: true,
      message: "Contact removed",
    });
  } catch (err) {
    next(err);
  }
}

export async function resendContactInvite(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const contactId = parsePositiveIntId(req.params.id, "contact ID");
    const result = await GuardianInviteService.resendInvite(
      req.user.id,
      contactId,
    );
    res.status(200).json({
      success: true,
      message: "Guardian invitation resent.",
      ...result,
    });
  } catch (err) {
    next(err);
  }
}

export async function checkGuardian(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query =
      (req.query.email as string) || (req.query.query as string) || "";
    const result = await SosService.checkGuardianAccount(query);
    res.status(200).json({
      success: true,
      exists: result.exists,
    });
  } catch (err) {
    next(err);
  }
}

export async function testGuardian(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);

    const result = await SosService.testGuardianAlert(req.user.id, {
      contactId: req.body.contactId,
    });
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function getNotifications(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);

    const rawLimit = parseInt(String(req.query.limit || "50"), 10);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(100, Math.max(1, rawLimit))
      : 50;
    const rawPage = parseInt(String(req.query.page || "1"), 10);
    const page = Number.isFinite(rawPage) ? Math.max(1, rawPage) : 1;
    const offset = (page - 1) * limit;

    const { notifications, totalCount } =
      await SosService.getNotificationsPaginated(req.user.id, limit, offset);

    res.status(200).json({
      success: true,
      count: notifications.length,
      notifications,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages: Math.ceil(totalCount / limit) || 1,
        hasNextPage: page * limit < totalCount,
        hasPrevPage: page > 1,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function markNotificationRead(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);

    const notificationId = parsePositiveIntId(req.params.id, "notification ID");
    await SosService.markNotificationRead(req.user.id, notificationId);
    res.status(200).json({
      success: true,
      message: "Notification marked as read",
    });
  } catch (err) {
    next(err);
  }
}

export async function markAllNotificationsRead(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);

    const count = await SosService.markAllNotificationsRead(req.user.id);
    res.status(200).json({
      success: true,
      message: `${count} notifications marked as read`,
    });
  } catch (err) {
    next(err);
  }
}

export async function deleteNotification(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);

    const notificationId = parsePositiveIntId(req.params.id, "notification ID");
    const deleted = await SosService.deleteNotification(
      req.user.id,
      notificationId,
    );
    if (!deleted) {
      throw new AppError("Notification not found", 404);
    }
    res.status(200).json({
      success: true,
      deletedCount: 1,
      message: "Notification deleted",
    });
  } catch (err) {
    next(err);
  }
}

export async function deleteNotificationsBatch(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);

    const rawIds = req.body?.ids;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      throw new AppError("Provide at least one notification ID", 400);
    }
    if (rawIds.length > 200) {
      throw new AppError("Maximum 200 notifications per batch delete", 400);
    }
    const ids = Array.from(
      new Set(
        rawIds.map((raw) => parsePositiveIntId(String(raw), "notification ID")),
      ),
    );
    const deletedCount = await SosService.deleteNotificationsBatch(
      req.user.id,
      ids,
    );
    res.status(200).json({
      success: true,
      deletedCount,
      message: `${deletedCount} notification(s) deleted`,
    });
  } catch (err) {
    next(err);
  }
}

export async function clearAllNotifications(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);

    const deletedCount = await SosService.clearAllNotifications(req.user.id);
    res.status(200).json({
      success: true,
      deletedCount,
      message: `${deletedCount} notification(s) cleared`,
    });
  } catch (err) {
    next(err);
  }
}

export async function attachAudio(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);

    const audioUrl = req.body.audio_url || req.body.audioUrl;
    if (!audioUrl) {
      throw new AppError("Audio URL is required", 400);
    }

    const alertId = parsePositiveIntId(req.params.id, "SOS alert ID");
    const alert = await SosService.attachAudio(alertId, req.user.id, audioUrl);

    res.status(200).json({
      success: true,
      message: "Audio evidence attached to SOS alert",
      alert,
    });
  } catch (err) {
    next(err);
  }
}

export async function streamAudioChunk(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);

    const rawAlertId = req.params.id ?? req.body.alertId ?? req.body.alert_id;
    if (!rawAlertId) {
      throw new AppError("Alert ID is required", 400);
    }
    const alertId = parsePositiveIntId(rawAlertId, "SOS alert ID");

    const result = await processSosAudioChunk({
      alertId,
      userId: req.user.id,
      userRole: req.user.role,
      seq: Number(req.body.seq),
      totalChunksExpected: req.body.totalChunksExpected
        ? Number(req.body.totalChunksExpected)
        : undefined,
      durationSec: req.body.durationSec
        ? Number(req.body.durationSec)
        : undefined,
      sampleRate: req.body.sampleRate ? Number(req.body.sampleRate) : undefined,
      mimeType: req.body.mimeType,
      data: req.body.data,
      isLast: Boolean(req.body.isLast),
    });

    res.status(200).json({
      message: "Audio chunk processed",
      ...result,
    });
  } catch (err) {
    next(err);
  }
}

export async function getAlerts(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawLimit = parseInt(String(req.query.limit || "100"), 10);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(200, Math.max(1, rawLimit))
      : 100;
    const rawPage = parseInt(String(req.query.page || "1"), 10);
    const page = Number.isFinite(rawPage) ? Math.max(1, rawPage) : 1;
    const offset = (page - 1) * limit;
    const status = req.query.status as string | undefined;

    // Always isolate drill alerts (is_test = true) from the staff alert queue
    const { alerts, totalCount } = await SosService.getAllAlertsPaginated(
      limit,
      offset,
      status,
      false,
    );
    const isModerator = req.user?.role === "moderator";
    const formattedAlerts = isModerator
      ? alerts.map((a) => ({
          ...a,
          userPhone: maskPhone(a.userPhone),
          userEmail: maskEmail(a.userEmail),
        }))
      : alerts;
    res.status(200).json({
      success: true,
      count: formattedAlerts.length,
      alerts: formattedAlerts,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages: Math.ceil(totalCount / limit) || 1,
        hasNextPage: page * limit < totalCount,
        hasPrevPage: page > 1,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function updateStatus(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const alertId = parsePositiveIntId(req.params.id, "SOS alert ID");
    const updated = await SosService.updateStatus(
      alertId,
      req.body.status,
      req.user?.id != null ? Number(req.user.id) : undefined,
    );
    res.status(200).json({
      success: true,
      message: `SOS alert status updated to ${req.body.status}`,
      alert: updated,
    });
  } catch (err) {
    next(err);
  }
}

export async function getPendingGuardianRequests(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const requests = await SosService.getPendingGuardianRequests(req.user.id);
    res.status(200).json({
      success: true,
      requests,
    });
  } catch (err) {
    next(err);
  }
}

export async function getWardsForGuardian(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const wards = await SosService.getWardsForGuardian(req.user.id);
    res.status(200).json({
      success: true,
      wards,
    });
  } catch (err) {
    next(err);
  }
}

export async function respondToGuardianRequest(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const action = req.body.action;
    if (action !== "accept" && action !== "decline") {
      throw new AppError("Action must be 'accept' or 'decline'", 400);
    }
    const contactId = parsePositiveIntId(req.params.id, "guardian request ID");
    const updated = await SosService.respondToGuardianRequest(
      contactId,
      req.user.id,
      action,
    );
    res.status(200).json({
      success: true,
      message: `Guardian request ${action}ed successfully`,
      contact: updated,
    });
  } catch (err) {
    next(err);
  }
}

export async function acknowledgeSosAlert(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const sosId = parsePositiveIntId(req.params.id, "SOS alert ID");
    const result = await EscalationService.acknowledgeAlert({
      sosId,
      guardianUserId: Number(req.user.id),
      userRole: req.user.role,
    });
    res.status(200).json({
      success: true,
      message: result.alreadyAcked
        ? "Alert was already acknowledged"
        : "Acknowledged! Escalation ladder paused.",
      ...result,
    });
  } catch (err) {
    next(err);
  }
}

export async function reportSmsStatus(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const sosId = parsePositiveIntId(req.params.id, "SOS alert ID");
    const result = await EscalationService.recordSmsStatus({
      sosId,
      userId: Number(req.user.id),
      results: req.body.results,
    });
    res.status(200).json({
      success: true,
      ...result,
    });
  } catch (err) {
    next(err);
  }
}

export async function getSosDeliveries(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const sosId = parsePositiveIntId(req.params.id, "SOS alert ID");
    const data = await EscalationService.getDeliveryStatus(
      sosId,
      Number(req.user.id),
      req.user.role,
    );
    res.status(200).json({
      success: true,
      ...data,
    });
  } catch (err) {
    next(err);
  }
}
