import { apiClient } from './apiClient';
import { User, ApiResponse } from '@safora/shared-types';

export interface AuthResponseData {
  token: string;
  refreshToken?: string;
  user: User;
}

export interface AvatarAssetInput {
  uri: string;
  type?: string;
  fileName?: string;
  fileSize?: number;
}

export interface AccountDeletionResponse {
  success: boolean;
  status?: 'pending_review';
  scheduledFor?: string;
  graceDays?: number;
  message: string;
}

function extractAuthPayload(
  body: any,
  fallbackMessage: string,
): { user: User; token: string; refreshToken?: string } {
  const user = body?.user || body?.data?.user;
  const token = body?.token || body?.data?.token;
  const refreshToken = body?.refreshToken || body?.data?.refreshToken;
  if (!user || !token || typeof token !== 'string') {
    throw new Error(fallbackMessage);
  }
  return {
    user,
    token,
    refreshToken:
      typeof refreshToken === 'string' && refreshToken.length > 0
        ? refreshToken
        : undefined,
  };
}

export class AuthService {
  static async login(
    email: string,
    password: string,
  ): Promise<{ user: User; token: string; refreshToken?: string }> {
    try {
      const response = await apiClient.post<
        ApiResponse<AuthResponseData> & {
          token?: string;
          refreshToken?: string;
          user?: User;
        }
      >('/auth/login', { email, password });
      return extractAuthPayload(
        response.data,
        'Login failed: invalid response from server.',
      );
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.message ||
        'Login failed. Please check your connection and try again.';
      throw new Error(message);
    }
  }

  static async loginWithGoogle(
    idToken: string,
  ): Promise<{ user: User; token: string; refreshToken?: string }> {
    try {
      const response = await apiClient.post<
        ApiResponse<AuthResponseData> & {
          token?: string;
          refreshToken?: string;
          user?: User;
        }
      >('/auth/google', { idToken });
      return extractAuthPayload(
        response.data,
        'Google login failed: invalid response from server.',
      );
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.message ||
        'Google login failed. Please check your connection and try again.';
      throw new Error(message);
    }
  }

  static async register(
    name: string,
    email: string,
    phone: string,
    password: string,
  ): Promise<{ user: User; token: string; refreshToken?: string }> {
    try {
      const response = await apiClient.post<
        ApiResponse<AuthResponseData> & {
          token?: string;
          refreshToken?: string;
          user?: User;
        }
      >('/auth/register', { name, email, phone, password });
      return extractAuthPayload(
        response.data,
        'Registration failed: invalid response from server.',
      );
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.message ||
        'Registration failed. Please check your connection and try again.';
      throw new Error(message);
    }
  }

  static async logout(refreshToken?: string | null): Promise<void> {
    try {
      await apiClient.post(
        '/auth/logout',
        refreshToken ? { refreshToken } : {},
        { timeout: 5000, headers: { 'X-Skip-Auth-Logout': 'true' } },
      );
    } catch {
      // Best-effort revocation
    }
  }

  static async logoutAll(): Promise<{ success: boolean; message: string }> {
    const response = await apiClient.post<{ success: boolean; message: string }>(
      '/auth/logout-all',
    );
    return response.data;
  }

  static async updateProfile(data: {
    name?: string;
    email?: string;
    phone?: string;
    bloodGroup?: string;
    emergencyNotes?: string;
    age?: number;
    ageNoticeAck?: boolean;
    ageConfirmed18Plus?: boolean;
    ageConfirmedAt?: string;
    consents?: Record<string, boolean>;
    termsAcceptedAt?: string;
  }): Promise<{ user: User }> {
    try {
      const response = await apiClient.patch<
        ApiResponse<{ user: User }> & { user?: User }
      >('/auth/profile', {
        name: data.name,
        email: data.email,
        phone: data.phone,
        blood_group: data.bloodGroup,
        emergency_notes: data.emergencyNotes,
        age: data.age,
        age_notice_ack: data.ageNoticeAck,
        age_confirmed_18_plus: data.ageConfirmed18Plus,
        age_confirmed_at: data.ageConfirmedAt,
        consents: data.consents,
        terms_accepted_at: data.termsAcceptedAt,
      });
      const updatedUser =
        response.data.user || (response.data as any).data?.user;
      return { user: updatedUser };
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.message ||
        'Profile update failed. Please check your connection and try again.';
      throw new Error(message);
    }
  }

