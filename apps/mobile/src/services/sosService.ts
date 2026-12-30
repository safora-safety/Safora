import { Platform } from 'react-native';
import { getBatteryLevel } from 'react-native-device-info';
import { apiClient } from './apiClient';
import {
  SosAlert,
  TrustedContact,
  SosNotification,
  ApiResponse,
} from '@safora/shared-types';

export interface TriggerSosPayload {
  latitude: number;
  longitude: number;
  accuracy?: number;
  battery_percentage?: number;
  journey_id?: string | number | null;
  journeyId?: string | number | null;
  audio_url?: string | null;
}

export class SosService {
  /**
   * Broadcast emergency SOS alert with real GPS and battery telemetry
   */
  static async triggerSOS(payload: TriggerSosPayload): Promise<{
    alert: SosAlert;
    contactsNotified: number;
    isOffline?: boolean;
  }> {
    let batteryPercentage = payload.battery_percentage;
    if (batteryPercentage === undefined) {
      try {
        const level = await getBatteryLevel();
        if (typeof level === 'number' && !isNaN(level) && level >= 0) {
          batteryPercentage = Math.round(level * 100);
        }
      } catch {
        // Device doesn't support battery reading (e.g. simulator)
      }
    }

    const jId = payload.journey_id ?? payload.journeyId;

    const res = await apiClient.post<
      ApiResponse<{ alert: SosAlert; contactsNotified: number }> & {
        alert: SosAlert;
        contactsNotified: number;
      }
    >('/sos', {
      ...payload,
      journey_id: jId,
      journeyId: jId,
      battery_percentage: batteryPercentage,
    });

    return {
      alert: res.data.alert || (res.data as any).data?.alert,
      contactsNotified:
        res.data.contactsNotified ??
        (res.data as any).data?.contactsNotified ??
        0,
      isOffline: false,
    };
  }

  /**
   * Fetch user's registered emergency trusted contacts
   */
  static async getContacts(): Promise<TrustedContact[]> {
    const res = await apiClient.get<
      ApiResponse<{ contacts: TrustedContact[] }> & {
        contacts: TrustedContact[];
      }
    >('/sos/contacts');
    return res.data.contacts || (res.data as any).data?.contacts || [];
  }

  /**
   * Add a new emergency trusted contact
   */
  static async addContact(contact: {
    name: string;
    phone: string;
    email?: string;
    relationship?: string;
    priorityTier?: 1 | 2 | 3;
  }): Promise<TrustedContact> {
    const res = await apiClient.post<
      ApiResponse<{ contact: TrustedContact }> & {
        contact: TrustedContact;
      }
    >('/sos/contacts', contact);
    return res.data.contact || (res.data as any).data?.contact;
  }

  /**
   * Update an existing emergency trusted contact
   */
  static async updateContact(
    contactId: string | number,
    contact: {
      name: string;
      phone: string;
      email?: string;
      relationship?: string;
      priorityTier?: 1 | 2 | 3;
    },
  ): Promise<TrustedContact> {
    const res = await apiClient.put<
      ApiResponse<{ contact: TrustedContact }> & {
        contact: TrustedContact;
      }
    >(`/sos/contacts/${contactId}`, contact);
    return res.data.contact || (res.data as any).data?.contact;
  }

  /**
   * Resend guardian invitation (10-minute per-contact cooldown)
   */
  static async resendContactInvite(
    contactId: string | number,
  ): Promise<{ success: boolean; message: string }> {
    const res = await apiClient.post<{ success: boolean; message: string }>(
      `/sos/contacts/${contactId}/resend`,
    );
    return res.data;
  }

  /**
   * Delete an emergency trusted contact
   */
  static async deleteContact(contactId: string | number): Promise<void> {
    await apiClient.delete(`/sos/contacts/${contactId}`);
  }

  /**
   * Verify if a guardian email is registered on Safora
   */
  static async checkGuardian(
    email: string,
  ): Promise<{ exists: boolean; name?: string; error?: boolean }> {
    try {
      const res = await apiClient.get<{
        success: boolean;
        exists: boolean;
        name?: string;
      }>(`/sos/check-guardian?email=${encodeURIComponent(email)}`);
      return {
        exists: Boolean(res.data.exists),
        name: res.data.name,
      };
    } catch {
      return { exists: false, error: true };
    }
  }

  /**
   * Send a test drill alert to guardian
   */
  static async testGuardian(params: {
    contactId: string | number;
  }): Promise<{ success: boolean; deliveredToApp: boolean; message: string }> {
    try {
      const res = await apiClient.post<{
        success: boolean;
        deliveredToApp: boolean;
        message: string;
      }>('/sos/test-guardian', { contactId: params.contactId });
      return res.data;
    } catch (e: any) {
      return {
        success: false,
        deliveredToApp: false,
        message:
          e?.response?.data?.message ||
          'Failed to send drill alert. Please check your internet connection.',
      };
    }
  }

  /**
   * Fetch incoming safety notifications for guardian
   */
  static async getNotifications(): Promise<SosNotification[]> {
    try {
      const res = await apiClient.get<{
        success: boolean;
        notifications: SosNotification[];
      }>('/notifications');
      return res.data.notifications || [];
    } catch {
      return [];
    }
  }

  /**
   * Mark notification as read
   */
  static async markNotificationRead(id: string | number): Promise<void> {
    try {
      await apiClient.patch(`/notifications/${id}/read`);
    } catch {
      // Ignore
    }
  }

  /**
   * Mark all notifications as read
   */
  static async markAllNotificationsRead(): Promise<void> {
    try {
      await apiClient.patch('/notifications/read-all');
    } catch {
      // Ignore
    }
  }

