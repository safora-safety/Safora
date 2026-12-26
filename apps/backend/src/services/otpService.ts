import crypto from "crypto";
import { db } from "../config/database";

export type OtpPurpose = "verify_email" | "reset_password";

const MAX_OTP_ATTEMPTS = 5;
const OTP_TTL_MINUTES = 10;

let warnedMissingOtpSecret = false;

function getOtpSecret(): string {
  const secret = process.env.OTP_HMAC_SECRET?.trim();
  if (secret && secret.length >= 16) {
    return secret;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "FATAL: OTP_HMAC_SECRET environment variable must be set (min 16 characters) in production.",
    );
  }
  if (!warnedMissingOtpSecret) {
    warnedMissingOtpSecret = true;
    console.warn(
      "[WARN] OTP_HMAC_SECRET is not set (or too short). Deriving OTP HMAC key from JWT_SECRET for non-production use.",
    );
  }
  const jwtSecret = process.env.JWT_SECRET || "safora-dev-otp-fallback";
  return crypto
    .createHash("sha256")
    .update(`${jwtSecret}:safora-otp-hmac`)
    .digest("hex");
}

export class OtpService {
  static generateSixDigitCode(): string {
    return crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
  }

  static hashCode(email: string, purpose: OtpPurpose, code: string): string {
    const normalizedEmail = email.toLowerCase().trim();
    const payload = `${purpose}:${normalizedEmail}:${code.trim()}`;
    return crypto
      .createHmac("sha256", getOtpSecret())
      .update(payload)
      .digest("hex");
  }

  static safeEqualHex(a: string, b: string): boolean {
    if (typeof a !== "string" || typeof b !== "string") return false;
    const bufA = Buffer.from(a, "utf8");
    const bufB = Buffer.from(b, "utf8");
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  /** Performs dummy HMAC work to keep forgot-password latency uniform for unknown emails. */
  static performDummyWork(email: string): void {
    this.hashCode(email, "reset_password", "000000");
  }

  static async issueCode(options: {
    userId: number | null;
    email: string;
    purpose: OtpPurpose;
    ttlMinutes?: number;
  }): Promise<{ code: string; expiresAt: Date }> {
    const email = options.email.toLowerCase().trim();
    const ttlMinutes = options.ttlMinutes ?? OTP_TTL_MINUTES;
    const code = this.generateSixDigitCode();
    const codeHash = this.hashCode(email, options.purpose, code);
    const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

    const client = await db.connect();
    try {
      await client.query("BEGIN");
      // Invalidate any previous unused codes for this (email, purpose)
      await client.query(
        `UPDATE otp_codes
         SET used_at = NOW()
         WHERE email = $1
           AND purpose = $2
           AND used_at IS NULL;`,
        [email, options.purpose],
      );

      await client.query(
        `INSERT INTO otp_codes (user_id, email, purpose, code_hash, expires_at)
         VALUES ($1, $2, $3, $4, $5);`,
        [options.userId, email, options.purpose, codeHash, expiresAt],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    return { code, expiresAt };
  }

  static async verifyAndConsumeCode(options: {
    email: string;
    purpose: OtpPurpose;
    code: string;
  }): Promise<
    | { ok: true; userId: number | null }
    | { ok: false; reason: "invalid_code" | "max_attempts" | "expired_or_missing" }
  > {
    const email = options.email.toLowerCase().trim();
    const trimmedCode = String(options.code || "").trim();
    if (!/^\d{6}$/.test(trimmedCode)) {
      return { ok: false, reason: "invalid_code" };
    }

    const latestRes = await db.query(
      `SELECT id, attempts, expires_at, used_at
       FROM otp_codes
       WHERE email = $1
         AND purpose = $2
         AND used_at IS NULL
         AND expires_at > NOW()
       ORDER BY created_at DESC, id DESC
       LIMIT 1;`,
      [email, options.purpose],
    );

    const candidate = latestRes.rows[0];
    if (!candidate) {
      return { ok: false, reason: "expired_or_missing" };
    }

    // Atomically increment attempts to prevent parallel brute-force past MAX_OTP_ATTEMPTS
    const claimRes = await db.query(
      `UPDATE otp_codes
       SET attempts = attempts + 1
       WHERE id = $1
         AND attempts < $2
         AND used_at IS NULL
         AND expires_at > NOW()
       RETURNING id, user_id, code_hash, attempts;`,
      [candidate.id, MAX_OTP_ATTEMPTS],
    );

    const claimed = claimRes.rows[0];
    if (!claimed) {
      const checkRes = await db.query(
        `SELECT attempts, used_at, expires_at FROM otp_codes WHERE id = $1 LIMIT 1;`,
        [candidate.id],
      );
      const row = checkRes.rows[0];
      if (!row || row.used_at || new Date(row.expires_at).getTime() <= Date.now()) {
        return { ok: false, reason: "expired_or_missing" };
      }
      return { ok: false, reason: "max_attempts" };
    }

    const expectedHash = this.hashCode(email, options.purpose, trimmedCode);
    const isMatch = this.safeEqualHex(String(claimed.code_hash), expectedHash);

    if (!isMatch) {
      return {
        ok: false,
        reason:
          Number(claimed.attempts) >= MAX_OTP_ATTEMPTS
            ? "max_attempts"
            : "invalid_code",
      };
    }

    const consumeRes = await db.query(
      `UPDATE otp_codes
       SET used_at = NOW()
       WHERE id = $1 AND used_at IS NULL
       RETURNING user_id;`,
      [claimed.id],
    );

    if (!consumeRes.rows[0]) {
      return { ok: false, reason: "expired_or_missing" };
    }

    return {
      ok: true,
      userId:
        consumeRes.rows[0].user_id != null
          ? Number(consumeRes.rows[0].user_id)
          : null,
    };
  }
}
