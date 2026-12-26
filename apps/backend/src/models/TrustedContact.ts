import { TrustedContactStatus } from "@safora/shared-types";

export interface TrustedContactRow {
  id: number;
  user_id: number;
  name: string;
  phone: string;
  email?: string | null;
  relationship?: string | null;
  status?: string | null;
  guardian_user_id?: number | null;
  priority_tier?: number | null;
  accepted_at?: Date | string | null;
  revoked_at?: Date | string | null;
  language?: string | null;
  created_at: Date | string;
}

export interface TrustedContactEntity {
  id: number;
  userId: number;
  name: string;
  phone: string;
  email?: string;
  hasSaforaAccount?: boolean;
  status?: TrustedContactStatus;
  guardianUserId?: number | null;
  relationship?: string;
  priorityTier: 1 | 2 | 3;
  acceptedAt?: string | null;
  revokedAt?: string | null;
  language?: string;
  createdAt: string;
}

function normalizeTier(raw: unknown): 1 | 2 | 3 {
  const n = Number(raw);
  if (n === 2) return 2;
  if (n === 3) return 3;
  return 1;
}

export class TrustedContactModel {
  static fromRow(
    row: TrustedContactRow,
    hasSaforaAccount?: boolean,
  ): TrustedContactEntity {
    return {
      id: row.id,
      userId: row.user_id,
      name: row.name,
      phone: row.phone,
      email: row.email || undefined,
      hasSaforaAccount: hasSaforaAccount ?? Boolean(row.guardian_user_id),
      status: (row.status as TrustedContactStatus) || "pending",
      guardianUserId: row.guardian_user_id || undefined,
      relationship: row.relationship || undefined,
      priorityTier: normalizeTier(row.priority_tier),
      acceptedAt:
        row.accepted_at instanceof Date
          ? row.accepted_at.toISOString()
          : row.accepted_at != null
            ? String(row.accepted_at)
            : null,
      revokedAt:
        row.revoked_at instanceof Date
          ? row.revoked_at.toISOString()
          : row.revoked_at != null
            ? String(row.revoked_at)
            : null,
      language: row.language || "en",
      createdAt:
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : String(row.created_at),
    };
  }
}
