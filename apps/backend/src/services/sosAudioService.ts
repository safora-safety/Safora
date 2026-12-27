import { db } from "../config/database";
import { AppError } from "../errors/AppError";
import { SosRepository } from "../repositories/sosRepository";
import { broadcastSosLiveAudioChunk } from "../sockets/journeySocket";
import { AudioStitcherService } from "./audioStitcherService";

export interface ProcessAudioChunkInput {
  alertId: string | number;
  userId: string | number;
  userRole?: string;
  seq: number;
  totalChunksExpected?: number;
  durationSec?: number;
  mimeType?: string;
  data: string;
  isLast: boolean;
  sampleRate?: number;
}

const CHUNK_DEDUP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_SEEN_CHUNKS = 2000;
const seenAudioChunks = new Map<string, number>();

function isDuplicateAudioChunk(
  alertId: number,
  seq: number,
  isLast = false,
): boolean {
  const now = Date.now();
  const key = `${alertId}:${seq}:${isLast ? 1 : 0}`;
  const seenAt = seenAudioChunks.get(key);
  if (seenAt !== undefined && now - seenAt < CHUNK_DEDUP_TTL_MS) {
    return true;
  }
  if (seenAudioChunks.size >= MAX_SEEN_CHUNKS) {
    for (const [k, ts] of seenAudioChunks) {
      if (now - ts >= CHUNK_DEDUP_TTL_MS) {
        seenAudioChunks.delete(k);
      }
    }
    while (seenAudioChunks.size >= MAX_SEEN_CHUNKS) {
      const oldestKey = seenAudioChunks.keys().next().value;
      if (oldestKey === undefined) break;
      seenAudioChunks.delete(oldestKey);
    }
  }
  seenAudioChunks.delete(key);
  seenAudioChunks.set(key, now);
  return false;
}

export function clearSosAudioDedupCache(): void {
  seenAudioChunks.clear();
}

export async function processSosAudioChunk(
  data: ProcessAudioChunkInput,
): Promise<{ success: boolean; seq: number; alertId: number }> {
  const alertIdNum = Number(data.alertId);
  if (!Number.isSafeInteger(alertIdNum) || alertIdNum <= 0) {
    throw new AppError("Invalid alert ID", 400);
  }

  let alert = await SosRepository.findById(alertIdNum);
  if (!alert) {
    // Rapid DB commit grace retry (protects against sub-second timing differences between HTTP SOS creation and first chunk)
    for (let i = 0; i < 4 && !alert; i++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      alert = await SosRepository.findById(alertIdNum);
    }
  }

  if (!alert) {
    throw new AppError("SOS alert not found", 404);
  }

  const isOwner =
    String(alert.user_id) === String(data.userId) ||
    Number(alert.user_id) === Number(data.userId);
  const isStaff = data.userRole === "admin" || data.userRole === "moderator";

  if (!isOwner && !isStaff) {
    throw new AppError(
      "Forbidden: Cannot stream audio for unowned SOS alert",
      403,
    );
  }

  if (isDuplicateAudioChunk(alertIdNum, data.seq, Boolean(data.isLast))) {
    return {
      success: true,
      seq: data.seq,
      alertId: alertIdNum,
    };
  }

  console.log(
    `[AudioStream] Ingested live audio slice #${data.seq} for alert ${alertIdNum} (${data.durationSec || 5}s, isLast=${Boolean(data.isLast)})`,
  );

  // For drills, only notified accepted guardians (never staff); for real SOS, accepted guardians + staff
  const isTest = Boolean(alert.is_test);
  let guardianUserIds: (string | number)[] = [];
  if (alert.user_id != null) {
    if (isTest) {
      const notifiedRes = await db
        .query(
          `SELECT DISTINCT tc.guardian_user_id AS id
           FROM alert_deliveries ad
           JOIN trusted_contacts tc ON tc.id = ad.contact_id
           JOIN users u ON u.id = tc.guardian_user_id
           WHERE ad.sos_id = $1
             AND tc.status = 'accepted'
             AND tc.guardian_user_id IS NOT NULL
             AND u.is_active IS NOT FALSE
             AND u.email_verified_at IS NOT NULL;`,
          [alertIdNum],
        )
        .catch(() => ({ rows: [] as any[] }));
      guardianUserIds = notifiedRes.rows.map((r: any) => r.id);
    } else {
      guardianUserIds = await SosRepository.findGuardianUserIds(alert.user_id);
    }
  }

  // 1. Instantly forward live audio slice to alert room, staff, and (for real SOS) accepted guardians
  broadcastSosLiveAudioChunk({
    alertId: alertIdNum,
    seq: data.seq,
    totalChunksExpected: data.totalChunksExpected,
    durationSec: data.durationSec,
    mimeType: data.mimeType,
    data: data.data,
    isLast: data.isLast,
    isTest,
    guardianUserIds,
  });

  // 2. Disk staging & server watchdog management (auto-stitch fallback if client dies)
  if (alert.user_id != null) {
    AudioStitcherService.handleIncomingChunk({
      alertId: alertIdNum,
      userId: alert.user_id,
      seq: data.seq,
      dataBase64: data.data,
      isLast: Boolean(data.isLast),
      sampleRate: data.sampleRate,
    }).catch((err) => {
      console.warn(
        `[AudioStream] Error staging audio chunk for alert ${alertIdNum}:`,
        err,
      );
    });
  }

  return {
    success: true,
    seq: data.seq,
    alertId: alertIdNum,
  };
}
