import { apiClient } from './api';
import { User, UserRole } from '@safora/shared-types';

export interface UserListParams {
  search?: string;
  role?: string;
  page?: number;
  limit?: number;
}

export interface UserListResponse {
  success: boolean;
  users: User[];
  total: number;
  page: number;
  totalPages: number;
}

export interface UserStats {
  total: number;
  admins: number;
  moderators: number;
  users: number;
}

export interface DeletionRequestItem {
  id: number | string;
  userId: number | string;
  name: string;
  email: string;
  phone?: string | null;
  role: UserRole;
  avatarUrl?: string | null;
  deletionStatus: string;
  requestedAt: string | null;
  scheduledFor: string | null;
  daysRemaining: number | null;
  reason?: string | null;
}

export interface DeletionActionResponse {
  success: boolean;
  message?: string;
  [key: string]: unknown;
}

const computeDaysRemaining = (scheduledFor: string | null): number | null => {
  if (!scheduledFor) return null;
  const target = new Date(scheduledFor).getTime();
  if (!Number.isFinite(target)) return null;
  const diffMs = target - Date.now();
  return Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
};

const normalizeDeletionRequest = (raw: any): DeletionRequestItem => {
  const userId = raw.userId ?? raw.user_id ?? raw.id;
  const requestedAt =
    raw.requestedAt ?? raw.requested_at ?? raw.deletionRequestedAt ?? raw.deletion_requested_at ?? null;
  const scheduledFor =
    raw.scheduledFor ?? raw.scheduled_for ?? raw.deletionScheduledFor ?? raw.deletion_scheduled_for ?? null;
  const rawDays = raw.daysRemaining ?? raw.days_remaining;
  const daysRemaining =
    typeof rawDays === 'number' && Number.isFinite(rawDays)
      ? rawDays
      : computeDaysRemaining(scheduledFor);

  return {
    id: raw.id ?? userId,
    userId,
    name: raw.name || raw.userName || raw.user_name || 'Unknown Member',
    email: raw.email || raw.userEmail || raw.user_email || '—',
    phone: raw.phone ?? raw.userPhone ?? raw.user_phone ?? null,
    role: (raw.role || 'user') as UserRole,
    avatarUrl: raw.avatarUrl ?? raw.avatar_url ?? null,
    deletionStatus: raw.deletionStatus ?? raw.deletion_status ?? 'pending_review',
    requestedAt,
    scheduledFor,
    daysRemaining,
    reason: raw.reason ?? raw.deletionReason ?? raw.deletion_reason ?? null,
  };
};

export const userService = {
  async getUsers(params: UserListParams = {}): Promise<UserListResponse> {
    const res = await apiClient.get<UserListResponse>('/users', { params });
    return res.data;
  },

  async getUserStats(): Promise<UserStats> {
    const res = await apiClient.get<{ success: boolean; stats: UserStats }>('/users/stats');
    return res.data.stats;
  },

  async updateUserRole(id: string | number, role: UserRole): Promise<User> {
    const res = await apiClient.patch<{ success: boolean; user: User }>(`/users/${id}/role`, { role });
    return res.data.user;
  },

  async updateUserStatus(id: string | number, isActive: boolean): Promise<User> {
    const res = await apiClient.patch<{ success: boolean; user: User }>(`/users/${id}/status`, { isActive });
    return res.data.user;
  },

  async createUser(data: { name: string; email: string; phone?: string; password: string; role?: UserRole }): Promise<User> {
    const payload: Record<string, string> = {
      name: data.name,
      email: data.email,
      password: data.password,
    };
    if (data.phone && data.phone.trim()) {
      payload.phone = data.phone.trim();
    }
    const res = await apiClient.post<{ success: boolean; user: User; token: string }>('/auth/register', payload);
    const createdUser = res.data.user;
    if (data.role && data.role !== 'user') {
      try {
        return await this.updateUserRole(createdUser.id, data.role);
      } catch (roleErr: any) {
        const err = new Error(
          roleErr?.response?.data?.message ||
            `User '${createdUser.name}' was created as a standard user, but assigning role '${data.role.toUpperCase()}' failed.`
        ) as Error & { userCreated?: boolean; createdUser?: User };
        err.userCreated = true;
        err.createdUser = createdUser;
        throw err;
      }
    }
    return createdUser;
  },

  async getDeletionRequests(): Promise<DeletionRequestItem[]> {
    const res = await apiClient.get<{
      success?: boolean;
      requests?: any[];
      deletionRequests?: any[];
      users?: any[];
    }>('/users/deletion-requests');
    const data = res.data;
    const list = Array.isArray(data)
      ? data
      : data?.requests || data?.deletionRequests || data?.users || [];
    return list.map(normalizeDeletionRequest);
  },

  async approveDeletionRequest(userId: string | number): Promise<DeletionActionResponse> {
    const res = await apiClient.post<DeletionActionResponse>(
      `/users/deletion-requests/${userId}/approve`
    );
    return res.data;
  },

  async rejectDeletionRequest(userId: string | number): Promise<DeletionActionResponse> {
    const res = await apiClient.post<DeletionActionResponse>(
      `/users/deletion-requests/${userId}/reject`
    );
    return res.data;
  },
};