  static async changePassword(
    oldPassword: string,
    newPassword: string,
  ): Promise<{
    success: boolean;
    message: string;
    token?: string;
    refreshToken?: string;
  }> {
    try {
      const response = await apiClient.post<{
        success: boolean;
        message: string;
        token?: string;
        refreshToken?: string;
        data?: { token?: string; refreshToken?: string };
      }>('/auth/change-password', {
        oldPassword,
        newPassword,
        old_password: oldPassword,
        new_password: newPassword,
      });
      const token = response.data?.token || response.data?.data?.token;
      const refreshToken =
        response.data?.refreshToken || response.data?.data?.refreshToken;
      return {
        success: Boolean(response.data?.success),
        message: response.data?.message || 'Password updated.',
        token:
          typeof token === 'string' && token.length > 0 ? token : undefined,
        refreshToken:
          typeof refreshToken === 'string' && refreshToken.length > 0
            ? refreshToken
            : undefined,
      };
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        err?.message ||
        'Failed to change password. Please check your current password.';
      throw new Error(message);
    }
  }

  static async requestVerifyEmail(): Promise<{
    success: boolean;
    alreadyVerified?: boolean;
    cooldownSeconds?: number;
    message: string;
  }> {
    try {
      const response = await apiClient.post('/auth/verify-email/request');
      return response.data;
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.message ||
        'Could not send verification code. Please try again.';
      throw new Error(message);
    }
  }

  static async confirmVerifyEmail(
    code: string,
  ): Promise<{ success: boolean; message: string; user: User }> {
    try {
      const response = await apiClient.post('/auth/verify-email/confirm', {
        code: code.trim(),
      });
      return response.data;
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.message ||
        'Invalid or expired verification code.';
      throw new Error(message);
    }
  }

  static async forgotPassword(
    email: string,
  ): Promise<{ success: boolean; message: string }> {
    try {
      const response = await apiClient.post('/auth/forgot-password', {
        email: email.trim(),
      });
      return response.data;
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.message ||
        'Could not request password reset. Please try again.';
      throw new Error(message);
    }
  }

  static async resetPassword(
    email: string,
    code: string,
    newPassword: string,
  ): Promise<{ success: boolean; message: string }> {
    try {
      const response = await apiClient.post('/auth/reset-password', {
        email: email.trim(),
        code: code.trim(),
        newPassword,
      });
      return response.data;
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.message ||
        'Could not reset password. Please check the code and try again.';
      throw new Error(message);
    }
  }

  static async uploadAvatar(
    asset: AvatarAssetInput,
  ): Promise<{ avatarUrl: string; user?: User }> {
    if (!asset?.uri) {
      throw new Error('Please choose a valid photo to upload.');
    }
    try {
      const formData = new FormData();
      const mimeType = asset.type || 'image/jpeg';
      const fallbackExt = (mimeType.split('/')[1] || 'jpg').replace(
        /[^a-z0-9]/gi,
        '',
      );
      formData.append('avatar', {
        uri: asset.uri,
        type: mimeType,
        name: asset.fileName || `avatar_${Date.now()}.${fallbackExt}`,
      } as any);

      const response = await apiClient.post<
        ApiResponse<{ avatarUrl?: string; user?: User }> & {
          avatarUrl?: string;
          user?: User;
        }
      >('/users/me/avatar', formData);

      const user = response.data?.user || response.data?.data?.user;
      const avatarUrl =
        response.data?.avatarUrl ||
        response.data?.data?.avatarUrl ||
        user?.avatarUrl ||
        (user as any)?.avatar_url;

      if (!avatarUrl || typeof avatarUrl !== 'string') {
        throw new Error('Avatar upload succeeded without a photo URL.');
      }
      return { avatarUrl, user };
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        err?.message ||
        'Could not upload profile photo. Please try again.';
      throw new Error(message);
    }
  }

