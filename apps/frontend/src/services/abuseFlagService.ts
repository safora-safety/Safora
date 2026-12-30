import { apiClient } from './api';
import { UserRole } from '@safora/shared-types';

export type AbuseFlagStatus = 'open' | 'actioned' | 'dismissed';

export interface ReportedChatMessageContext {
  id: number;
  threadKind: 'journey' | 'sos' | 'direct';
  kind: string;
  body: string | null;
  hasMedia: boolean;
  mediaSeconds: number | null;
  deleted: boolean;
  createdAt: string;
}

export interface GlobalBlockSummary {
  chatBlocks: Array<{
    blockerId: number;
    blockerName: string | null;
    blockerEmail: string | null;
    blockedId: number;
    blockedName: string | null;
    blockedEmail: string | null;
    createdAt: string;
  }>;
  guardianBlocks: Array<{
    id: number;
    blockerId: number;
    blockerName: string | null;
    blockerEmail: string | null;
    blockedId: number;
    blockedName: string | null;
    blockedEmail: string | null;
    reason: string | null;
    createdAt: string;
  }>;
}

export interface AbuseFlag {
  id: string | number;
  flaggedUserId: string | number;
  flaggedUserName?: string;
  flaggedUserEmail?: string;
  flaggedUserRole?: UserRole;
  flaggedUserIsActive?: boolean;
  flaggedUserOpenFlagsCount: number;
  flaggedByUserId?: string | number;
  flaggedByName?: string;
  flaggedByEmail?: string;
  reason: string;
  evidenceReportIds: Array<string | number>;
  reportedMessage?: ReportedChatMessageContext | null;
  status: AbuseFlagStatus;
  reviewedByUserId?: string | number | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateAbuseFlagInput {
  flaggedUserId: string | number;
  reason: string;
  evidenceReportIds?: Array<string | number>;
}

export interface AbuseFlagCounts {
  open: number;
  actioned: number;
  dismissed: number;
}

export interface AbuseFlagsResponse {
  flags: AbuseFlag[];
  counts: AbuseFlagCounts;
}

function normalizeEvidenceIds(raw: unknown): Array<string | number> {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((id) => (typeof id === 'number' || typeof id === 'string' ? id : String(id)))
    .filter((id) => String(id).trim().length > 0);
}

function normalizeAbuseFlag(raw: any): AbuseFlag {
  const flaggedUser = raw.flaggedUser || raw.flagged_user || {};
  const flaggedBy = raw.flaggedBy || raw.flagged_by || {};
  const reviewedBy = raw.reviewedBy || raw.reviewed_by || {};

  const isActiveRaw =
    raw.flaggedUserIsActive ??
    raw.flagged_user_is_active ??
    flaggedUser.isActive ??
    flaggedUser.is_active;

  const openFlagsCountRaw =
    raw.totalOpenFlagsForUser ??
    raw.total_open_flags_for_user ??
    raw.flaggedUserOpenFlagsCount ??
    raw.flagged_user_open_flags_count ??
    raw.openFlagsCount ??
    raw.open_flags_count ??
    flaggedUser.openFlagsCount ??
    flaggedUser.open_flags_count;

  const parsedStatus = String(raw.status || 'open').toLowerCase();
  const status: AbuseFlagStatus =
    parsedStatus === 'actioned' || parsedStatus === 'dismissed' ? parsedStatus : 'open';

  return {
    id: raw.id,
    flaggedUserId: raw.flaggedUserId ?? raw.flagged_user_id ?? flaggedUser.id ?? '',
    flaggedUserName:
      raw.flaggedUserName ||
      raw.flagged_user_name ||
      flaggedUser.name ||
      undefined,
    flaggedUserEmail:
      raw.flaggedUserEmail ||
      raw.flagged_user_email ||
      flaggedUser.email ||
      undefined,
    flaggedUserRole: (raw.flaggedUserRole ||
      raw.flagged_user_role ||
      flaggedUser.role ||
      undefined) as UserRole | undefined,
    flaggedUserIsActive: typeof isActiveRaw === 'boolean' ? isActiveRaw : undefined,
    flaggedUserOpenFlagsCount: Number.isFinite(Number(openFlagsCountRaw))
      ? Number(openFlagsCountRaw)
      : status === 'open'
      ? 1
      : 0,
    flaggedByUserId:
      raw.flaggedByUserId ??
      raw.flagged_by_user_id ??
      raw.flagger_id ??
      (typeof raw.flaggedBy === 'number' || typeof raw.flaggedBy === 'string'
        ? raw.flaggedBy
        : flaggedBy.id) ??
      (typeof raw.flagged_by === 'number' || typeof raw.flagged_by === 'string'
        ? raw.flagged_by
        : undefined),
    flaggedByName:
      raw.flaggedByName ||
      raw.flagged_by_name ||
      raw.flaggerName ||
      raw.flagger_name ||
      flaggedBy.name ||
      undefined,
    flaggedByEmail:
      raw.flaggedByEmail ||
      raw.flagged_by_email ||
      raw.flaggerEmail ||
      raw.flagger_email ||
      flaggedBy.email ||
      undefined,
    reason: raw.reason || '',
    evidenceReportIds: normalizeEvidenceIds(
      raw.evidenceReportIds ?? raw.evidence_report_ids
    ),
    reportedMessage: raw.reportedMessage || null,
    status,
    reviewedByUserId:
      raw.reviewedByUserId ??
      raw.reviewed_by_user_id ??
      (typeof raw.reviewedBy === 'number' || typeof raw.reviewedBy === 'string'
        ? raw.reviewedBy
        : reviewedBy.id) ??
      (typeof raw.reviewed_by === 'number' || typeof raw.reviewed_by === 'string'
        ? raw.reviewed_by
        : null),
    reviewedByName:
      raw.reviewedByName || raw.reviewed_by_name || reviewedBy.name || null,
    reviewedAt: raw.reviewedAt || raw.reviewed_at || null,
    createdAt: raw.createdAt || raw.created_at,
    updatedAt: raw.updatedAt || raw.updated_at,
  };
}

function computeCounts(flags: AbuseFlag[], rawCounts?: any): AbuseFlagCounts {
  if (
    rawCounts &&
    Number.isFinite(Number(rawCounts.open)) &&
    Number.isFinite(Number(rawCounts.actioned)) &&
    Number.isFinite(Number(rawCounts.dismissed))
  ) {
    return {
      open: Number(rawCounts.open),
      actioned: Number(rawCounts.actioned),
      dismissed: Number(rawCounts.dismissed),
    };
  }
  return flags.reduce<AbuseFlagCounts>(
    (acc, flag) => {
      acc[flag.status] = (acc[flag.status] || 0) + 1;
      return acc;
    },
    { open: 0, actioned: 0, dismissed: 0 }
  );
}

export const abuseFlagService = {
  async createAbuseFlag(input: CreateAbuseFlagInput): Promise<AbuseFlag> {
    const payload: Record<string, unknown> = {
      flaggedUserId: input.flaggedUserId,
      reason: input.reason.trim(),
    };
    if (input.evidenceReportIds && input.evidenceReportIds.length > 0) {
      payload.evidenceReportIds = input.evidenceReportIds;
    }
    const res = await apiClient.post<{ success?: boolean; flag?: any; data?: any }>(
      '/abuse-flags',
      payload
    );
    const rawFlag = res.data?.flag ?? res.data?.data ?? res.data;
    return normalizeAbuseFlag(rawFlag);
  },

  async getMyAbuseFlags(status?: AbuseFlagStatus): Promise<AbuseFlagsResponse> {
    const params = status ? { status } : undefined;
    const res = await apiClient.get<{
      success?: boolean;
      flags?: any[];
      counts?: any;
    }>('/abuse-flags/mine', { params });
    const rawList = Array.isArray(res.data?.flags) ? res.data.flags : [];
    const flags = rawList.map(normalizeAbuseFlag);
    const counts = computeCounts(flags, res.data?.counts);
    return { flags, counts };
  },

  async getAbuseFlags(status?: AbuseFlagStatus): Promise<AbuseFlagsResponse> {
    const params = status ? { status } : undefined;
    const res = await apiClient.get<{
      success?: boolean;
      flags?: any[];
      data?: any[];
      counts?: any;
    }>('/abuse-flags', { params });
    const rawList = Array.isArray(res.data?.flags)
      ? res.data.flags
      : Array.isArray(res.data?.data)
      ? res.data.data
      : Array.isArray(res.data)
      ? (res.data as any[])
      : [];
    const flags = rawList.map(normalizeAbuseFlag);
    const counts = computeCounts(flags, res.data?.counts);
    return { flags, counts };
  },

  async getGlobalBlocks(): Promise<GlobalBlockSummary> {
    const res = await apiClient.get<{
      success?: boolean;
      chatBlocks?: GlobalBlockSummary['chatBlocks'];
      guardianBlocks?: GlobalBlockSummary['guardianBlocks'];
    }>('/abuse-flags/blocks');
    return {
      chatBlocks: Array.isArray(res.data?.chatBlocks) ? res.data.chatBlocks : [],
      guardianBlocks: Array.isArray(res.data?.guardianBlocks)
        ? res.data.guardianBlocks
        : [],
    };
  },

  async reviewAbuseFlag(
    id: string | number,
    status: 'actioned' | 'dismissed'
  ): Promise<AbuseFlag> {
    const res = await apiClient.patch<{ success?: boolean; flag?: any; data?: any }>(
      `/abuse-flags/${id}`,
      { status }
    );
    const rawFlag = res.data?.flag ?? res.data?.data ?? res.data;
    return normalizeAbuseFlag(rawFlag);
  },
};
