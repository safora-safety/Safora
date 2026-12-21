import { apiClient } from './apiClient';
import { User, ApiResponse } from '@safora/shared-types';

export interface AuthResponseData {
  token: string;
  user: User;
}

function extractAuthPayload(
  body: any,
  fallbackMessage: string,
): { user: User; token: string } {
  const user = body?.user || body?.data?.user;
  const token = body?.token || body?.data?.token;
  if (!user || !token || typeof token !== 'string') {
    throw new Error(fallbackMessage);
  }
  return { user, token };
}

export class AuthService {
  static async login(
    email: string,
    password: string,
  ): Promise<{ user: User; token: string }> {
    try {
      const response = await apiClient.post<
        ApiResponse<AuthResponseData> & { token?: string; user?: User }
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
  ): Promise<{ user: User; token: string }> {
    try {
      const response = await apiClient.post<
        ApiResponse<AuthResponseData> & { token?: string; user?: User }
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
  ): Promise<{ user: User; token: string }> {
    try {
      const response = await apiClient.post<
        ApiResponse<AuthResponseData> & { token?: string; user?: User }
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

  static async updateProfile(data: {
    name?: string;
    email?: string;
    phone?: string;
    bloodGroup?: string;
    emergencyNotes?: string;
    age?: number;
    ageNoticeAck?: boolean;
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
  ): Promise<{ success: boolean; message: string; token?: string }> {
    try {
      const response = await apiClient.post<{
        success: boolean;
        message: string;
        token?: string;
        data?: { token?: string };
      }>('/auth/change-password', {
        oldPassword,
        newPassword,
        old_password: oldPassword,
        new_password: newPassword,
      });
      const token = response.data?.token || response.data?.data?.token;
      return {
        success: Boolean(response.data?.success),
        message: response.data?.message || 'Password updated.',
        token:
          typeof token === 'string' && token.length > 0 ? token : undefined,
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

  static async deleteAccount(): Promise<{ success: boolean; message: string }> {
    try {
      const response = await apiClient.delete<{
        success: boolean;
        message: string;
      }>('/users/me');
      return response.data;
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        err?.message ||
        'Failed to delete account. Please try again.';
      throw new Error(message);
    }
  }
}
