import { apiClient } from './api';
import { SosAlert, SosNotification } from '@safora/shared-types';

export interface SosResponse {
  success: boolean;
  message?: string;
  alert?: SosAlert;
  contactsNotified?: number;
}

export interface AdminSosAlert {
  id: string | number;
  userId: string | number;
  userName?: string;
  userPhone?: string;
  userEmail?: string;
  journeyId?: string | number | null;
  latitude: number;
  longitude: number;
  accuracy?: number;
  batteryPercentage?: number;
  status: 'dispatched' | 'acknowledged' | 'resolved';
  source?: 'user' | 'watchdog' | 'test' | 'lockscreen_notification' | string;
  audioUrl?: string | null;
  isTest?: boolean;
  createdAt?: string;
}

export interface SosNotificationWithAlert extends SosNotification {
  sosAlertId?: string | number | null;
}

export const sosService = {
  // Fetch real citizen emergency alerts for operations staff queue
  async getAdminAlerts(): Promise<AdminSosAlert[]> {
    const response = await apiClient.get<{ success: boolean; alerts: any[] }>('/sos/alerts');
    if (response.data.alerts) {
      return response.data.alerts.map((a) => ({
        id: a.id,
        userId: a.user_id ?? a.userId,
        userName: a.user_name || a.userName || 'Citizen Beacon',
        userPhone: a.user_phone || a.userPhone,
        userEmail: a.user_email || a.userEmail,
        journeyId: a.journey_id ?? a.journeyId,
        latitude: Number(a.latitude),
        longitude: Number(a.longitude),
        accuracy: a.accuracy != null ? Number(a.accuracy) : undefined,
        batteryPercentage:
          a.battery_percentage !== undefined && a.battery_percentage !== null
            ? Number(a.battery_percentage)
            : a.batteryPercentage !== undefined && a.batteryPercentage !== null
            ? Number(a.batteryPercentage)
            : undefined,
        status: a.status || 'dispatched',
        source: a.source || 'user',
        audioUrl: a.audio_url || a.audioUrl,
        isTest: Boolean(a.is_test ?? a.isTest),
        createdAt: a.created_at || a.createdAt,
      }));
    }
    return [];
  },

  // Update alert status (staff only)
  async updateAlertStatus(
    alertId: string | number,
    status: 'dispatched' | 'acknowledged' | 'resolved',
  ): Promise<void> {
    await apiClient.patch(`/sos/${alertId}/status`, { status });
  },

  // Fetch inbound notifications / SOS feeds
  async getNotifications(): Promise<SosNotificationWithAlert[]> {
    const response = await apiClient.get<{ success: boolean; notifications: any[] }>('/notifications');
    if (response.data.notifications) {
      return response.data.notifications.map((n) => ({
        id: n.id,
        userId: n.userId,
        senderId: n.senderId,
        senderName: n.senderName || 'Emergency Beacon',
        senderPhone: n.senderPhone,
        type: n.type || 'sos_alert',
        title: n.title,
        body: n.body,
        latitude: n.latitude != null && Number.isFinite(Number(n.latitude)) ? Number(n.latitude) : null,
        longitude: n.longitude != null && Number.isFinite(Number(n.longitude)) ? Number(n.longitude) : null,
        batteryPercentage:
          n.batteryPercentage !== undefined && n.batteryPercentage !== null
            ? Number(n.batteryPercentage)
            : undefined,
        audioUrl: n.audioUrl,
        isTest: Boolean(n.isTest),
        isRead: Boolean(n.isRead),
        createdAt: n.createdAt,
        sosAlertId: n.sosAlertId ?? null,
      }));
    }
    return [];
  },

  // Mark an emergency notification as resolved / acknowledged
  async markRead(notificationId: string | number): Promise<void> {
    await apiClient.patch(`/notifications/${notificationId}/read`);
  },

  async markAllRead(): Promise<void> {
    await apiClient.patch('/notifications/read-all');
  },

  // Direct trigger for testing dispatcher workflow (Administrative Drill)
  async triggerDispatcherSOS(latitude: number, longitude: number, battery: number = 85): Promise<SosResponse> {
    const response = await apiClient.post<SosResponse>('/sos', {
      latitude,
      longitude,
      accuracy: 5.0,
      battery_percentage: battery,
      is_test: true,
    });
    return response.data;
  },
};
