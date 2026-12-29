import bcrypt from "bcryptjs";
import { db } from "../config/database";
import { AppError } from "../errors/AppError";
import { CloudinaryService } from "./cloudinaryService";
import { MailService } from "../mail/mailService";
import { WatchdogService } from "./watchdogService";
import { EscalationService } from "./escalationService";
import { JourneyService } from "./journeyService";
import { UserRepository } from "../repositories/userRepository";
import { RefreshTokenService } from "./refreshTokenService";
import { disconnectUserSockets } from "../sockets/journeySocket";

export interface DeletionRequestSummary {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  role: string;
  authProvider: string;
  avatarUrl: string | null;
  deletionRequestedAt: string | null;
  deletionScheduledFor: string | null;
  deletionReason: string | null;
  deletionStatus: "pending_review";
  daysRemaining: number;
  isOverdue: boolean;
}

export class AccountDeletionService {
  static readonly GRACE_DAYS = 7;

  private static async verifyUserDeletionCredentials(
    user: {
      id: number;
      email: string;
      password?: string | null;
    },
    options: { password?: string; confirmEmail?: string },
  ): Promise<void> {
    const email = String(user.email || "").toLowerCase().trim();
    const hasLocalPassword = Boolean(user.password);

    if (hasLocalPassword) {
      if (!options.password) {
        throw new AppError(
          "Please re-enter your current password to delete your account.",
          400,
        );
      }
      const matches = await bcrypt.compare(options.password, user.password!);
      if (!matches) {
        throw new AppError("Incorrect password.", 401);
      }
    } else {
      const provided = String(options.confirmEmail || "").toLowerCase().trim();
      if (!provided || provided !== email) {
        throw new AppError(
          "Please confirm your account email address to delete your account.",
          400,
        );
      }
    }
  }

  private static async assertNotLastActiveAdmin(
    queryable: { query: typeof db.query },
    userId: number,
    lockRows = false,
  ): Promise<void> {
    const suffix = lockRows ? "FOR UPDATE" : "";
    const adminRows = await queryable.query(
      `SELECT id
       FROM users
       WHERE role = 'admin' AND is_active IS NOT FALSE
       ${suffix};`,
    );
    const otherAdmins = adminRows.rows.filter(
      (r: { id: number }) => Number(r.id) !== Number(userId),
    ).length;
    if (otherAdmins < 1) {
      throw new AppError(
        "Cannot delete the last remaining active administrator account.",
        409,
      );
    }
  }

  /**
   * Creates a 7-day admin-reviewed account deletion request.
   * Verifies password (local) or confirmEmail (Google-only), blocks last active admin,
   * sets deletion_status = 'pending_review', and enqueues account-deletion-requested email.
   */
  static async requestDeletion(
    userId: number,
    options: { password?: string; confirmEmail?: string; reason?: string } = {},
  ): Promise<{
    scheduledFor: string;
    status: "pending_review";
    graceDays: number;
  }> {
    const userRes = await db.query(
      `SELECT id, name, email, password, role, auth_provider, is_active, email_bounced_at,
              deletion_status, deletion_scheduled_for
       FROM users
       WHERE id = $1
       LIMIT 1;`,
      [userId],
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new AppError("User account not found", 404);
    }

    await this.verifyUserDeletionCredentials(user, options);

    if (user.role === "admin") {
      await this.assertNotLastActiveAdmin(db, userId, false);
    }

    const reason = options.reason ? String(options.reason).trim().slice(0, 500) : null;

    const updateRes = await db.query(
      `UPDATE users
       SET deletion_status = 'pending_review',
           deletion_requested_at = NOW(),
           deletion_scheduled_for = NOW() + INTERVAL '7 days',
           deletion_reason = $2
       WHERE id = $1
       RETURNING deletion_scheduled_for;`,
      [userId, reason || null],
    );

    const scheduledDate = updateRes.rows[0]?.deletion_scheduled_for
      ? new Date(updateRes.rows[0].deletion_scheduled_for)
      : new Date(Date.now() + this.GRACE_DAYS * 24 * 60 * 60 * 1000);
    const scheduledFor = scheduledDate.toISOString();

    const email = String(user.email || "").toLowerCase().trim();
    if (email && !user.email_bounced_at) {
      await MailService.enqueue(
        "account-deletion-requested",
        email,
        {
          name: user.name || "there",
          scheduledFor,
          graceDays: this.GRACE_DAYS,
          reason: reason || undefined,
        },
        2,
      ).catch((mailErr) => {
        console.warn(
          "[SEC-6] Failed to enqueue account-deletion-requested email:",
          mailErr instanceof Error ? mailErr.message : String(mailErr),
        );
      });
    }

    // Immediately revoke all active sessions across every device (user can log back in within 7 days to cancel)
    await UserRepository.incrementTokenVersion(userId).catch(() => {});
    await RefreshTokenService.revokeAllForUser(userId).catch(() => {});
    disconnectUserSockets(userId);

    return {
      scheduledFor,
      status: "pending_review",
      graceDays: this.GRACE_DAYS,
    };
  }

