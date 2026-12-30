import crypto from "crypto";
import { db } from "../config/database";
import { AppError } from "../errors/AppError";
import { MailService } from "../mail/mailService";
import { UserRepository } from "../repositories/userRepository";
import { SosRepository } from "../repositories/sosRepository";
import { ChatService } from "./chatService";
import { FirebaseService } from "./firebaseService";
import { evictUserFromChatRooms } from "../sockets/journeySocket";

const INVITE_TTL_DAYS = 7;
const RESEND_COOLDOWN_MS = 10 * 60 * 1000;

export function generateInviteToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export function hashInviteToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim()).digest("hex");
}

export class GuardianInviteService {
  static async isBlocked(
    guardianUserId: number | string,
    wardUserId: number | string,
  ): Promise<boolean> {
    const res = await db.query(
      `SELECT 1 FROM guardian_blocks
       WHERE guardian_user_id = $1 AND blocked_user_id = $2
       LIMIT 1;`,
      [guardianUserId, wardUserId],
    );
    return res.rows.length > 0;
  }

  static async createAndSendInvite(options: {
    contactId: number;
    contactName: string;
    wardUserId: number;
    wardName: string;
    targetEmail?: string | null;
    channel: "app" | "email";
  }): Promise<{ inviteId: string; expiresAt: Date }> {
    const inviteId = crypto.randomUUID();
    const rawToken = generateInviteToken();
    const tokenHash = hashInviteToken(rawToken);
    const expiresAt = new Date(
      Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE guardian_invites
         SET used_at = NOW()
         WHERE contact_id = $1 AND used_at IS NULL;`,
        [options.contactId],
      );
      await client.query(
        `INSERT INTO guardian_invites (id, contact_id, channel, token_hash, expires_at)
         VALUES ($1, $2, $3, $4, $5);`,
        [inviteId, options.contactId, options.channel, tokenHash, expiresAt],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    if (options.targetEmail) {
      await MailService.enqueue(
        "guardian-invite",
        options.targetEmail,
        {
          name: options.contactName || "there",
          wardName: options.wardName,
          inviteToken: rawToken,
        },
        2,
      ).catch((err) => {
        console.warn(
          "[GuardianInvite] Failed to enqueue invite email:",
          err instanceof Error ? err.message : String(err),
        );
      });
    }

    return { inviteId, expiresAt };
  }

  static async resendInvite(
    wardUserId: number,
    contactId: number,
  ): Promise<{ cooldownSeconds: number; emailQueued: boolean; appNotified: boolean }> {
    const contactRes = await db.query(
      `SELECT * FROM trusted_contacts WHERE id = $1 AND user_id = $2 LIMIT 1;`,
      [contactId, wardUserId],
    );
    const contact = contactRes.rows[0];
    if (!contact) {
      throw new AppError("Contact not found", 404);
    }
    if (contact.status === "accepted") {
      throw new AppError("This guardian has already accepted your invitation.", 400);
    }
    if (contact.status === "revoked") {
      throw new AppError("Cannot resend invitation to a revoked contact.", 400);
    }

    const targetEmail = contact.email
      ? String(contact.email).toLowerCase().trim()
      : null;
    if (!targetEmail && !contact.guardian_user_id) {
      throw new AppError(
        "Add an email address or a verified Safora account to send an invitation.",
        400,
      );
    }

    // 10-minute per-contact cooldown
    const lastRes = await db.query(
      `SELECT created_at
       FROM guardian_invites
       WHERE contact_id = $1
       ORDER BY created_at DESC
       LIMIT 1;`,
      [contactId],
    );
    const lastCreatedAt = lastRes.rows[0]?.created_at;
    if (lastCreatedAt) {
      const elapsed = Date.now() - new Date(lastCreatedAt).getTime();
      if (elapsed >= 0 && elapsed < RESEND_COOLDOWN_MS) {
        const retrySec = Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000);
        throw new AppError(
          `Please wait ${Math.ceil(retrySec / 60)} minute(s) before resending this invitation.`,
          429,
        );
      }
    }

    const sender = await UserRepository.findById(wardUserId);
    const wardName = sender?.name || "A family member";

    // Re-check if guardian is blocked before sending anything
    if (contact.guardian_user_id) {
      const blocked = await this.isBlocked(contact.guardian_user_id, wardUserId);
      if (blocked) {
        throw new AppError("This guardian has declined future invitations.", 403);
      }
    }

    await this.createAndSendInvite({
      contactId,
      contactName: contact.name,
      wardUserId,
      wardName,
      targetEmail,
      channel: contact.guardian_user_id ? "app" : "email",
    });

    // Reset declined -> pending only when explicitly resent by walker
    if (contact.status === "declined") {
      await db.query(
        `UPDATE trusted_contacts SET status = 'pending', revoked_at = NULL WHERE id = $1;`,
        [contactId],
      );
    }

    let appNotified = false;
    if (contact.guardian_user_id) {
      const reqTitle = "Safety Guardian Request";
      const reqBody = `${wardName} reminded you of their Safety Guardian request. Accept to receive live Safe Walk updates and SOS alerts.`;
      await SosRepository.createNotification({
        userId: contact.guardian_user_id,
        senderId: wardUserId,
        senderName: wardName,
        senderPhone: sender?.phone,
        type: "guardian_request",
        title: reqTitle,
        body: reqBody,
      }).catch(() => {});
      UserRepository.findById(contact.guardian_user_id)
        .then((gUser) => {
          if (!gUser?.fcm_token) return;
          return FirebaseService.sendSafetyAlert([gUser.fcm_token], {
            title: reqTitle,
            body: reqBody,
            data: { type: "GUARDIAN_REQUEST", contactId: String(contactId) },
            color: "#38BDF8",
          });
        })
        .catch(() => {});
      appNotified = true;
    }

    return {
      cooldownSeconds: RESEND_COOLDOWN_MS / 1000,
      emailQueued: Boolean(targetEmail),
      appNotified,
    };
  }

  static async acceptInviteByToken(
    rawToken: string,
    guardianUserId: number,
  ): Promise<any> {
    const token = typeof rawToken === "string" ? rawToken.trim() : "";
    if (!token || token.length < 16) {
      throw new AppError("Invalid invitation token", 400);
    }

    const guardian = await UserRepository.findById(guardianUserId);
    if (!guardian || guardian.is_active === false) {
      throw new AppError("User account not found or suspended", 401);
    }
    if (!guardian.email_verified_at) {
      throw new AppError(
        "Please verify your email address before accepting a guardian invitation.",
        403,
      );
    }

    const tokenHash = hashInviteToken(token);
    const client = await db.connect();
    try {
      await client.query("BEGIN");

      const inviteRes = await client.query(
        `SELECT gi.id AS invite_id, gi.contact_id, gi.expires_at, gi.used_at,
                tc.user_id AS ward_user_id, tc.email AS contact_email,
                tc.status AS contact_status, tc.guardian_user_id
         FROM guardian_invites gi
         JOIN trusted_contacts tc ON tc.id = gi.contact_id
         WHERE gi.token_hash = $1
         LIMIT 1
         FOR UPDATE OF gi, tc;`,
        [tokenHash],
      );
      const row = inviteRes.rows[0];
      if (!row) {
        throw new AppError("Invitation not found or invalid", 404);
      }
      if (row.used_at) {
        throw new AppError("This invitation has already been used.", 409);
      }
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        throw new AppError("This invitation has expired. Ask the walker to resend it.", 410);
      }
      if (row.contact_status === "revoked") {
        throw new AppError("This invitation was revoked by the walker.", 410);
      }
      if (row.contact_status === "accepted") {
        throw new AppError("This invitation has already been accepted.", 409);
      }
      if (
        row.guardian_user_id != null &&
        Number(row.guardian_user_id) !== Number(guardianUserId)
      ) {
        throw new AppError(
          "This invitation belongs to a different Safora account.",
          403,
        );
      }
      if (Number(row.ward_user_id) === Number(guardianUserId)) {
        throw new AppError("You cannot accept your own guardian invitation.", 400);
      }

      // If invitation was tied to a specific email, require exact match with verified guardian email
      if (
        row.contact_email &&
        String(row.contact_email).toLowerCase().trim() !==
          String(guardian.email).toLowerCase().trim()
      ) {
        throw new AppError(
          "This invitation was sent to a different email address.",
          403,
        );
      }

      const blockedRes = await client.query(
        `SELECT 1 FROM guardian_blocks
         WHERE guardian_user_id = $1 AND blocked_user_id = $2
         LIMIT 1;`,
        [guardianUserId, row.ward_user_id],
      );
      if (blockedRes.rows.length > 0) {
        throw new AppError("You have blocked invitations from this user.", 403);
      }

      await client.query(
        `UPDATE guardian_invites SET used_at = NOW() WHERE contact_id = $1 AND used_at IS NULL;`,
        [row.contact_id],
      );

      const updatedRes = await client.query(
        `UPDATE trusted_contacts
         SET status = 'accepted',
             guardian_user_id = $1,
             accepted_at = NOW(),
             revoked_at = NULL
         WHERE id = $2
         RETURNING *;`,
        [guardianUserId, row.contact_id],
      );

      await client.query("COMMIT");
      const acceptedRow = updatedRes.rows[0];

      // Non-blocking: auto-link accepted guardian & ward as mutual 1:1 chat contacts
      ChatService.ensureMutualContactForGuardian(
        row.ward_user_id,
        guardianUserId,
      ).catch((err) => {
        console.warn(
          "[GuardianInvite] Failed to sync mutual chat contact:",
          err instanceof Error ? err.message : String(err),
        );
      });

      // Non-blocking in-app, push & email notification to walker
      const acceptedGuardianName = guardian.name || "Your contact";
      const acceptedTitle = "Guardian Request Accepted";
      const acceptedBody = `${acceptedGuardianName} accepted your Safety Guardian invite and will receive your Safe Walk updates and SOS alerts.`;
      SosRepository.createNotification({
        userId: row.ward_user_id,
        senderId: guardianUserId,
        senderName: acceptedGuardianName,
        type: "guardian_accepted",
        title: acceptedTitle,
        body: acceptedBody,
      }).catch(() => {});
      UserRepository.findById(row.ward_user_id)
        .then((ward) => {
          if (ward?.fcm_token) {
            FirebaseService.sendSafetyAlert([ward.fcm_token], {
              title: acceptedTitle,
              body: acceptedBody,
              data: {
                type: "GUARDIAN_ACCEPTED",
                contactId: String(row.contact_id),
              },
              color: "#10B981",
            }).catch(() => {});
          }
          if (ward?.email) {
            return MailService.enqueue(
              "guardian-accepted",
              ward.email,
              {
                name: ward.name || "there",
                guardianName: acceptedGuardianName,
                acceptedAt: new Date().toISOString(),
              },
              3,
            );
          }
          return undefined;
        })
        .catch(() => {});

      return acceptedRow;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  static async getGuardianLinks(guardianUserId: number): Promise<any[]> {
    const res = await db.query(
      `SELECT tc.id,
              tc.user_id AS ward_user_id,
              tc.relationship,
              tc.status,
              tc.priority_tier,
              tc.accepted_at,
              tc.created_at,
              u.name AS ward_name,
              u.email AS ward_email,
              u.phone AS ward_phone
       FROM trusted_contacts tc
       JOIN users u ON tc.user_id = u.id
       WHERE tc.guardian_user_id = $1
         AND tc.status IN ('pending', 'accepted')
       ORDER BY
         CASE WHEN tc.status = 'pending' THEN 0 ELSE 1 END ASC,
         tc.created_at DESC;`,
      [guardianUserId],
    );
    return res.rows.map((r: any) => ({
      id: r.id,
      wardUserId: r.ward_user_id,
      wardName: r.ward_name,
      ...(r.status === "accepted"
        ? { wardEmail: r.ward_email, wardPhone: r.ward_phone }
        : {}),
      relationship: r.relationship || undefined,
      status: r.status,
      priorityTier: Number(r.priority_tier) || 1,
      acceptedAt: r.accepted_at
        ? new Date(r.accepted_at).toISOString()
        : null,
      createdAt: r.created_at
        ? new Date(r.created_at).toISOString()
        : undefined,
    }));
  }

  static async leaveLink(
    linkId: number,
    guardianUserId: number,
  ): Promise<{ wardUserId: number }> {
    const client = await db.connect();
    let wardUserId: number;
    try {
      await client.query("BEGIN");
      const res = await client.query(
        `UPDATE trusted_contacts
         SET status = 'revoked',
             revoked_at = NOW()
         WHERE id = $1
           AND guardian_user_id = $2
           AND status IN ('pending', 'accepted')
         RETURNING user_id;`,
        [linkId, guardianUserId],
      );
      if (res.rows.length === 0) {
        throw new AppError("Guardian link not found", 404);
      }
      wardUserId = Number(res.rows[0].user_id);

      await client.query(
        `UPDATE guardian_invites
         SET used_at = NOW()
         WHERE contact_id = $1 AND used_at IS NULL;`,
        [linkId],
      );
      await client.query(
        `UPDATE journeys
         SET trusted_contact_ids = array_remove(trusted_contact_ids, $2::int)
         WHERE user_id = $1
           AND status IN ('active', 'deviated')
           AND trusted_contact_ids IS NOT NULL;`,
        [wardUserId, guardianUserId],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    const guardian = await UserRepository.findById(guardianUserId);
    const guardianName = guardian?.name || "A guardian";
    ChatService.removeMutualContactForGuardian(
      wardUserId,
      guardianUserId,
    ).catch((err) => {
      console.warn(
        "[GuardianInviteService] Failed to clean up mutual chat contact on leave:",
        err instanceof Error ? err.message : String(err),
      );
    });
    const leftTitle = "Guardian Link Ended";
    const leftBody = `${guardianName} stepped down as your Safety Guardian and will no longer receive your alerts.`;
    await SosRepository.createNotification({
      userId: wardUserId,
      senderId: guardianUserId,
      senderName: guardianName,
      type: "guardian_left",
      title: leftTitle,
      body: leftBody,
    }).catch(() => {});

    // Non-blocking push & email notification to walker
    UserRepository.findById(wardUserId)
      .then((ward) => {
        if (ward?.fcm_token) {
          FirebaseService.sendSafetyAlert([ward.fcm_token], {
            title: leftTitle,
            body: leftBody,
            data: { type: "GUARDIAN_LEFT", contactId: String(linkId) },
            color: "#F59E0B",
          }).catch(() => {});
        }
        if (ward?.email) {
          return MailService.enqueue(
            "guardian-declined",
            ward.email,
            {
              name: ward.name || "there",
              guardianName,
              action: "revoked",
            },
            3,
          );
        }
        return undefined;
      })
      .catch(() => {});

    return { wardUserId };
  }

  static async blockWardFromLink(
    linkId: number,
    guardianUserId: number,
    reason?: string,
  ): Promise<{ blockedUserId: number }> {
    const client = await db.connect();
    let wardUserId: number;
    try {
      await client.query("BEGIN");
      const res = await client.query(
        `UPDATE trusted_contacts
         SET status = 'revoked',
             revoked_at = NOW()
         WHERE id = $1
           AND guardian_user_id = $2
         RETURNING user_id;`,
        [linkId, guardianUserId],
      );
      if (res.rows.length === 0) {
        throw new AppError("Guardian link not found", 404);
      }
      wardUserId = Number(res.rows[0].user_id);

      await client.query(
        `INSERT INTO guardian_blocks (guardian_user_id, blocked_user_id, reason)
         VALUES ($1, $2, $3)
         ON CONFLICT (guardian_user_id, blocked_user_id) DO NOTHING;`,
        [guardianUserId, wardUserId, reason ? String(reason).slice(0, 300) : "Unknown sender"],
      );
      await client.query(
        `INSERT INTO contacts (user_id, contact_user_id, status)
         VALUES ($1, $2, 'blocked')
         ON CONFLICT (user_id, contact_user_id)
         DO UPDATE SET status = 'blocked';`,
        [guardianUserId, wardUserId],
      );
      await client.query(
        `UPDATE guardian_invites
         SET used_at = NOW()
         WHERE contact_id = $1 AND used_at IS NULL;`,
        [linkId],
      );
      await client.query(
        `UPDATE journeys
         SET trusted_contact_ids = array_remove(trusted_contact_ids, $2::int)
         WHERE user_id = $1
           AND status IN ('active', 'deviated')
           AND trusted_contact_ids IS NOT NULL;`,
        [wardUserId, guardianUserId],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    const minId = Math.min(guardianUserId, wardUserId);
    const maxId = Math.max(guardianUserId, wardUserId);
    const threadRes = await db
      .query(
        `SELECT id, kind FROM threads
         WHERE (kind = 'direct' AND LEAST(user_a, user_b) = $1 AND GREATEST(user_a, user_b) = $2)
            OR (kind = 'journey' AND ref_id IN (SELECT id FROM journeys WHERE user_id = $3))
            OR (kind = 'sos' AND ref_id IN (SELECT id FROM sos_alerts WHERE user_id = $3));`,
        [minId, maxId, wardUserId],
      )
      .catch(() => ({ rows: [] as any[] }));
    const threadRows = threadRes?.rows || [];
    const directThreadIds = threadRows
      .filter((r: any) => r.kind === "direct")
      .map((r: any) => String(r.id));
    const allThreadIds = threadRows.map((r: any) => String(r.id));
    if (allThreadIds.length > 0) {
      void evictUserFromChatRooms(guardianUserId, allThreadIds);
    }
    if (directThreadIds.length > 0) {
      void evictUserFromChatRooms(wardUserId, directThreadIds);
    }

    return { blockedUserId: wardUserId };
  }
}
