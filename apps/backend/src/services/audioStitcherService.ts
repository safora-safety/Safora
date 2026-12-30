import fs from "fs";
import path from "path";
import os from "os";
import { CloudinaryService } from "./cloudinaryService";
import { SosRepository } from "../repositories/sosRepository";
import { broadcastSosAudio } from "../sockets/journeySocket";

export interface StagedAudioChunk {
  seq: number;
  data: Buffer;
  receivedAt: number;
}

interface AlertSession {
  alertId: string | number;
  userId: string | number;
  watchdogTimer: NodeJS.Timeout | null;
  chunks: Map<number, Buffer>;
  tempDir: string;
  dirReady?: Promise<void>;
  isFinalized: boolean;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
}

const activeSessions = new Map<string, AlertSession>();
const finalizedAlerts = new Map<string, number>();
const FINALIZED_ALERT_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_FINALIZED_ALERTS = 500;
const BASE_TEMP_DIR = path.join(os.tmpdir(), "safora_sos_chunks");
const MAX_CHUNKS_PER_SESSION = 60;
const MAX_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB per chunk

function markAlertFinalized(alertKey: string): void {
  const now = Date.now();
  for (const [key, ts] of finalizedAlerts) {
    if (now - ts >= FINALIZED_ALERT_TTL_MS) {
      finalizedAlerts.delete(key);
    }
  }
  finalizedAlerts.delete(alertKey);
  finalizedAlerts.set(alertKey, now);
  while (finalizedAlerts.size > MAX_FINALIZED_ALERTS) {
    const oldestKey = finalizedAlerts.keys().next().value;
    if (oldestKey === undefined) break;
    finalizedAlerts.delete(oldestKey);
  }
}

function isAlertFinalized(alertKey: string): boolean {
  const ts = finalizedAlerts.get(alertKey);
  if (ts === undefined) return false;
  if (Date.now() - ts >= FINALIZED_ALERT_TTL_MS) {
    finalizedAlerts.delete(alertKey);
    return false;
  }
  return true;
}

function normalizeAlertId(alertId: string | number): {
  numericAlertId: number;
  alertKey: string;
} | null {
  const numericAlertId = Number(alertId);
  if (!Number.isSafeInteger(numericAlertId) || numericAlertId <= 0) {
    return null;
  }
  return { numericAlertId, alertKey: String(numericAlertId) };
}

function normalizeSampleRate(rate?: number): number {
  if (
    typeof rate === "number" &&
    Number.isFinite(rate) &&
    Number.isInteger(rate) &&
    rate >= 8000 &&
    rate <= 48000
  ) {
    return rate;
  }
  return 16000;
}

/**
 * Creates a standard 44-byte RIFF/WAVE header for 16-bit PCM audio.
 */
export function createWavHeader(
  dataLength: number,
  sampleRate = 16000,
  numChannels = 1,
  bitsPerSample = 16,
): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const totalLength = dataLength + 36;

  // RIFF Chunk Descriptor
  header.write("RIFF", 0);
  header.writeUInt32LE(totalLength, 4);
  header.write("WAVE", 8);

  // "fmt " Sub-chunk
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); // Subchunk1Size for PCM
  header.writeUInt16LE(1, 20); // AudioFormat (1 = PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);

  // "data" Sub-chunk
  header.write("data", 36);
  header.writeUInt32LE(dataLength, 40);

  return header;
}

/**
 * Extracts raw PCM sample payload from a WAV buffer (skipping 44-byte header if present)
 */
export function extractPcmData(chunkBuffer: Buffer): Buffer {
  if (
    chunkBuffer.length >= 44 &&
    chunkBuffer.toString("ascii", 0, 4) === "RIFF" &&
    chunkBuffer.toString("ascii", 8, 12) === "WAVE"
  ) {
    return chunkBuffer.subarray(44);
  }
  return chunkBuffer;
}