  /**
   * Cancels a pending account deletion request (user self-cancel or admin rejection).
   */
  static async cancelDeletionRequest(
    userId: number,
    options: { rejectedByAdmin?: boolean; note?: string } = {},
  ): Promise<{ status: "cancelled" }> {
    const userRes = await db.query(
      `UPDATE users
       SET deletion_status = 'cancelled',
           deletion_requested_at = NULL,
           deletion_scheduled_for = NULL,
           deletion_reason = NULL
       WHERE id = $1
       RETURNING id, name, email, email_bounced_at;`,
      [userId],
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new AppError("User account not found", 404);
    }

    const email = String(user.email || "").toLowerCase().trim();
    if (email && !user.email_bounced_at) {
      await MailService.enqueue(
        "account-deletion-cancelled",
        email,
        {
          name: user.name || "there",
          rejectedByAdmin: Boolean(options.rejectedByAdmin),
          note: options.note ? String(options.note).trim().slice(0, 300) : undefined,
        },
        2,
      ).catch((mailErr) => {
        console.warn(
          "[SEC-6] Failed to enqueue account-deletion-cancelled email:",
          mailErr instanceof Error ? mailErr.message : String(mailErr),
        );
      });
    }

    return { status: "cancelled" };
  }

  /**
   * Lists pending account deletion requests for admin review, ordered soonest first.
   * Never includes password hashes or avatar_public_id.
   */
  static async listDeletionRequests(): Promise<DeletionRequestSummary[]> {
    const res = await db.query(
      `SELECT id, name, email, phone, role, auth_provider, avatar_url,
              deletion_requested_at, deletion_scheduled_for, deletion_reason, deletion_status
       FROM users
       WHERE deletion_status = 'pending_review'
       ORDER BY deletion_scheduled_for ASC NULLS LAST, deletion_requested_at ASC;`,
    );

    const nowMs = Date.now();
    return res.rows.map((r: any) => {
      const requestedAt = r.deletion_requested_at
        ? new Date(r.deletion_requested_at).toISOString()
        : null;
      const scheduledDate = r.deletion_scheduled_for
        ? new Date(r.deletion_scheduled_for)
        : null;
      const scheduledFor = scheduledDate ? scheduledDate.toISOString() : null;
      const diffMs = scheduledDate ? scheduledDate.getTime() - nowMs : 0;
      const daysRemaining = scheduledDate
        ? Math.max(0, Math.ceil(diffMs / (24 * 60 * 60 * 1000)))
        : 0;
      return {
        id: Number(r.id),
        name: r.name,
        email: r.email,
        phone: r.phone || null,
        role: r.role || "user",
        authProvider: r.auth_provider || "local",
        avatarUrl: r.avatar_url || null,
        deletionRequestedAt: requestedAt,
        deletionScheduledFor: scheduledFor,
        deletionReason: r.deletion_reason || null,
        deletionStatus: "pending_review",
        daysRemaining,
        isOverdue: scheduledDate ? diffMs <= 0 : false,
      };
    });
  }

