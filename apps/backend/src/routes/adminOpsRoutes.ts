import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import {
  AuthenticatedRequest,
  authMiddleware,
  requireStaff,
} from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import {
  adminOpsWriteRateLimiter,
  deliveriesReadRateLimiter,
  spatialReadRateLimiter,
} from "../middleware/rateLimiter";
import { db } from "../config/database";
import { SosRepository } from "../repositories/sosRepository";
import { AppError } from "../errors/AppError";
import {
  computePacketSha256,
  generateEvidencePdf,
} from "../utils/evidencePdf";

const PHONE_REGEX = /^[+()\d\s-]{7,40}$/;
const DEFAULT_RELEASES_URL =
  "https://github.com/AmanSinghKunwar/Safora/releases";
const MAX_EVIDENCE_BREADCRUMBS = 500;

function parseId(raw: string | string[]): number {
  const str = Array.isArray(raw) ? raw[0] : raw;
  const trimmed = String(str ?? "").trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new AppError("Invalid SOS alert ID", 400);
  }
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AppError("Invalid SOS alert ID", 400);
  }
  return n;
}

function serializeSosEvent(r: any) {
  return {
    id: Number(r.id),
    sosId: Number(r.sos_id),
    actorId: r.actor_id != null ? Number(r.actor_id) : null,
    actorName: r.actor_name || null,
    eventType: r.event_type,
    note: r.note || null,
    metadata: r.metadata || {},
    createdAt:
      r.created_at instanceof Date
        ? r.created_at.toISOString()
        : String(r.created_at),
  };
}

function isSafeHttpsUrl(raw: string | undefined): string {
  if (!raw) return DEFAULT_RELEASES_URL;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" ? raw : DEFAULT_RELEASES_URL;
  } catch {
    return DEFAULT_RELEASES_URL;
  }
}

const assignResponderSchema = z.object({
  responderName: z.string().trim().min(2).max(150),
  responderPhone: z
    .string()
    .trim()
    .regex(PHONE_REGEX, "Invalid responder phone number"),
});

const noteSchema = z.object({
  note: z.string().trim().min(1).max(1000),
});

const callbackSchema = z.object({
  outcome: z.enum(["answered", "no_answer", "busy", "unreachable"]),
  note: z.string().trim().max(500).optional().nullable(),
});

const falseAlarmSchema = z.object({
  reason: z.string().trim().min(3).max(500).optional().nullable(),
});

/**
 * ADM-1 & ADM-4: Registers operational staff routes directly onto sosRoutes
 * so authMiddleware runs exactly once and unknown paths return 404 (not 403).
 */
