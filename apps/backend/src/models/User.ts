import { UserRole } from "@safora/shared-types";

export interface UserRow {
  id: number;
  name: string;
  email: string;
  phone?: string | null;
  blood_group?: string | null;
  emergency_notes?: string | null;
  password?: string;
  role: UserRole;
  is_active?: boolean;
  auth_provider?: string | null;
  google_id?: string | null;
  avatar_url?: string | null;
  avatar_public_id?: string | null;
  deletion_requested_at?: Date | string | null;
  deletion_scheduled_for?: Date | string | null;
  deletion_reason?: string | null;
  deletion_status?: "none" | "pending_review" | "cancelled" | null;
  age?: number | null;
  age_notice_ack?: boolean | null;
  age_confirmed_18_plus?: boolean | null;
  age_confirmed_at?: Date | string | null;
  consents?: Record<string, boolean> | null;
  terms_accepted_at?: Date | string | null;
  password_changed_at?: Date | string | null;
  email_verified_at?: Date | string | null;
  email_bounced_at?: Date | string | null;
  token_version?: number | null;
  fcm_token?: string | null;
  language?: string | null;
  created_at: Date | string;
}

export interface UserEntity {
  id: number;
  name: string;
  email: string;
  phone?: string;
  bloodGroup?: string;
  emergencyNotes?: string;
  role: UserRole;
  isActive?: boolean;
  authProvider?: string;
  googleId?: string;
  avatarUrl?: string | null;
  deletionRequestedAt?: string | null;
  deletionScheduledFor?: string | null;
  deletionStatus?: "none" | "pending_review" | "cancelled" | null;
  age?: number | null;
  ageNoticeAck?: boolean;
  age_notice_ack?: boolean;
  ageConfirmed18Plus?: boolean;
  age_confirmed_18_plus?: boolean;
  ageConfirmedAt?: string | null;
  age_confirmed_at?: string | null;
  consents?: Record<string, boolean>;
  termsAcceptedAt?: string | null;
  terms_accepted_at?: string | null;
  emailVerified?: boolean;
  emailVerifiedAt?: string | null;
  language?: string;
  createdAt: string;
}

export class UserModel {
  static fromRow(row: UserRow): UserEntity {
    const termsAt =
      row.terms_accepted_at instanceof Date
        ? row.terms_accepted_at.toISOString()
        : row.terms_accepted_at != null
          ? String(row.terms_accepted_at)
          : undefined;
    const emailVerifiedAt =
      row.email_verified_at instanceof Date
        ? row.email_verified_at.toISOString()
        : row.email_verified_at != null
          ? String(row.email_verified_at)
          : null;
    const ageAck = Boolean(row.age_notice_ack);
    const age18 = Boolean(row.age_confirmed_18_plus);
    const ageConfirmedAt =
      row.age_confirmed_at instanceof Date
        ? row.age_confirmed_at.toISOString()
        : row.age_confirmed_at != null
          ? String(row.age_confirmed_at)
          : undefined;
    const consents =
      row.consents && typeof row.consents === "object"
        ? row.consents
        : undefined;

    const deletionRequestedAt =
      row.deletion_requested_at instanceof Date
        ? row.deletion_requested_at.toISOString()
        : row.deletion_requested_at != null
          ? String(row.deletion_requested_at)
          : null;
    const deletionScheduledFor =
      row.deletion_scheduled_for instanceof Date
        ? row.deletion_scheduled_for.toISOString()
        : row.deletion_scheduled_for != null
          ? String(row.deletion_scheduled_for)
          : null;
    const deletionStatus: "none" | "pending_review" | "cancelled" =
      row.deletion_status === "pending_review" ||
      row.deletion_status === "cancelled"
        ? row.deletion_status
        : "none";

    return {
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone || undefined,
      bloodGroup: row.blood_group || undefined,
      emergencyNotes: row.emergency_notes || undefined,
      role: row.role || "user",
      isActive: row.is_active !== undefined ? Boolean(row.is_active) : true,
      authProvider: row.auth_provider || "local",
      googleId: row.google_id || undefined,
      avatarUrl: row.avatar_url || null,
      deletionRequestedAt,
      deletionScheduledFor,
      deletionStatus,
      age: row.age != null ? Number(row.age) : undefined,
      ageNoticeAck: ageAck,
      age_notice_ack: ageAck,
      ageConfirmed18Plus: age18,
      age_confirmed_18_plus: age18,
      ageConfirmedAt,
      age_confirmed_at: ageConfirmedAt,
      consents,
      termsAcceptedAt: termsAt,
      terms_accepted_at: termsAt,
      emailVerified: Boolean(emailVerifiedAt),
      emailVerifiedAt,
      language: row.language || "en",
      createdAt:
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : String(row.created_at),
    };
  }
}
