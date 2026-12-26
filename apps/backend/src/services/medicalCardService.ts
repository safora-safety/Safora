import crypto from "crypto";
import { MedicalCardData, StaffAuditLogEntry } from "@safora/shared-types";
import { db } from "../config/database";
import { AppError } from "../errors/AppError";
import { SosRepository } from "../repositories/sosRepository";

const CURRENT_KEY_VERSION = 1;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const HEX_64_RE = /^[0-9a-fA-F]{64}$/;
const CANONICAL_BASE64_32_RE = /^[A-Za-z0-9+/]{43}=$/;
let warnedDevKey = false;

function parseStrictKey(raw: string, varName: string): Buffer {
  if (HEX_64_RE.test(raw)) {
    return Buffer.from(raw, "hex");
  }
  if (CANONICAL_BASE64_32_RE.test(raw)) {
    const buf = Buffer.from(raw, "base64");
    if (buf.length === 32) return buf;
  }
  throw new Error(
    `${varName} must be exactly 32 bytes encoded as 64 hex chars or canonical 44-char base64.`,
  );
}

function resolveKeyByVersion(version: number): Buffer {
  const raw = (process.env.MEDICAL_CARD_ENC_KEY || "").trim();
  if (version === 1 && raw) {
    return parseStrictKey(raw, "MEDICAL_CARD_ENC_KEY");
  }
  if (version > 1) {
    const vRaw = (process.env[`MEDICAL_CARD_ENC_KEY_V${version}`] || "").trim();
    if (vRaw) {
      return parseStrictKey(vRaw, `MEDICAL_CARD_ENC_KEY_V${version}`);
    }
    throw new AppError(
      `Missing encryption key for medical card key_version=${version}`,
      500,
    );
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "MEDICAL_CARD_ENC_KEY is required in production and must be a 32-byte key (64 hex chars or 44-char base64).",
    );
  }

  if (!warnedDevKey) {
    warnedDevKey = true;
    console.warn(
      "[MedicalCard] MEDICAL_CARD_ENC_KEY not set — using non-production dev key. Set a dedicated 32-byte key before production.",
    );
  }
  const seed = process.env.JWT_SECRET || "safora-nonprod-medical-card-key-only";
  return crypto
    .createHash("sha256")
    .update(`safora-med-card-dev-v1:${seed}`)
    .digest();
}

function buildAad(userId: number, keyVersion: number): Buffer {
  return Buffer.from(`medical_card:v${keyVersion}:u${userId}`, "utf8");
}

export function encryptMedicalCardPayload(
  data: MedicalCardData,
  userId = 0,
): {
  payloadEnc: string;
  iv: string;
  tag: string;
  keyVersion: number;
} {
  const keyVersion = CURRENT_KEY_VERSION;
  const key = resolveKeyByVersion(keyVersion);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: TAG_LENGTH,
  });
  cipher.setAAD(buildAad(userId, keyVersion));

  const cleanPayload: MedicalCardData = {
    bloodGroup: data.bloodGroup?.trim() || null,
    allergies: data.allergies?.trim() || null,
    conditions: data.conditions?.trim() || null,
    medications: data.medications?.trim() || null,
    notes: data.notes?.trim() || null,
  };
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(cleanPayload), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return {
    payloadEnc: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    keyVersion,
  };
}

export function decryptMedicalCardPayload(
  row: {
    payload_enc: string;
    iv: string;
    tag: string;
    key_version?: number;
    updated_at?: Date | string;
  },
  userId = 0,
): MedicalCardData {
  const keyVersion = Number(row.key_version || CURRENT_KEY_VERSION);
  const key = resolveKeyByVersion(keyVersion);
  const iv = Buffer.from(row.iv, "base64");
  const tag = Buffer.from(row.tag, "base64");
  if (iv.length !== IV_LENGTH) {
    throw new Error(`Invalid GCM IV length: ${iv.length}`);
  }
  if (tag.length !== TAG_LENGTH) {
    throw new Error(`Invalid GCM auth tag length: ${tag.length}`);
  }

  const ciphertext = Buffer.from(row.payload_enc, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv, {
    authTagLength: TAG_LENGTH,
  });
  decipher.setAAD(buildAad(userId, keyVersion));
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");

  const parsed = JSON.parse(decrypted) as MedicalCardData;
  return {
    bloodGroup: parsed.bloodGroup ?? null,
    allergies: parsed.allergies ?? null,
    conditions: parsed.conditions ?? null,
    medications: parsed.medications ?? null,
    notes: parsed.notes ?? null,
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : row.updated_at != null
          ? String(row.updated_at)
          : undefined,
  };
}

export class MedicalCardService {
  static async getOwnCard(userId: number): Promise<MedicalCardData | null> {
    const res = await db.query(
      `SELECT payload_enc, iv, tag, key_version, updated_at
       FROM medical_cards
       WHERE user_id = $1
       LIMIT 1;`,
      [userId],
    );
    const row = res.rows[0];
    if (!row) return null;
    try {
      return decryptMedicalCardPayload(row, userId);
    } catch (err) {
      console.error("[MedicalCard] Failed decrypting card:", err);
      throw new AppError("Unable to decrypt medical card data", 500);
    }
  }