export function registerSosOpsRoutes(router: Router): void {
  router.post(
    "/:id/assign",
    requireStaff as any,
    adminOpsWriteRateLimiter,
    validateBody(assignResponderSchema),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const sosId = parseId(req.params.id);
        const alert = await SosRepository.findById(sosId);
        if (!alert || alert.is_test || alert.status === "resolved") {
          throw new AppError("Active operational SOS alert not found", 404);
        }

        const client = await db.connect();
        let eventRow: any;
        try {
          await client.query("BEGIN");
          await client.query(
            `UPDATE sos_alerts
             SET assigned_responder_name = $2,
                 assigned_responder_phone = $3
             WHERE id = $1;`,
            [sosId, req.body.responderName, req.body.responderPhone],
          );
          const ev = await client.query(
            `INSERT INTO sos_events (sos_id, actor_id, event_type, note, metadata)
             VALUES ($1, $2, 'assigned', $3, $4::jsonb)
             RETURNING id, sos_id, actor_id, event_type, note, metadata, created_at;`,
            [
              sosId,
              req.user?.id ?? null,
              `Assigned responder: ${req.body.responderName}`,
              JSON.stringify({
                responderName: req.body.responderName,
                responderPhone: req.body.responderPhone,
              }),
            ],
          );
          eventRow = ev.rows[0];
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK").catch(() => {});
          throw err;
        } finally {
          client.release();
        }

        res.status(200).json({
          success: true,
          event: serializeSosEvent(eventRow),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/:id/notes",
    requireStaff as any,
    adminOpsWriteRateLimiter,
    validateBody(noteSchema),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const sosId = parseId(req.params.id);
        const alert = await SosRepository.findById(sosId);
        if (!alert || alert.is_test) {
          throw new AppError("Operational SOS alert not found", 404);
        }
        const ev = await db.query(
          `INSERT INTO sos_events (sos_id, actor_id, event_type, note)
           VALUES ($1, $2, 'note', $3)
           RETURNING id, sos_id, actor_id, event_type, note, metadata, created_at;`,
          [sosId, req.user?.id ?? null, req.body.note],
        );
        res.status(201).json({
          success: true,
          event: serializeSosEvent(ev.rows[0]),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/:id/callback",
    requireStaff as any,
    adminOpsWriteRateLimiter,
    validateBody(callbackSchema),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const sosId = parseId(req.params.id);
        const alert = await SosRepository.findById(sosId);
        if (!alert || alert.is_test) {
          throw new AppError("Operational SOS alert not found", 404);
        }
        const ev = await db.query(
          `INSERT INTO sos_events (sos_id, actor_id, event_type, note, metadata)
           VALUES ($1, $2, 'callback_attempt', $3, $4::jsonb)
           RETURNING id, sos_id, actor_id, event_type, note, metadata, created_at;`,
          [
            sosId,
            req.user?.id ?? null,
            req.body.note || `Callback outcome: ${req.body.outcome}`,
            JSON.stringify({ outcome: req.body.outcome }),
          ],
        );
        res.status(201).json({
          success: true,
          event: serializeSosEvent(ev.rows[0]),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/:id/false-alarm",
    requireStaff as any,
    adminOpsWriteRateLimiter,
    validateBody(falseAlarmSchema),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const sosId = parseId(req.params.id);
        const alert = await SosRepository.findById(sosId);
        if (!alert || alert.is_test) {
          throw new AppError("Operational SOS alert not found", 404);
        }

        const reason = req.body.reason || "Marked as false alarm by staff";
        if (alert.is_false_alarm) {
          res.status(200).json({
            success: true,
            isFalseAlarm: true,
            alreadyFalseAlarm: true,
          });
          return;
        }
        const client = await db.connect();
        let eventRow: any;
        try {
          await client.query("BEGIN");
          const markRes = await client.query(
            `UPDATE sos_alerts
             SET is_false_alarm = TRUE
             WHERE id = $1 AND is_false_alarm = FALSE
             RETURNING id;`,
            [sosId],
          );
          if (markRes.rows.length === 0) {
            await client.query("COMMIT");
            res.status(200).json({
              success: true,
              isFalseAlarm: true,
              alreadyFalseAlarm: true,
            });
            return;
          }
          const ev = await client.query(
            `INSERT INTO sos_events (sos_id, actor_id, event_type, note, metadata)
             VALUES ($1, $2, 'false_alarm', $3, $4::jsonb)
             RETURNING id, sos_id, actor_id, event_type, note, metadata, created_at;`,
            [
              sosId,
              req.user?.id ?? null,
              reason,
              JSON.stringify({ isFalseAlarm: true }),
            ],
          );
          eventRow = ev.rows[0];
          await client.query(
            `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
             VALUES ($1, 'sos_false_alarm', 'sos_alert', $2, $3::jsonb);`,
            [
              req.user?.id ?? null,
              sosId,
              JSON.stringify({ actorRole: req.user?.role }),
            ],
          );
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK").catch(() => {});
          throw err;
        } finally {
          client.release();
        }

        res.status(200).json({
          success: true,
          isFalseAlarm: true,
          event: serializeSosEvent(eventRow),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/:id/timeline",
    requireStaff as any,
    deliveriesReadRateLimiter,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const sosId = parseId(req.params.id);
        const alert = await SosRepository.findById(sosId);
        if (!alert || alert.is_test) {
          throw new AppError("Operational SOS alert not found", 404);
        }
        const evRes = await db.query(
          `SELECT e.id, e.sos_id, e.actor_id, u.name AS actor_name, e.event_type, e.note, e.metadata, e.created_at
           FROM sos_events e
           LEFT JOIN users u ON u.id = e.actor_id
           WHERE e.sos_id = $1
           ORDER BY e.created_at ASC;`,
          [sosId],
        );
        res.status(200).json({
          success: true,
          events: evRes.rows.map(serializeSosEvent),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // ADM-4: Non-certified evidence packet (fail-closed audit log + latest 500 breadcrumbs)
  router.get(
    "/:id/evidence-packet",
    requireStaff as any,
    deliveriesReadRateLimiter,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const sosId = parseId(req.params.id);
        const alert = await SosRepository.findById(sosId);
        if (!alert || alert.is_test) {
          throw new AppError("Operational SOS alert not found", 404);
        }

        // Write audit log BEFORE returning evidence (fail closed if audit write fails)
        await db.query(
          `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
           VALUES ($1, 'evidence_packet_export', 'sos_alert', $2, $3::jsonb);`,
          [
            req.user?.id ?? null,
            sosId,
            JSON.stringify({
              actorRole: req.user?.role,
              outcome: "allowed",
              ...(alert.user_id != null
                ? { subjectUserId: Number(alert.user_id) }
                : {}),
            }),
          ],
        );

        const [eventsRes, deliveriesRes, breadcrumbsRes] = await Promise.all([
          db.query(
            `SELECT e.id, e.sos_id, e.actor_id, e.event_type, e.note, e.metadata, e.created_at, u.name AS actor_name
             FROM sos_events e
             LEFT JOIN users u ON u.id = e.actor_id
             WHERE e.sos_id = $1
             ORDER BY e.created_at ASC;`,
            [sosId],
          ),
          db.query(
            `SELECT tier, channel, status, sent_at, acked_at
             FROM alert_deliveries
             WHERE sos_id = $1
             ORDER BY created_at ASC;`,
            [sosId],
          ),
          alert.journey_id
            ? db.query(
                `SELECT lat, lng, battery, recorded_at
                 FROM (
                   SELECT ST_Y(location::geometry) AS lat,
                          ST_X(location::geometry) AS lng,
                          battery,
                          recorded_at
                   FROM journey_breadcrumbs
                   WHERE journey_id = $1
                   ORDER BY recorded_at DESC
                   LIMIT $2
                 ) latest
                 ORDER BY recorded_at ASC;`,
                [alert.journey_id, MAX_EVIDENCE_BREADCRUMBS + 1],
              )
            : Promise.resolve({ rows: [] }),
        ]);

        const rawCrumbs = breadcrumbsRes.rows;
        const breadcrumbsTruncated =
          rawCrumbs.length > MAX_EVIDENCE_BREADCRUMBS;
        const breadcrumbs = (
          breadcrumbsTruncated
            ? rawCrumbs.slice(rawCrumbs.length - MAX_EVIDENCE_BREADCRUMBS)
            : rawCrumbs
        ).map((b: any) => ({
          lat: Number(b.lat),
          lng: Number(b.lng),
          battery: b.battery != null ? Number(b.battery) : null,
          recordedAt:
            b.recorded_at instanceof Date
              ? b.recorded_at.toISOString()
              : String(b.recorded_at),
        }));

        const disclaimer = "Generated by Safora; not certified evidence.";
        const generatedAt = new Date().toISOString();
        const packet = {
          alert: {
            id: Number(alert.id),
            status: alert.status,
            source: alert.source,
            latitude: Number(alert.latitude),
            longitude: Number(alert.longitude),
            batteryPercentage: alert.battery_percentage ?? null,
            audioUrl: alert.audio_url || null,
            isFalseAlarm: Boolean(alert.is_false_alarm),
            createdAt:
              alert.created_at instanceof Date
                ? alert.created_at.toISOString()
                : String(alert.created_at),
            resolvedAt: alert.resolved_at
              ? alert.resolved_at instanceof Date
                ? alert.resolved_at.toISOString()
                : String(alert.resolved_at)
              : null,
          },
          deliveries: deliveriesRes.rows.map((d: any) => ({
            tier: Number(d.tier),
            channel: d.channel,
            status: d.status,
            sentAt: d.sent_at ? new Date(d.sent_at).toISOString() : null,
            ackedAt: d.acked_at ? new Date(d.acked_at).toISOString() : null,
          })),
          timeline: eventsRes.rows.map(serializeSosEvent),
          breadcrumbs,
          breadcrumbsTruncated,
        };
        const sha256Checksum = computePacketSha256(packet);

        if (String(req.query.format || "").toLowerCase() === "pdf") {
          const pdfBuffer = generateEvidencePdf({
            disclaimer,
            generatedAt,
            sha256Checksum,
            packet,
          });
          res.setHeader("Content-Type", "application/pdf");
          res.setHeader(
            "Content-Disposition",
            `attachment; filename="safora-sos-${sosId}-evidence.pdf"`,
          );
          res.setHeader("X-Evidence-SHA256", sha256Checksum);
          res.status(200).send(pdfBuffer);
          return;
        }

        res.status(200).json({
          success: true,
          disclaimer,
          generatedAt,
          sha256Checksum,
          packet,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // ADM-5 (prep): OASIS CAP 1.2 XML manual export (NOT connected to live 112 ERSS CAD)
  router.get(
    "/:id/cap",
    requireStaff as any,
    deliveriesReadRateLimiter,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const sosId = parseId(req.params.id);
        const alert = await SosRepository.findById(sosId);
        if (!alert || alert.is_test) {
          throw new AppError("Operational SOS alert not found", 404);
        }

        await db.query(
          `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
           VALUES ($1, 'cap_xml_export', 'sos_alert', $2, $3::jsonb);`,
          [
            req.user?.id ?? null,
            sosId,
            JSON.stringify({
              actorRole: req.user?.role,
              outcome: "allowed",
              format: "cap-1.2",
              ...(alert.user_id != null
                ? { subjectUserId: Number(alert.user_id) }
                : {}),
            }),
          ],
        );

        const escXml = (v: unknown) =>
          String(v ?? "")
            .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&apos;");

        const formatCapTimestamp = (raw: unknown): string => {
          const parsed =
            raw instanceof Date
              ? raw
              : raw
                ? new Date(String(raw))
                : new Date();
          const d = Number.isFinite(parsed.getTime()) ? parsed : new Date();
          // OASIS CAP 1.2 §3.3.2 forbids fractional seconds and 'Z' — requires explicit numeric offset
          return d.toISOString().replace(/\.\d{3}Z$/, "+00:00");
        };

        const origSent = formatCapTimestamp(alert.created_at);
        const isResolved = alert.status === "resolved";
        const isFalseAlarm = Boolean(alert.is_false_alarm);
        const sentCap = isResolved && alert.resolved_at
          ? formatCapTimestamp(alert.resolved_at)
          : origSent;
        const lat = Number(alert.latitude);
        const lng = Number(alert.longitude);
        const hasCoords =
          Number.isFinite(lat) &&
          Number.isFinite(lng) &&
          (lat !== 0 || lng !== 0);
        const msgType = isResolved ? "Cancel" : "Alert";
        const sender = escXml(
          process.env.CAP_SENDER_EMAIL || "dispatch@safora.local",
        );
        const identifier = isResolved
          ? `safora-sos-${sosId}-cancel`
          : `safora-sos-${sosId}`;

        const xml = [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">',
          `  <identifier>${identifier}</identifier>`,
          `  <sender>${sender}</sender>`,
          `  <sent>${escXml(sentCap)}</sent>`,
          `  <status>Actual</status>`,
          `  <msgType>${msgType}</msgType>`,
          `  <scope>Restricted</scope>`,
          `  <restriction>Authorized control-room and 112 ERSS dispatch personnel only.</restriction>`,
          `  <note>Manual CAP 1.2 export from Safora; not transmitted to live 112 ERSS CAD.</note>`,
          isResolved
            ? `  <references>${sender},safora-sos-${sosId},${escXml(origSent)}</references>`
            : "",
          `  <info>`,
          `    <category>Safety</category>`,
          `    <event>Personal Safety SOS Alert</event>`,
          `    <urgency>${isResolved || isFalseAlarm ? "Past" : "Immediate"}</urgency>`,
          `    <severity>${isFalseAlarm ? "Minor" : "Severe"}</severity>`,
          `    <certainty>${isFalseAlarm ? "Unlikely" : "Observed"}</certainty>`,
          `    <headline>${escXml(`Safora SOS #${sosId} (${alert.source || "user"})`)}</headline>`,
          `    <description>${escXml(
            `Status: ${alert.status}. Battery: ${alert.battery_percentage ?? "unknown"}%. Exported manually for CAD/control-room review.`,
          )}</description>`,
          hasCoords
            ? `    <area>\n      <areaDesc>Citizen GPS coordinates</areaDesc>\n      <circle>${lat.toFixed(5)},${lng.toFixed(5)} 0.1</circle>\n    </area>`
            : "",
          `  </info>`,
          `</alert>`,
        ]
          .filter(Boolean)
          .join("\n");

        res.setHeader("Content-Type", "application/cap+xml; charset=utf-8");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="safora-sos-${sosId}.cap.xml"`,
        );
        res.status(200).send(xml);
      } catch (err) {
        next(err);
      }
    },
  );
}

// ---- ADM-3: Response-Time Analytics & CSV Export ----
export const analyticsRouter = Router();
analyticsRouter.use(authMiddleware as any);
analyticsRouter.use(requireStaff as any);
analyticsRouter.use(deliveriesReadRateLimiter);

analyticsRouter.get(
  "/response-times",
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const [summaryRes, ackTimeRes, hourRes, dayRes] = await Promise.all([
        db.query(
          `SELECT
             COUNT(*)::int AS total_alerts,
             COUNT(*) FILTER (WHERE status = 'resolved')::int AS resolved_alerts,
             COUNT(*) FILTER (WHERE is_false_alarm = TRUE)::int AS false_alarm_count,
             AVG(EXTRACT(EPOCH FROM (resolved_at - created_at))) FILTER (WHERE resolved_at IS NOT NULL AND resolved_at >= created_at) AS avg_resolve_sec
           FROM sos_alerts
           WHERE COALESCE(is_test, FALSE) = FALSE;`,
        ),
        db.query(
          `SELECT
             AVG(EXTRACT(EPOCH FROM (es.acked_at - sa.created_at))) FILTER (WHERE es.acked_at IS NOT NULL AND es.acked_at >= sa.created_at) AS avg_ack_sec,
             COUNT(*) FILTER (WHERE es.acked_at IS NOT NULL)::int AS acked_cnt,
             COUNT(*)::int AS total_cnt
           FROM sos_alerts sa
           LEFT JOIN sos_escalation_state es ON es.sos_id = sa.id
           WHERE COALESCE(sa.is_test, FALSE) = FALSE;`,
        ),
        db.query(
          `SELECT EXTRACT(HOUR FROM (created_at AT TIME ZONE 'Asia/Kolkata'))::int AS hour, COUNT(*)::int AS count
           FROM sos_alerts
           WHERE COALESCE(is_test, FALSE) = FALSE
           GROUP BY hour
           ORDER BY hour ASC;`,
        ),
        db.query(
          `SELECT EXTRACT(DOW FROM (created_at AT TIME ZONE 'Asia/Kolkata'))::int AS day, COUNT(*)::int AS count
           FROM sos_alerts
           WHERE COALESCE(is_test, FALSE) = FALSE
           GROUP BY day
           ORDER BY day ASC;`,
        ),
      ]);

      const s = summaryRes.rows[0] || {};
      const a = ackTimeRes.rows[0] || {};
      const total = Number(s.total_alerts || 0);
      const falseCount = Number(s.false_alarm_count || 0);
      const ackTotal = Number(a.total_cnt ?? total);

      const analytics = {
        totalAlerts: total,
        resolvedAlerts: Number(s.resolved_alerts || 0),
        falseAlarmCount: falseCount,
        falseAlarmRate: total > 0 ? Number((falseCount / total).toFixed(3)) : 0,
        avgTimeToAckSec:
          a.avg_ack_sec != null ? Math.round(Number(a.avg_ack_sec)) : null,
        avgTimeToResolveSec:
          s.avg_resolve_sec != null ? Math.round(Number(s.avg_resolve_sec)) : null,
        guardianAckRate:
          ackTotal > 0 ? Number((Number(a.acked_cnt || 0) / ackTotal).toFixed(3)) : 0,
        byHour: hourRes.rows.map((r: any) => ({
          hour: Number(r.hour),
          count: Number(r.count),
        })),
        byDayOfWeek: dayRes.rows.map((r: any) => ({
          day: Number(r.day),
          count: Number(r.count),
        })),
      };

      if (String(req.query.format || "").toLowerCase() === "csv") {
        const lines = [
          "metric,value",
          `total_alerts,${analytics.totalAlerts}`,
          `resolved_alerts,${analytics.resolvedAlerts}`,
          `false_alarm_count,${analytics.falseAlarmCount}`,
          `false_alarm_rate,${analytics.falseAlarmRate}`,
          `avg_time_to_ack_sec,${analytics.avgTimeToAckSec ?? ""}`,
          `avg_time_to_resolve_sec,${analytics.avgTimeToResolveSec ?? ""}`,
          `guardian_ack_rate,${analytics.guardianAckRate}`,
          ...analytics.byHour.map(
            (h: { hour: number; count: number }) => `hour_${h.hour},${h.count}`,
          ),
          ...analytics.byDayOfWeek.map(
            (d: { day: number; count: number }) => `dow_${d.day},${d.count}`,
          ),
        ];
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader(
          "Content-Disposition",
          'attachment; filename="safora-response-times.csv"',
        );
        res.status(200).send(lines.join("\n"));
        return;
      }

      res.status(200).json({ success: true, analytics });
    } catch (err) {
      next(err);
    }
  },
);

// ---- ENG-7: Public App Version Check ----
export const appMetaRouter = Router();

appMetaRouter.get(
  "/version",
  spatialReadRateLimiter,
  (_req: Request, res: Response) => {
    res.status(200).json({
      success: true,
      latestVersion: process.env.APP_LATEST_VERSION || "2.0.0",
      minSupportedVersion: process.env.APP_MIN_SUPPORTED_VERSION || "1.0.0",
      criticalUpdate: process.env.APP_CRITICAL_UPDATE === "true",
      releasesUrl: isSafeHttpsUrl(process.env.APP_RELEASES_URL),
    });
  },
);