  /**
   * Delete a single notification owned by the signed-in user
   */
  static async deleteNotification(id: string | number): Promise<void> {
    await apiClient.delete(`/notifications/${id}`);
  }

  /**
   * Delete multiple notifications owned by the signed-in user
   */
  static async deleteNotificationsBatch(
    ids: Array<string | number>,
  ): Promise<number> {
    const res = await apiClient.post<{
      success: boolean;
      deletedCount?: number;
    }>('/notifications/delete-batch', { ids });
    return Number(res.data?.deletedCount ?? ids.length);
  }

  /**
   * Clear all notifications owned by the signed-in user
   */
  static async clearAllNotifications(): Promise<number> {
    const res = await apiClient.delete<{
      success: boolean;
      deletedCount?: number;
    }>('/notifications');
    return Number(res.data?.deletedCount ?? 0);
  }

  /**
   * Upload real ambient audio evidence to backend Cloudinary service
   */
  static async uploadAudio(audioUri: string): Promise<{ audioUrl: string }> {
    const formData = new FormData();
    const cleanUri =
      Platform.OS === 'android' ? audioUri : audioUri.replace('file://', '');
    const isWav = cleanUri.toLowerCase().endsWith('.wav');
    formData.append('audio', {
      uri: cleanUri,
      type: isWav ? 'audio/wav' : 'audio/m4a',
      name: `sos_recording_${Date.now()}.${isWav ? 'wav' : 'm4a'}`,
    } as any);

    const res = await apiClient.post<{
      success: boolean;
      audioUrl: string;
      publicId: string;
    }>('/sos/upload-audio', formData);

    return { audioUrl: res.data.audioUrl };
  }

  /**
   * Attach uploaded audio evidence URL to existing SOS alert record
   */
  static async attachAudioToAlert(
    alertId: string | number,
    audioUrl: string,
  ): Promise<void> {
    await apiClient.patch(`/sos/${alertId}/audio`, {
      audio_url: audioUrl,
    });
  }

  /**
   * Fetch incoming guardian requests waiting for acceptance
   */
  static async getPendingRequests(): Promise<any[]> {
    try {
      const res = await apiClient.get<{ success: boolean; requests: any[] }>(
        '/sos/guardians/pending',
      );
      return res.data.requests || [];
    } catch {
      return [];
    }
  }

  /**
   * Fetch active wards (people who have accepted me as their guardian)
   */
  static async getWards(): Promise<any[]> {
    try {
      const res = await apiClient.get<{ success: boolean; wards: any[] }>(
        '/sos/guardians/wards',
      );
      return res.data.wards || [];
    } catch {
      return [];
    }
  }

  /**
   * Accept or decline a guardian request (returns detailed status for 403 unverified email)
   */
  static async respondToRequest(
    contactId: string | number,
    action: 'accept' | 'decline',
  ): Promise<{ ok: boolean; status?: number; message?: string }> {
    try {
      const res = await apiClient.post<{ success: boolean; message?: string }>(
        `/sos/guardians/requests/${contactId}/respond`,
        { action },
      );
      return { ok: Boolean(res.data.success), message: res.data.message };
    } catch (err: any) {
      return {
        ok: false,
        status: err?.response?.status,
        message: err?.response?.data?.message || err?.message,
      };
    }
  }

  /**
   * Step down as someone's guardian (DELETE /api/guardian/links/:id)
   */
  static async leaveGuardianLink(
    linkId: string | number,
  ): Promise<{ success: boolean; message: string }> {
    const res = await apiClient.delete<{ success: boolean; message: string }>(
      `/guardian/links/${linkId}`,
    );
    return res.data;
  }

  /**
   * Block future invitations ("I don't know this person")
   */
  static async blockGuardianLink(
    linkId: string | number,
    reason = "I don't know this person",
  ): Promise<{ success: boolean; message: string }> {
    const res = await apiClient.post<{ success: boolean; message: string }>(
      `/guardian/links/${linkId}/block`,
      { reason },
    );
    return res.data;
  }

  /**
   * Accept a guardian invitation using a token received via email
   */
  static async acceptGuardianInvite(
    token: string,
  ): Promise<{ success: boolean; message: string }> {
    const res = await apiClient.post<{ success: boolean; message: string }>(
      `/guardian/invites/${encodeURIComponent(token.trim())}/accept`,
    );
    return res.data;
  }

  /**
   * TRK-11: Acknowledge an incoming SOS alert ("I'm on it") to halt the escalation ladder
   */
  static async acknowledgeAlert(
    sosId: string | number,
  ): Promise<{
    success: boolean;
    acked: boolean;
    alreadyAcked: boolean;
    message?: string;
    currentTier?: number;
  }> {
    const res = await apiClient.post(`/sos/${sosId}/ack`);
    return res.data;
  }

  /**
   * TRK-11: Report on-device SMS delivery outcomes back to the server ledger
   */
  static async reportSmsStatus(
    sosId: string | number,
    results: Array<{
      contactId?: number | null;
      tier?: 1 | 2 | 3;
      status: 'queued' | 'sent' | 'failed' | 'delivered';
      error?: string | null;
    }>,
  ): Promise<{ success: boolean; recorded: number }> {
    const res = await apiClient.post(`/sos/${sosId}/sms-status`, { results });
    return res.data;
  }

  /**
   * Fetch escalation tier state & delivery rows for an SOS alert
   */
  static async getAlertDeliveries(
    sosId: string | number,
  ): Promise<{ escalationState: any | null; deliveries: any[] }> {
    const res = await apiClient.get(`/sos/${sosId}/deliveries`);
    return {
      escalationState: res.data.escalationState || null,
      deliveries: res.data.deliveries || [],
    };
  }
}