  /**
   * Hardened SEC-6 permanent account deletion:
   * - Requires password re-entry for local accounts (with password hash)
   * - Requires matching confirmEmail for Google-only accounts
   * - When adminApproved=true, skips user credential prompt (admin already approved request)
   * - Blocks deleting the last remaining active admin account (row-locked inside transaction)
   * - Best-effort concurrent deletion of profile avatar, SOS audio, and chat media from Cloudinary
   * - Anonymizes sos_alerts (user_id = NULL, audio_url = NULL, coords rounded ~100 m)
   * - Redacts deleted user's PII & exact GPS from guardians' notifications
   * - Deletes pending outbox emails, OTPs, refresh tokens, journeys/breadcrumbs, contacts & user
   * - Enqueues 'account-deleted' confirmation e-mail unless email_bounced_at is set
   */
  static async deleteAccount(
    userId: number,
    options: {
      password?: string;
      confirmEmail?: string;
      adminApproved?: boolean;
      requirePendingStatus?: boolean;
    } = {},
  ): Promise<{ audioDeleted: number; audioFailed: number; avatarDeleted: boolean }> {
    const userRes = await db.query(
      `SELECT id, name, email, password, role, auth_provider, is_active, email_bounced_at, avatar_public_id
       FROM users
       WHERE id = $1
       LIMIT 1;`,
      [userId],
    );
    const user = userRes.rows[0];
    if (!user) {
      throw new AppError("User account not found", 404);
    }

    const email = String(user.email || "").toLowerCase().trim();
    const isEmailBounced = Boolean(user.email_bounced_at);
    const avatarPublicId = user.avatar_public_id
      ? String(user.avatar_public_id)
      : null;

    if (!options.adminApproved) {
      await this.verifyUserDeletionCredentials(user, options);
    }

    // Snapshot active journeys, active check-ins, open SOS alerts, SOS audio URLs, and chat media assets before deleting/anonymizing
    const [activeRes, activeCheckinsRes, openSosRes, sosAudioRes, notifAudioRes, chatMediaRes] =
      await Promise.all([
        db.query(
          `SELECT id FROM journeys WHERE user_id = $1 AND status IN ('active', 'deviated');`,
          [userId],
        ),
        db.query(
          `SELECT id FROM checkins WHERE user_id = $1 AND status = 'active';`,
          [userId],
        ),
        db.query(
          `SELECT id FROM sos_alerts WHERE user_id = $1 AND status <> 'resolved';`,
          [userId],
        ),
        db.query(
          `SELECT id, audio_url FROM sos_alerts WHERE user_id = $1 AND audio_url IS NOT NULL;`,
          [userId],
        ),
        db.query(
          `SELECT audio_url FROM notifications WHERE sender_id = $1 AND audio_url IS NOT NULL;`,
          [userId],
        ),
        db.query(
          `SELECT media_public_id, media_resource_type
           FROM messages
           WHERE (sender_id = $1 AND media_public_id IS NOT NULL)
              OR (thread_id IN (
                SELECT id FROM threads
                WHERE kind = 'direct' AND (user_a = $1 OR user_b = $1)
              ) AND media_public_id IS NOT NULL);`,
          [userId],
        ),
      ]);

    const chatMediaAssets: Array<{ publicId: string; resourceType: "image" | "video" }> =
      (chatMediaRes?.rows || [])
        .filter((r: any) => Boolean(r.media_public_id))
        .map((r: any) => ({
          publicId: String(r.media_public_id),
          resourceType: r.media_resource_type === "video" ? "video" : "image",
        }));

    const activeJourneyIds = (activeRes?.rows || []).map((r: any) => Number(r.id));
    const activeCheckinIds = (activeCheckinsRes?.rows || []).map((r: any) => Number(r.id));
    const openSosIds = (openSosRes?.rows || []).map((r: any) => Number(r.id));
    const audioUrls = new Set<string>();
    for (const row of sosAudioRes.rows) {
      if (row.audio_url) audioUrls.add(String(row.audio_url));
    }
    for (const row of notifAudioRes.rows) {
      if (row.audio_url) audioUrls.add(String(row.audio_url));
    }

    // Transactionally verify last-admin invariant, anonymize SOS & notifications, remove PII
    const client = await db.connect();
    try {
      await client.query("BEGIN");

      if (options.requirePendingStatus) {
        const lockRes = await client.query(
          `SELECT deletion_status FROM users WHERE id = $1 FOR UPDATE;`,
          [userId],
        );
        const lockedRow = lockRes.rows[0];
        if (!lockedRow || lockedRow.deletion_status !== "pending_review") {
          throw new AppError(
            "Deletion request is no longer pending (user may have cancelled).",
            409,
          );
        }
      }

      if (user.role === "admin") {
        // Row-lock active admin accounts to prevent concurrent last-admin deletion
        await this.assertNotLastActiveAdmin(client, userId, true);
      }

      // 1a. Redact free-text dispatch notes/metadata on sos_events linked to this user's alerts
      await client.query(
        `UPDATE sos_events
         SET note = '[Redacted - user deleted]',
             metadata = '{}'::jsonb
         WHERE sos_id IN (SELECT id FROM sos_alerts WHERE user_id = $1);`,
        [userId],
      );

      // 1b. Anonymize SOS alerts: keep aggregate stats, strip identity/audio/responder PII & round coords to ~100 m (3 decimals)
      await client.query(
        `UPDATE sos_alerts
         SET user_id = NULL,
             journey_id = NULL,
             audio_url = NULL,
             assigned_responder_name = NULL,
             assigned_responder_phone = NULL,
             latitude = ROUND(latitude::numeric, 3)::double precision,
             longitude = ROUND(longitude::numeric, 3)::double precision,
             location = ST_SetSRID(
               ST_MakePoint(
                 ROUND(longitude::numeric, 3)::double precision,
                 ROUND(latitude::numeric, 3)::double precision
               ),
               4326
             )::geography
         WHERE user_id = $1;`,
        [userId],
      );

      // 2. Redact deleted user's PII, alert link, battery & exact GPS from guardians' notification rows
      await client.query(
        `UPDATE notifications
         SET sender_id = NULL,
             sender_name = 'Deleted User',
             sender_phone = NULL,
             audio_url = NULL,
             sos_alert_id = NULL,
             battery_percentage = NULL,
             title = CASE
               WHEN type = 'sos_acked' THEN 'Acknowledgement from deleted user'
               ELSE 'Alert from deleted user'
             END,
             body = 'This user has deleted their account. Personal details and exact location were removed.',
             latitude = CASE WHEN latitude IS NOT NULL THEN ROUND(latitude::numeric, 3)::double precision ELSE NULL END,
             longitude = CASE WHEN longitude IS NOT NULL THEN ROUND(longitude::numeric, 3)::double precision ELSE NULL END
         WHERE sender_id = $1;`,
        [userId],
      );

      // 3. Remove pending outbox emails, redact historical email_outbox rows, & delete OTP codes
      await client.query(
        `DELETE FROM email_outbox WHERE to_email = $1 AND status = 'queued';`,
        [email],
      );
      await client.query(
        `UPDATE email_outbox
         SET to_email = 'deleted@redacted.local',
             vars = '{}'::jsonb
         WHERE to_email = $1 AND status <> 'queued';`,
        [email],
      );
      await client.query(
        `DELETE FROM otp_codes WHERE email = $1 OR user_id = $2;`,
        [email, userId],
      );

      // 3b. Revoke any trusted_contacts rows where the deleted user acted as a guardian
      //     (so walkers never keep seeing a deleted account as "Accepted Guardian")
      await client.query(
        `UPDATE guardian_invites
         SET used_at = NOW()
         WHERE used_at IS NULL
           AND contact_id IN (
             SELECT id FROM trusted_contacts WHERE guardian_user_id = $1
           );`,
        [userId],
      );
      await client.query(
        `UPDATE trusted_contacts
         SET status = 'revoked',
             revoked_at = NOW(),
             guardian_user_id = NULL
         WHERE guardian_user_id = $1 AND status <> 'revoked';`,
        [userId],
      );
      await client.query(
        `UPDATE journeys
         SET trusted_contact_ids = array_remove(trusted_contact_ids, $1::int)
         WHERE status IN ('active', 'deviated')
           AND trusted_contact_ids IS NOT NULL;`,
        [userId],
      );

      // 3c. Scrub subjectUserId references in staff_audit_log so deleted users cannot be re-linked
      await client.query(
        `UPDATE staff_audit_log
         SET metadata = (COALESCE(metadata, '{}'::jsonb) - 'subjectUserId') || '{"subjectDeleted":true}'::jsonb
         WHERE (target_type = 'sos_alert' AND metadata->>'subjectUserId' = $1::text)
            OR (target_type = 'medical_card' AND target_id = $2::bigint);`,
        [String(userId), userId],
      );

      // 3d. Remove chat message contents authored by deleted user & scrub muted_by
      await client.query(
        `DELETE FROM messages WHERE sender_id = $1;`,
        [userId],
      );
      await client.query(
        `UPDATE threads SET muted_by = array_remove(muted_by, $1) WHERE $1 = ANY(muted_by);`,
        [userId],
      );

      // 4. Delete user (cascades own trusted_contacts, journeys + breadcrumbs, own notifications, refresh_tokens, abuse_flags, medical_cards, parent_links;
      //    sets reports.user_id = NULL anonymously)
      const delRes = await client.query(`DELETE FROM users WHERE id = $1;`, [
        userId,
      ]);
      if ((delRes.rowCount ?? 0) === 0) {
        throw new AppError("User account not found", 404);
      }

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    // Best-effort concurrent Cloudinary avatar, audio & chat media purge AFTER DB commit
    let avatarDeleted = false;
    if (avatarPublicId) {
      avatarDeleted = await CloudinaryService.deleteAvatar(avatarPublicId).catch(
        () => false,
      );
    }

    let audioDeleted = 0;
    let audioFailed = 0;
    if (audioUrls.size > 0) {
      const results = await Promise.allSettled(
        Array.from(audioUrls).map((url) =>
          CloudinaryService.deleteAudioByUrl(url),
        ),
      );
      for (const r of results) {
        if (r.status === "fulfilled" && r.value) audioDeleted++;
        else audioFailed++;
      }
    }
    if (chatMediaAssets.length > 0) {
      await Promise.allSettled(
        chatMediaAssets.map((m) =>
          CloudinaryService.deleteChatMedia(m.publicId, m.resourceType),
        ),
      );
    }

    // Cleanup runtime watchdog, escalation ladders & sockets
    for (const jId of activeJourneyIds) {
      JourneyService.clearDeviationSnooze(jId);
      WatchdogService.unregisterJourney(jId);
    }
    for (const cId of activeCheckinIds) {
      WatchdogService.unregisterCheckin(cId);
    }
    WatchdogService.clearScheduledWalksForUser(userId);
    for (const sId of openSosIds) {
      EscalationService.clearActiveLadder(sId);
    }
    disconnectUserSockets(userId);

    // Enqueue final confirmation email unless address was already marked bounced/complained
    if (!isEmailBounced) {
      try {
        await MailService.enqueue(
          "account-deleted",
          email,
          {
            name: user.name || "there",
            deletedAt: new Date().toISOString(),
          },
          3,
          { skipBounceCheck: true },
        );
      } catch (mailErr) {
        console.warn(
          "[SEC-6] Failed to enqueue account-deleted email:",
          mailErr instanceof Error ? mailErr.message : String(mailErr),
        );
      }
    }

    return { audioDeleted, audioFailed, avatarDeleted };
  }
}
