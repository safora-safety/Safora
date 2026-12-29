import crypto from "crypto";
import { db } from "../config/database";

interface QueryRunner {
  query(
    text: string,
    values?: any[],
  ): Promise<{ rows: any[]; rowCount?: number | null }>;
}

const DEFAULT_REFRESH_DAYS = 30;
export const REFRESH_REUSE_GRACE_SECONDS = 10;

export function getRefreshTokenTtlDays(): number {
  const parsed = parseInt(process.env.REFRESH_TOKEN_DAYS || "", 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : DEFAULT_REFRESH_DAYS;
}

export function hashRefreshToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateRawRefreshToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export type RotateRefreshResult =
  | {
      ok: true;
      userId: number;
      refreshToken: string;
      familyId: string;
    }
  | {
      ok: false;
      code:
        | "INVALID_TOKEN"
        | "TOKEN_EXPIRED"
        | "TOKEN_ALREADY_ROTATED"
        | "TOKEN_REUSED"
        | "ACCOUNT_SUSPENDED";
      message: string;
    };

export class RefreshTokenService {
  static async issueToken(options: {
    userId: number;
    userAgent?: string | null;
    familyId?: string;
    client?: QueryRunner;
  }): Promise<{ id: number; refreshToken: string; familyId: string; expiresAt: Date }> {
    const familyId = options.familyId || crypto.randomUUID();
    const refreshToken = generateRawRefreshToken();
    const tokenHash = hashRefreshToken(refreshToken);
    const expiresAt = new Date(
      Date.now() + getRefreshTokenTtlDays() * 24 * 60 * 60 * 1000,
    );
    const runner = options.client || db;

    const res = await runner.query(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, user_agent)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id;`,
      [
        options.userId,
        familyId,
        tokenHash,
        expiresAt,
        options.userAgent ? String(options.userAgent).trim().slice(0, 500) : null,
      ],
    );

    return {
      id: Number(res.rows[0].id),
      refreshToken,
      familyId,
      expiresAt,
    };
  }

  static async rotateToken(options: {
    refreshToken: string;
    userAgent?: string | null;
  }): Promise<RotateRefreshResult> {
    const raw = typeof options.refreshToken === "string" ? options.refreshToken.trim() : "";
    if (!raw || raw.length < 20) {
      return {
        ok: false,
        code: "INVALID_TOKEN",
        message: "Invalid refresh token",
      };
    }

    const tokenHash = hashRefreshToken(raw);
    const client = await db.connect();

    try {
      await client.query("BEGIN");

      const rowRes = await client.query(
        `SELECT id, user_id, family_id, expires_at, revoked_at, replaced_by,
                (EXTRACT(EPOCH FROM (NOW() - revoked_at))) AS seconds_since_revoked
         FROM refresh_tokens
         WHERE token_hash = $1
         LIMIT 1
         FOR UPDATE;`,
        [tokenHash],
      );

      const row = rowRes.rows[0];
      if (!row) {
        await client.query("COMMIT");
        return {
          ok: false,
          code: "INVALID_TOKEN",
          message: "Invalid refresh token",
        };
      }

      if (row.revoked_at) {
        const secondsSinceRevoked = Number(row.seconds_since_revoked ?? 999);
        // Short 10s grace window for duplicate concurrent network retries:
        // do NOT nuke the family inside the grace window, just signal retryable rejection.
        if (
          row.replaced_by != null &&
          Number.isFinite(secondsSinceRevoked) &&
          secondsSinceRevoked >= 0 &&
          secondsSinceRevoked <= REFRESH_REUSE_GRACE_SECONDS
        ) {
          await client.query("COMMIT");
          return {
            ok: false,
            code: "TOKEN_ALREADY_ROTATED",
            message: "Refresh token was just rotated. Please retry.",
          };
        }

        // Token reuse detected outside grace window -> revoke the entire token family!
        await client.query(
          `UPDATE refresh_tokens
           SET revoked_at = COALESCE(revoked_at, NOW())
           WHERE family_id = $1 AND revoked_at IS NULL;`,
          [row.family_id],
        );
        await client.query("COMMIT");
        console.warn(
          `[Security] Refresh token reuse detected for user ${row.user_id} family ${row.family_id}; revoked family.`,
        );
        return {
          ok: false,
          code: "TOKEN_REUSED",
          message: "Session revoked due to token reuse detection. Please sign in again.",
        };
      }

      const expiresAtMs = new Date(row.expires_at).getTime();
      if (Number.isNaN(expiresAtMs) || expiresAtMs <= Date.now()) {
        await client.query(
          `UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1;`,
          [row.id],
        );
        await client.query("COMMIT");
        return {
          ok: false,
          code: "TOKEN_EXPIRED",
          message: "Refresh token expired. Please sign in again.",
        };
      }

      const userRes = await client.query(
        `SELECT id, is_active FROM users WHERE id = $1 LIMIT 1;`,
        [row.user_id],
      );
      const user = userRes.rows[0];
      if (!user || user.is_active === false) {
        await client.query(
          `UPDATE refresh_tokens
           SET revoked_at = COALESCE(revoked_at, NOW())
           WHERE user_id = $1 AND revoked_at IS NULL;`,
          [row.user_id],
        );
        await client.query("COMMIT");
        return {
          ok: false,
          code: "ACCOUNT_SUSPENDED",
          message: "User account is inactive or suspended",
        };
      }

      const next = await this.issueToken({
        userId: Number(row.user_id),
        familyId: row.family_id,
        userAgent: options.userAgent,
        client,
      });

      await client.query(
        `UPDATE refresh_tokens
         SET revoked_at = NOW(), replaced_by = $1
         WHERE id = $2;`,
        [next.id, row.id],
      );

      await client.query("COMMIT");

      return {
        ok: true,
        userId: Number(row.user_id),
        refreshToken: next.refreshToken,
        familyId: next.familyId,
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  static async revokeFamilyByToken(rawToken: string): Promise<boolean> {
    if (!rawToken || typeof rawToken !== "string") return false;
    const tokenHash = hashRefreshToken(rawToken.trim());
    const res = await db.query(
      `UPDATE refresh_tokens
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE family_id = (
         SELECT family_id FROM refresh_tokens WHERE token_hash = $1 LIMIT 1
       )
       AND revoked_at IS NULL;`,
      [tokenHash],
    );
    return (res.rowCount ?? 0) > 0;
  }

  static async revokeAllForUser(
    userId: number | string,
    client?: QueryRunner,
  ): Promise<void> {
    const runner = client || db;
    await runner.query(
      `UPDATE refresh_tokens
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE user_id = $1 AND revoked_at IS NULL;`,
      [userId],
    );
  }
}