  static async upsertOwnCard(
    userId: number,
    data: MedicalCardData,
  ): Promise<MedicalCardData> {
    const enc = encryptMedicalCardPayload(data, userId);
    const res = await db.query(
      `INSERT INTO medical_cards (user_id, payload_enc, iv, tag, key_version, updated_at)
       VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)
       ON CONFLICT (user_id) DO UPDATE SET
         payload_enc = EXCLUDED.payload_enc,
         iv = EXCLUDED.iv,
         tag = EXCLUDED.tag,
         key_version = EXCLUDED.key_version,
         updated_at = CURRENT_TIMESTAMP
       RETURNING payload_enc, iv, tag, key_version, updated_at;`,
      [userId, enc.payloadEnc, enc.iv, enc.tag, enc.keyVersion],
    );
    return decryptMedicalCardPayload(res.rows[0], userId);
  }

  static async deleteOwnCard(userId: number): Promise<boolean> {
    const res = await db.query(
      `DELETE FROM medical_cards WHERE user_id = $1;`,
      [userId],
    );
    return (res.rowCount ?? 0) > 0;
  }

  /**
   * MED-1 / Scenario S9 access policy:
   * - Owner: allowed anytime while alert belongs to them.
   * - Drill alerts (is_test=true): blocked for ALL non-owners (no real PHI exposed on drills).
   * - Participating accepted & verified guardian: allowed ONLY during active non-drill SOS
   *   where they actually received an FCM delivery (sent/delivered/acked).
   * - Staff (admin/moderator): allowed ONLY on active non-drill SOS alerts; ALWAYS writes staff_audit_log.
   * - Everyone else: 403.
   */
  static async getCardForSos(params: {
    sosId: number;
    requesterId: number;
    requesterRole?: string;
  }): Promise<{
    card: MedicalCardData | null;
    subjectName: string;
    audited: boolean;
  }> {
    const alert = await SosRepository.findById(params.sosId);
    if (!alert || !alert.user_id) {
      throw new AppError("SOS alert not found", 404);
    }

    const ownerId = Number(alert.user_id);
    const isOwner = ownerId === Number(params.requesterId);
    const isStaff =
      params.requesterRole === "admin" || params.requesterRole === "moderator";
    const isActive =
      alert.status === "dispatched" || alert.status === "acknowledged";
    const isTest = Boolean(alert.is_test);

    if (!isOwner) {
      if (isTest) {
        throw new AppError(
          "Forbidden: Medical cards cannot be accessed for drill alerts",
          403,
        );
      }
      if (!isActive) {
        throw new AppError(
          "Forbidden: Medical cards are only accessible during an active SOS",
          403,
        );
      }

      if (!isStaff) {
        // Verify requester is an active, email-verified, accepted guardian who received this SOS
        const participantRes = await db.query(
          `SELECT 1
           FROM alert_deliveries ad
           JOIN trusted_contacts tc ON tc.id = ad.contact_id
           JOIN users u ON u.id = tc.guardian_user_id
           WHERE ad.sos_id = $1
             AND tc.guardian_user_id = $2
             AND tc.status = 'accepted'
             AND tc.user_id = $3
             AND ad.channel = 'fcm'
             AND ad.status IN ('sent', 'delivered', 'acked')
             AND u.is_active IS NOT FALSE
             AND u.email_verified_at IS NOT NULL
           LIMIT 1;`,
          [params.sosId, params.requesterId, ownerId],
        );
        if (participantRes.rows.length === 0) {
          throw new AppError(
            "Forbidden: Only participating guardians or responders may view this medical card",
            403,
          );
        }
      }
    }

    const subjectName = String(alert.user_name || "Safora user");
    if (isStaff && !isOwner) {
      let card: MedicalCardData | null = null;
      let outcome: "ok" | "empty" | "error" = "ok";
      try {
        card = await this.getOwnCard(ownerId);
        outcome = card ? "ok" : "empty";
        return { card, subjectName, audited: true };
      } catch (err) {
        outcome = "error";
        throw err;
      } finally {
        await db
          .query(
            `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
             VALUES ($1, 'medical_card_view', 'sos_alert', $2, $3::jsonb);`,
            [
              params.requesterId,
              params.sosId,
              JSON.stringify({
                subjectUserId: ownerId,
                actorRole: params.requesterRole,
                outcome,
              }),
            ],
          )
          .catch((logErr: unknown) =>
            console.warn("[MedicalCard] Audit log write failed:", logErr),
          );
      }
    }

    const card = await this.getOwnCard(ownerId);
    return { card, subjectName, audited: false };
  }

  static async getAuditLog(limit = 50): Promise<StaffAuditLogEntry[]> {
    const safeLimit = Math.min(Math.max(1, limit), 200);
    const res = await db.query(
      `SELECT l.id, l.actor_id, u.name AS actor_name, l.action, l.target_type, l.target_id, l.metadata, l.created_at
       FROM staff_audit_log l
       LEFT JOIN users u ON u.id = l.actor_id
       ORDER BY l.created_at DESC
       LIMIT $1;`,
      [safeLimit],
    );
    return res.rows.map((r: any) => ({
      id: Number(r.id),
      actorId: r.actor_id != null ? Number(r.actor_id) : null,
      actorName: r.actor_name || null,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id != null ? Number(r.target_id) : null,
      metadata: r.metadata || {},
      createdAt:
        r.created_at instanceof Date
          ? r.created_at.toISOString()
          : String(r.created_at),
    }));
  }
}