export class AudioStitcherService {
  /**
   * Ingests an incoming audio chunk for an SOS alert, saves to disk staging,
   * and arms a 8-second watchdog timer in case the device disconnects mid-stream.
   */
  static async handleIncomingChunk(params: {
    alertId: string | number;
    userId: string | number;
    seq: number;
    dataBase64: string;
    isLast: boolean;
    sampleRate?: number;
  }): Promise<{ stagedCount: number; isFinalized: boolean }> {
    const normalized = normalizeAlertId(params.alertId);
    if (!normalized) {
      throw new Error(`Invalid alert ID for audio staging: ${params.alertId}`);
    }
    const { numericAlertId, alertKey } = normalized;
    const sampleRate = normalizeSampleRate(params.sampleRate);
    const chunkBuffer = Buffer.from(params.dataBase64, "base64");

    if (chunkBuffer.length > MAX_CHUNK_BYTES) {
      throw new Error(
        `Audio chunk exceeds maximum allowed size (${MAX_CHUNK_BYTES} bytes)`,
      );
    }

    if (isAlertFinalized(alertKey)) {
      return { stagedCount: 0, isFinalized: true };
    }

    let session = activeSessions.get(alertKey);
    if (session?.isFinalized) {
      return { stagedCount: session.chunks.size, isFinalized: true };
    }

    if (!session) {
      const tempDir = path.join(BASE_TEMP_DIR, `alert_${alertKey}`);
      const dirReady = fs.promises
        .mkdir(tempDir, { recursive: true })
        .then(() => undefined);
      session = {
        alertId: numericAlertId,
        userId: params.userId,
        watchdogTimer: null,
        chunks: new Map<number, Buffer>(),
        tempDir,
        dirReady,
        isFinalized: false,
        sampleRate,
        channels: 1,
        bitsPerSample: 16,
      };
      activeSessions.set(alertKey, session);
    }

    if (session.dirReady) {
      try {
        await session.dirReady;
      } catch (mkdirErr) {
        console.warn(
          `[AudioStitcher] Alert ${alertKey}: Failed to create staging directory:`,
          mkdirErr,
        );
        if (activeSessions.get(alertKey) === session) {
          this.cleanupSession(alertKey);
        }
        throw mkdirErr;
      }
    }

    if (session.isFinalized || isAlertFinalized(alertKey)) {
      return { stagedCount: session.chunks.size, isFinalized: true };
    }

    if (session.chunks.has(params.seq)) {
      if (params.isLast) {
        const finalUrl = await this.finalizeAndUpload(numericAlertId);
        return {
          stagedCount: session.chunks.size,
          isFinalized: Boolean(finalUrl),
        };
      }
      return { stagedCount: session.chunks.size, isFinalized: false };
    }

    if (session.chunks.size >= MAX_CHUNKS_PER_SESSION) {
      console.warn(
        `[AudioStitcher] Alert ${alertKey}: Max chunk cap (${MAX_CHUNKS_PER_SESSION}) reached; ignoring extra chunk #${params.seq}`,
      );
      if (params.isLast) {
        const finalUrl = await this.finalizeAndUpload(numericAlertId);
        return {
          stagedCount: session.chunks.size,
          isFinalized: Boolean(finalUrl),
        };
      }
      return { stagedCount: session.chunks.size, isFinalized: false };
    }

    // Save chunk in memory and persistent disk staging
    session.chunks.set(params.seq, chunkBuffer);
    try {
      const chunkFilePath = path.join(
        session.tempDir,
        `chunk_${String(params.seq).padStart(3, "0")}.bin`,
      );
      await fs.promises.writeFile(chunkFilePath, chunkBuffer);
    } catch (err) {
      console.warn(`[AudioStitcher] Failed to write chunk to disk:`, err);
    }

    // Reset watchdog timer
    if (session.watchdogTimer) {
      clearTimeout(session.watchdogTimer);
      session.watchdogTimer = null;
    }

    if (params.isLast) {
      // Check if chunks are Ogg/Opus or MP4/AAC (raw concatenation produces unseekable files).
      // Give the phone's pristine, seekable master WAV a short grace window to arrive first;
      // if it does not arrive (e.g. phone killed/offline), fall back to stitching automatically.
      const firstChunk = session.chunks.get(
        Array.from(session.chunks.keys()).sort((a, b) => a - b)[0],
      );
      const isNonWavContainer =
        Boolean(firstChunk) &&
        (firstChunk!.toString("ascii", 0, 4) === "OggS" ||
          (firstChunk!.length >= 8 &&
            firstChunk!.toString("ascii", 4, 8) === "ftyp"));

      if (isNonWavContainer) {
        console.log(
          `[AudioStitcher] Alert ${alertKey}: Final chunk #${params.seq} received (${firstChunk!.toString("ascii", 0, 4) === "OggS" ? "Ogg/Opus" : "MP4/AAC"}). Waiting up to 15s for seekable master WAV before rescue fallback...`,
        );
        session.watchdogTimer = setTimeout(async () => {
          console.warn(
            `[AudioStitcher] Master WAV did not arrive within 15s for alert ${alertKey}; falling back to stitched container.`,
          );
          await AudioStitcherService.finalizeAndUpload(numericAlertId);
        }, 15_000);
        session.watchdogTimer.unref();
        return {
          stagedCount: session.chunks.size,
          isFinalized: false,
        };
      }

      // Mobile signaled natural end of 30s session (PCM WAV chunks stitch cleanly & seekably)
      console.log(
        `[AudioStitcher] Alert ${alertKey}: Final chunk #${params.seq} received. Assembling recording...`,
      );
      const finalUrl = await this.finalizeAndUpload(numericAlertId);
      return {
        stagedCount: session.chunks.size,
        isFinalized: Boolean(finalUrl),
      };
    } else {
      // Arm watchdog: If phone dies/drops, auto-assemble received chunks after 8 seconds
      session.watchdogTimer = setTimeout(async () => {
        console.warn(
          `[AudioStitcher] Watchdog timeout for alert ${alertKey}: Device interrupted. Assembling ${session?.chunks.size || 0} partial chunks...`,
        );
        await AudioStitcherService.finalizeAndUpload(numericAlertId);
      }, 8000);
      session.watchdogTimer.unref();

      return { stagedCount: session.chunks.size, isFinalized: false };
    }
  }