  static async removeAvatar(): Promise<{
    success: boolean;
    message?: string;
    user?: User;
  }> {
    try {
      const response = await apiClient.delete<
        ApiResponse<{ user?: User }> & { user?: User }
      >('/users/me/avatar');
      const user = response.data?.user || response.data?.data?.user;
      return {
        success: Boolean(response.data?.success ?? true),
        message: response.data?.message || 'Profile photo removed.',
        user,
      };
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        err?.message ||
        'Could not remove profile photo. Please try again.';
      throw new Error(message);
    }
  }

  static async deleteAccount(options: {
    password?: string;
    confirmEmail?: string;
  }): Promise<AccountDeletionResponse> {
    try {
      const response = await apiClient.delete<
        AccountDeletionResponse & {
          data?: {
            status?: 'pending_review';
            scheduledFor?: string;
            graceDays?: number;
          };
        }
      >('/auth/account', {
        data: options,
      });
      const body = response.data;
      return {
        success: Boolean(body?.success ?? true),
        status: body?.status || body?.data?.status,
        scheduledFor: body?.scheduledFor || body?.data?.scheduledFor,
        graceDays: body?.graceDays ?? body?.data?.graceDays,
        message:
          body?.message ||
          'Account deletion request submitted for review.',
      };
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        err?.message ||
        'Failed to delete account. Please try again.';
      throw new Error(message);
    }
  }

  static async cancelAccountDeletion(): Promise<{
    success: boolean;
    message: string;
    user?: User;
  }> {
    try {
      const response = await apiClient.post<
        ApiResponse<{ user?: User }> & { user?: User }
      >('/auth/account/cancel-deletion');
      const user = response.data?.user || response.data?.data?.user;
      return {
        success: Boolean(response.data?.success ?? true),
        message:
          response.data?.message ||
          'Your account deletion request has been cancelled.',
        user,
      };
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        err?.message ||
        'Could not cancel deletion request. Please try again.';
      throw new Error(message);
    }
  }

  /**
   * D8 (Anti-Coercion): Inspect who can currently see the user's live location/alerts.
   */
  static async getVisibilityState(): Promise<{
    activeGuardians?: Array<{
      id: string | number;
      name: string;
      relationship?: string;
      status?: string;
    }>;
    activeJourneys?: Array<{
      id: string | number;
      status?: string;
      type?: string;
      startedAt?: string;
    }>;
    pendingInvites?: Array<{
      id: string | number;
      name: string;
      relationship?: string;
    }>;
    activeCheckins?: Array<{
      id: string | number;
      dueAt?: string;
      status?: string;
    }>;
    activeSosAlerts?: Array<{
      id: string | number;
      status?: string;
      createdAt?: string;
    }>;
    [key: string]: any;
  }> {
    const response = await apiClient.get('/users/me/visibility');
    const vis = response.data?.visibility ?? response.data ?? {};
    return {
      ...response.data,
      activeGuardians:
        vis.guardiansWhoCanSeeYou ?? vis.activeGuardians ?? [],
      activeJourneys: vis.activeJourneys ?? [],
      pendingInvites: vis.pendingInvites ?? [],
      activeCheckins: vis.activeCheckins ?? [],
      activeSosAlerts: vis.activeSosAlerts ?? [],
    };
  }

  /**
   * D10 (Anti-Coercion): Safe Exit — revoke all guardians & terminate active walks.
   */
  static async triggerSafeExit(): Promise<{
    success: boolean;
    message?: string;
    guardiansRevoked?: number;
    journeysEnded?: number;
    revokedContacts?: number;
    completedJourneys?: number;
    invalidatedInvites?: number;
  }> {
    const response = await apiClient.post('/users/me/safe-exit');
    return {
      ...response.data,
      guardiansRevoked:
        response.data?.revokedContacts ?? response.data?.guardiansRevoked,
      journeysEnded:
        response.data?.completedJourneys ?? response.data?.journeysEnded,
    };
  }
}
