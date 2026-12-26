import crypto from "crypto";
import { db } from "../config/database";
import { AppError } from "../errors/AppError";

const CURRENT_KEY_VERSION = 1;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const HEX_64_RE = /^[0-9a-fA-F]{64}$/;
const CANONICAL_BASE64_32_RE = /^[A-Za-z0-9+/]{43}=$/;

const TRIVIAL_PHRASES = new Set([
  "help",
  "help me",
  "please help",
  "please help me",
  "call me",
  "call me now",
  "call police",
  "call 112",
  "sos",
  "emergency",
  "need help",
  "i need help",
  "save me",
  "i am safe",
  "im safe",
  "on my way",
  "share eta",
  "hello",
  "hi there",
  "good morning",
  "good night",
  "thank you",
]);

function resolveEncKey(version = CURRENT_KEY_VERSION): Buffer {
  const raw = (process.env.MEDICAL_CARD_ENC_KEY || "").trim();
  if (version === 1 && raw) {
    if (HEX_64_RE.test(raw)) return Buffer.from(raw, "hex");
    if (CANONICAL_BASE64_32_RE.test(raw)) {
      const buf = Buffer.from(raw, "base64");
      if (buf.length === 32) return buf;
    }
    throw new Error(
      "MEDICAL_CARD_ENC_KEY must be exactly 32 bytes (64 hex chars or 44-char base64).",
    );
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("MEDICAL_CARD_ENC_KEY is required in production.");
  }
  const seed = process.env.JWT_SECRET || "safora-nonprod-safety-codes-key";
  return crypto
    .createHash("sha256")
    .update(`safora-safety-codes-dev-v1:${seed}`)
    .digest();
}

function buildAad(userId: number, kind: "duress_pin" | "duress_codeword", v: number): Buffer {
  return Buffer.from(`safety_code:v${v}:u${userId}:${kind}`, "utf8");
}

function encryptValue(
  userId: number,
  kind: "duress_pin" | "duress_codeword",
  plaintext: string,
): string {
  const key = resolveEncKey(CURRENT_KEY_VERSION);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(buildAad(userId, kind, CURRENT_KEY_VERSION));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: CURRENT_KEY_VERSION,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ct: ct.toString("base64"),
  });
}

function decryptValue(
  userId: number,
  kind: "duress_pin" | "duress_codeword",
  envelopeRaw: string | null | undefined,
): string | null {
  if (!envelopeRaw) return null;
  try {
    const env = JSON.parse(envelopeRaw);
    const v = Number(env?.v) || 1;
    const iv = Buffer.from(String(env.iv || ""), "base64");
    const tag = Buffer.from(String(env.tag || ""), "base64");
    const ct = Buffer.from(String(env.ct || ""), "base64");
    if (iv.length !== IV_LENGTH || tag.length !== TAG_LENGTH || ct.length === 0) {
      return null;
    }
    const key = resolveEncKey(v);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(buildAad(userId, kind, v));
    decipher.setAuthTag(tag);
    const pt = Buffer.concat([decipher.update(ct), decipher.final()]);
    return pt.toString("utf8");
  } catch {
    return null;
  }
}

export function isTrivialDuressPin(pin: string): boolean {
  if (!/^\d{4,6}$/.test(pin)) return true;
  if (/^(\d)\1+$/.test(pin)) return true;
  let asc = true;
  let desc = true;
  for (let i = 1; i < pin.length; i++) {
    const diff = pin.charCodeAt(i) - pin.charCodeAt(i - 1);
    if (diff !== 1) asc = false;
    if (diff !== -1) desc = false;
  }
  return asc || desc;
}

export function normalizeCodeword(raw: string): string {
  return String(raw || "")
    .normalize("NFKC")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function isTrivialCodeword(phrase: string): boolean {
  const norm = normalizeCodeword(phrase);
  if (!norm || norm.length < 10 || norm.length > 120) return true;
  if (TRIVIAL_PHRASES.has(norm)) return true;
  const words = norm.split(" ").filter(Boolean);
  if (words.length < 3) return true;
  if (new Set(words).size === 1) return true;
  return false;
}

export class SafetyCodesService {
  static async getForUser(userId: number): Promise<{
    duressPin: string | null;
    duressCodeword: string | null;
  }> {
    const res = await db.query(
      `SELECT duress_pin_enc, duress_codeword_enc
       FROM users
       WHERE id = $1
       LIMIT 1;`,
      [userId],
    );
    const row = res.rows[0];
    if (!row) return { duressPin: null, duressCodeword: null };
    return {
      duressPin: decryptValue(userId, "duress_pin", row.duress_pin_enc),
      duressCodeword: decryptValue(
        userId,
        "duress_codeword",
        row.duress_codeword_enc,
      ),
    };
  }

  static async updateForUser(
    userId: number,
    input: {
      duressPin?: string | null;
      duressCodeword?: string | null;
    },
  ): Promise<{
    duressPin: string | null;
    duressCodeword: string | null;
  }> {
    const sets: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (input.duressPin !== undefined) {
      if (input.duressPin === null || input.duressPin === "") {
        sets.push(`duress_pin_enc = NULL`);
      } else {
        const pin = String(input.duressPin).trim();
        if (isTrivialDuressPin(pin)) {
          throw new AppError(
            "Duress PIN must be 4–6 non-trivial digits (avoid repeated digits or sequences).",
            400,
          );
        }
        sets.push(`duress_pin_enc = $${idx++}`);
        values.push(encryptValue(userId, "duress_pin", pin));
      }
    }

    if (input.duressCodeword !== undefined) {
      if (input.duressCodeword === null || input.duressCodeword === "") {
        sets.push(`duress_codeword_enc = NULL`);
      } else {
        const normalized = normalizeCodeword(String(input.duressCodeword));
        if (isTrivialCodeword(normalized)) {
          throw new AppError(
            "Codeword must be a non-trivial 3+ word phrase (10–120 characters).",
            400,
          );
        }
        sets.push(`duress_codeword_enc = $${idx++}`);
        values.push(encryptValue(userId, "duress_codeword", normalized));
      }
    }

    if (sets.length > 0) {
      values.push(userId);
      await db.query(
        `UPDATE users SET ${sets.join(", ")} WHERE id = $${idx};`,
        values,
      );
    }

    return this.getForUser(userId);
  }
}