  /**
   * Stitches all staged chunks into a single unified WAV audio file,
   * uploads to Cloudinary, updates DB, and broadcasts final audio attachment.
   */
  static async finalizeAndUpload(
    alertId: string | number,
  ): Promise<string | null> {
    const normalized = normalizeAlertId(alertId);
    if (!normalized) return null;
    const { alertKey } = normalized;
    const session = activeSessions.get(alertKey);
    if (!session || session.isFinalized) {
      return null;
    }

    session.isFinalized = true;
    if (session.watchdogTimer) {
      clearTimeout(session.watchdogTimer);
      session.watchdogTimer = null;
    }

    try {
      if (session.chunks.size === 0) {
        this.cleanupSession(alertKey);
        return null;
      }

      // Check if pristine master audio has already been attached by mobile
      let alertIsTest = false;
      try {
        const existingAlert = await SosRepository.findById(session.alertId);
        alertIsTest = Boolean(existingAlert?.is_test);
        if (existingAlert?.audio_url) {
          console.log(
            `[AudioStitcher] Alert ${alertKey} already has audio attached (${existingAlert.audio_url}). Skipping stitch upload.`,
          );
          markAlertFinalized(alertKey);
          this.cleanupSession(alertKey);
          return existingAlert.audio_url;
        }
      } catch (lookupErr) {
        // Fail safe: never leak potential test-drill audio to real guardians if alert lookup fails
        alertIsTest = true;
        console.error(
          `[AudioStitcher] Failed to verify is_test flag for alert ${alertKey}; failing safe to isTest=true:`,
          lookupErr,
        );
      }

      // Sort chunks by sequential order (1, 2, 3...)
      const sortedSeqs = Array.from(session.chunks.keys()).sort(
        (a, b) => a - b,
      );

      const firstChunk = session.chunks.get(sortedSeqs[0]);
      const isOgg =
        Boolean(firstChunk) && firstChunk!.toString("ascii", 0, 4) === "OggS";
      const isMp4 =
        Boolean(firstChunk) &&
        firstChunk!.length >= 8 &&
        firstChunk!.toString("ascii", 4, 8) === "ftyp";

      let finalAudioBuffer: Buffer;
      let extLabel = "wav";

      if (isOgg) {
        // Ogg page streams are safely concatenatable in order, preserving all captured audio slices
        const oggBuffers = sortedSeqs
          .map((seq) => session.chunks.get(seq))
          .filter((b): b is Buffer => Boolean(b));
        finalAudioBuffer = Buffer.concat(oggBuffers);
        extLabel = "ogg";
        console.log(
          `[AudioStitcher] Alert ${alertKey}: Concatenated ${oggBuffers.length} Ogg/Opus slices (${finalAudioBuffer.length} bytes) for rescue evidence.`,
        );
      } else if (isMp4) {
        // Preserve the longest/most complete MP4/AAC container slice rather than blindly discarding earlier data
        const mp4Buffers = sortedSeqs
          .map((seq) => session.chunks.get(seq))
          .filter((b): b is Buffer => Boolean(b));
        if (mp4Buffers.length === 1) {
          finalAudioBuffer = mp4Buffers[0];
        } else {
          finalAudioBuffer = mp4Buffers.reduce((best, curr) =>
            curr.length >= best.length ? curr : best,
          );
          console.warn(
            `[AudioStitcher] Alert ${alertKey}: Multiple MP4/AAC slices (${mp4Buffers.length}); preserving largest slice (${finalAudioBuffer.length} bytes) because ISO-BMFF concatenation requires remuxing.`,
          );
        }
        extLabel = "m4a";
      } else {
        // Standard PCM WAV concatenation
        const pcmPayloads: Buffer[] = [];
        let totalPcmLength = 0;

        for (const seq of sortedSeqs) {
          const rawChunk = session.chunks.get(seq);
          if (rawChunk) {
            const pcm = extractPcmData(rawChunk);
            pcmPayloads.push(pcm);
            totalPcmLength += pcm.length;
          }
        }

        if (totalPcmLength === 0) {
          this.cleanupSession(alertKey);
          return null;
        }

        // Prepend valid RIFF/WAVE header
        const header = createWavHeader(
          totalPcmLength,
          session.sampleRate,
          session.channels,
          session.bitsPerSample,
        );
        finalAudioBuffer = Buffer.concat([header, ...pcmPayloads]);

        console.log(
          `[AudioStitcher] Alert ${alertKey}: Stitched ${sortedSeqs.length} chunks into ${finalAudioBuffer.length} bytes. Uploading rescue fallback to Cloudinary...`,
        );
      }

      // Upload to Cloudinary with 1 transient failure retry
      const publicLabel =
        extLabel === "wav"
          ? `sos_${alertKey}_stitched`
          : `sos_${alertKey}_stitched_${extLabel}`;
      let uploadResult: { url: string; publicId: string };
      try {
        uploadResult = await CloudinaryService.uploadAudioEvidence(
          finalAudioBuffer,
          publicLabel,
        );
      } catch (firstUploadErr) {
        console.warn(
          `[AudioStitcher] Alert ${alertKey}: Upload failed transiently; retrying once...`,
          firstUploadErr,
        );
        await new Promise((r) => setTimeout(r, 300));
        uploadResult = await CloudinaryService.uploadAudioEvidence(
          finalAudioBuffer,
          publicLabel,
        );
      }
      const { url } = uploadResult;

      // If handleMasterUploaded() cancelled this session while upload was in flight, do NOT overwrite
      if (activeSessions.get(alertKey) !== session) {
        console.log(
          `[AudioStitcher] Alert ${alertKey}: Session cancelled/superseded during upload; skipping DB overwrite.`,
        );
        return null;
      }

      // Update Database only if no pristine master file was attached in the meantime
      let dbPersisted = false;
      try {
        let shouldUpdate = true;
        try {
          const latestAlert = await SosRepository.findById(session.alertId);
          if (latestAlert?.audio_url) {
            shouldUpdate = false;
            dbPersisted = true;
          }
        } catch (lookupErr) {
          // Fail safe: never leak potential test-drill audio to real guardians if alert lookup fails
          alertIsTest = true;
          console.error(
            `[AudioStitcher] Failed to verify is_test flag for alert ${alertKey}; failing safe to isTest=true:`,
            lookupErr,
          );
        }

        if (shouldUpdate) {
          await SosRepository.updateAudioUrl(
            session.alertId,
            session.userId,
            url,
          );
          dbPersisted = true;

          // Broadcast verified audio URL to Admin and (non-test) Guardians
          broadcastSosAudio({
            alertId: session.alertId,
            userId: session.userId,
            audioUrl: url,
            isTest: alertIsTest,
          });

          console.log(
            `[AudioStitcher] Alert ${alertKey}: Rescue fallback audio preserved & broadcast: ${url}`,
          );
        } else {
          console.log(
            `[AudioStitcher] Alert ${alertKey}: Pristine master audio took precedence over stitched fallback.`,
          );
        }
      } catch (dbErr) {
        console.warn(
          `[AudioStitcher] Database update warning for alert ${alertKey}:`,
          dbErr,
        );
      }

      if (!dbPersisted) {
        // Leave alert eligible for retry rather than poisoning finalizedAlerts
        this.cleanupSession(alertKey);
        return null;
      }

      console.log(
        `[AudioStitcher] Alert ${alertKey}: Audio successfully preserved & broadcast: ${url}`,
      );

      markAlertFinalized(alertKey);
      this.cleanupSession(alertKey);
      return url;
    } catch (err) {
      console.error(
        `[AudioStitcher] Error finalizing audio for alert ${alertKey}:`,
        err,
      );
      this.cleanupSession(alertKey);
      return null;
    }
  }

  /**
   * If mobile successfully uploads its own master 30s file, cancel server watchdog and cleanup.
   */
  static handleMasterUploaded(alertId: string | number): void {
    const normalized = normalizeAlertId(alertId);
    if (!normalized) return;
    markAlertFinalized(normalized.alertKey);
    this.cleanupSession(normalized.alertKey);
  }

  private static cleanupSession(alertKey: string): void {
    const session = activeSessions.get(alertKey);
    if (session) {
      if (session.watchdogTimer) {
        clearTimeout(session.watchdogTimer);
        session.watchdogTimer = null;
      }
      activeSessions.delete(alertKey);
      try {
        fs.rm(session.tempDir, { recursive: true, force: true }, () => {});
      } catch (_: any) {}
    }
  }

  static clearAllSessions(): void {
    for (const key of Array.from(activeSessions.keys())) {
      this.cleanupSession(key);
    }
    finalizedAlerts.clear();
  }
}
