import { apiClient } from './api';
import { MedicalCardData, SosAlert, SosNotification } from '@safora/shared-types';

export interface SosResponse {
  success: boolean;
  message?: string;
  alert?: SosAlert;
  contactsNotified?: number;
}

export interface AdminSosAlert {
  id: string | number;
  userId: string | number | null;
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
  escalationReason?: string | null;
  audioUrl?: string | null;
  isTest?: boolean;
  isFalseAlarm?: boolean;
  assignedResponderName?: string | null;
  assignedResponderPhone?: string | null;
  createdAt?: string;
}

export type SosCallbackOutcome = 'answered' | 'no_answer' | 'busy' | 'unreachable';

export interface SosDispatchEventItem {
  id: number;
  sosId: number;
  actorId: number | null;
  actorName: string | null;
  eventType: 'assigned' | 'note' | 'callback_attempt' | 'false_alarm' | 'status_change';
  note: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface EvidencePacketResponse {
  success: boolean;
  disclaimer: string;
  generatedAt: string;
  packet: {
    alert: {
      id: number;
      status: string;
      source?: string | null;
      latitude: number;
      longitude: number;
      batteryPercentage: number | null;
      audioUrl: string | null;
      isFalseAlarm: boolean;
      createdAt: string;
      resolvedAt: string | null;
    };
    deliveries: Array<{
      tier: number;
      channel: string;
      status: string;
      sentAt: string | null;
      ackedAt: string | null;
    }>;
    timeline: SosDispatchEventItem[];
    breadcrumbs: Array<{
      lat: number;
      lng: number;
      battery: number | null;
      recordedAt: string;
    }>;
    breadcrumbsTruncated?: boolean;
  };
}

export interface ResponseTimeAnalyticsData {
  totalAlerts: number;
  resolvedAlerts: number;
  falseAlarmCount: number;
  falseAlarmRate: number;
  avgTimeToAckSec: number | null;
  avgTimeToResolveSec: number | null;
  guardianAckRate: number;
  byHour: Array<{ hour: number; count: number }>;
  byDayOfWeek: Array<{ day: number; count: number }>;
}

export interface MedicalCardAuditLogItem {
  id: number;
  actorId: number | null;
  actorName: string | null;
  action: string;
  targetType: string;
  targetId: number | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface SosNotificationWithAlert extends SosNotification {
  sosAlertId?: string | number | null;
}

export interface AlertDeliveryItem {
  id: string | number;
  eventId: string;
  sosId: number;
  contactId: number | null;
  contactName: string | null;
  relationship: string | null;
  tier: 1 | 2 | 3;
  channel: 'fcm' | 'sms' | 'link';
  status: 'queued' | 'sent' | 'failed' | 'delivered' | 'acked';
  error: string | null;
  attempts: number;
  sentAt: string | null;
  ackedAt: string | null;
  createdAt: string;
}

export interface EscalationStateInfo {
  sosId: number;
  currentTier: 1 | 2 | 3;
  tierNotifiedAt: string;
  ackedAt: string | null;
  ackedByUserId: number | null;
  ackedByName: string | null;
  allClearSentAt: string | null;
}

export interface AlertDeliveryStatusResponse {
  escalationState: EscalationStateInfo | null;
  deliveries: AlertDeliveryItem[];
}

export const sosService = {
  // Fetch real citizen emergency alerts for operations staff queue
  async getAdminAlerts(includeTests: boolean = false): Promise<AdminSosAlert[]> {
    const query = includeTests ? '?includeTests=true' : '';
    const response = await apiClient.get<{ success: boolean; alerts: any[] }>(`/sos/alerts${query}`);
    if (response.data.alerts) {
      return response.data.alerts.map((a) => ({
        id: a.id,
        userId: a.user_id ?? a.userId ?? null,
        userName:
          (a.user_id ?? a.userId) == null
            ? 'Deleted User'
            : a.user_name || a.userName || 'Citizen Beacon',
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
        escalationReason: a.escalation_reason ?? a.escalationReason ?? null,
        audioUrl: a.audio_url || a.audioUrl,
        isTest: Boolean(a.is_test ?? a.isTest),
        isFalseAlarm: Boolean(a.is_false_alarm ?? a.isFalseAlarm),
        assignedResponderName: a.assigned_responder_name ?? a.assignedResponderName ?? null,
        assignedResponderPhone: a.assigned_responder_phone ?? a.assignedResponderPhone ?? null,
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

  // Fetch per-tier/per-channel escalation & delivery status for an SOS alert
  async getAlertDeliveries(
    alertId: string | number,
  ): Promise<AlertDeliveryStatusResponse> {
    const response = await apiClient.get<{
      success: boolean;
      escalationState: EscalationStateInfo | null;
      deliveries: AlertDeliveryItem[];
    }>(`/sos/${alertId}/deliveries`);
    return {
      escalationState: response.data.escalationState || null,
      deliveries: response.data.deliveries || [],
    };
  },

  // MED-1: Fetch encrypted medical card for an active non-drill SOS alert (audit-logged server-side)
  async getSosMedicalCard(
    alertId: string | number,
  ): Promise<{
    card: MedicalCardData | null;
    subjectName: string;
    audited: boolean;
  }> {
    const response = await apiClient.get<{
      success: boolean;
      card: MedicalCardData | null;
      subjectName: string;
      audited: boolean;
    }>(`/sos/${alertId}/medical-card`);
    return {
      card: response.data.card ?? null,
      subjectName: response.data.subjectName || 'Safora user',
      audited: Boolean(response.data.audited),
    };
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

  // ADM-1: Assign a field responder to an active non-drill SOS alert
  async assignResponder(
    sosId: string | number,
    responderName: string,
    responderPhone: string,
  ): Promise<SosDispatchEventItem> {
    const response = await apiClient.post<{
      success: boolean;
      event: SosDispatchEventItem;
    }>(`/sos/${sosId}/assign`, {
      responderName: responderName.trim(),
      responderPhone: responderPhone.trim(),
    });
    return response.data.event;
  },

  // ADM-1: Append a dispatch note to an operational SOS alert
  async addSosNote(
    sosId: string | number,
    note: string,
  ): Promise<SosDispatchEventItem> {
    const response = await apiClient.post<{
      success: boolean;
      event: SosDispatchEventItem;
    }>(`/sos/${sosId}/notes`, {
      note: note.trim(),
    });
    return response.data.event;
  },

  // ADM-1: Log a callback attempt against an operational SOS alert
  async logSosCallback(
    sosId: string | number,
    outcome: SosCallbackOutcome,
    note?: string,
  ): Promise<SosDispatchEventItem> {
    const response = await apiClient.post<{
      success: boolean;
      event: SosDispatchEventItem;
    }>(`/sos/${sosId}/callback`, {
      outcome,
      note: note?.trim() ? note.trim() : null,
    });
    return response.data.event;
  },

  // ADM-1: Mark an operational SOS alert as a false alarm (audit-logged server-side)
  async markFalseAlarm(
    sosId: string | number,
    reason?: string,
  ): Promise<{ isFalseAlarm: boolean; event?: SosDispatchEventItem }> {
    const response = await apiClient.post<{
      success: boolean;
      isFalseAlarm: boolean;
      event?: SosDispatchEventItem;
    }>(`/sos/${sosId}/false-alarm`, {
      reason: reason?.trim() ? reason.trim() : null,
    });
    return {
      isFalseAlarm: Boolean(response.data.isFalseAlarm),
      event: response.data.event,
    };
  },

  // ADM-1: Fetch chronological dispatch timeline for an operational SOS alert
  async getSosTimeline(sosId: string | number): Promise<SosDispatchEventItem[]> {
    const response = await apiClient.get<{
      success: boolean;
      events: SosDispatchEventItem[];
    }>(`/sos/${sosId}/timeline`);
    return response.data.events || [];
  },

  // ADM-4: Download non-certified evidence packet as JSON or PDF (audit-logged server-side)
  async downloadEvidencePacket(
    sosId: string | number,
    format: 'json' | 'pdf',
  ): Promise<{
    disclaimer: string;
    generatedAt: string;
    breadcrumbsTruncated: boolean;
    sha256Checksum?: string;
  }> {
    if (format === 'pdf') {
      const response = await apiClient.get(`/sos/${sosId}/evidence-packet?format=pdf`, {
        responseType: 'blob',
      });
      const pdfBlob =
        response.data instanceof Blob
          ? response.data
          : new Blob([response.data], { type: 'application/pdf' });
      triggerBlobDownload(pdfBlob, `safora-sos-${sosId}-evidence.pdf`);
      const headerHash =
        response.headers?.['x-evidence-sha256'] ||
        response.headers?.['X-Evidence-SHA256'];
      return {
        disclaimer: 'Generated by Safora; not certified evidence.',
        generatedAt: new Date().toISOString(),
        breadcrumbsTruncated: false,
        sha256Checksum: typeof headerHash === 'string' ? headerHash : undefined,
      };
    }

    const response = await apiClient.get<
      EvidencePacketResponse & { sha256Checksum?: string }
    >(`/sos/${sosId}/evidence-packet`);
    const data = response.data;
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    triggerBlobDownload(blob, `safora-evidence-sos-${sosId}.json`);
    return {
      disclaimer: data.disclaimer || 'Generated by Safora; not certified evidence.',
      generatedAt: data.generatedAt,
      breadcrumbsTruncated: Boolean(data.packet?.breadcrumbsTruncated),
      sha256Checksum: data.sha256Checksum,
    };
  },

  // ADM-3: Fetch SOS response-time analytics summary
  async getResponseTimeAnalytics(): Promise<ResponseTimeAnalyticsData> {
    const response = await apiClient.get<{
      success: boolean;
      analytics: ResponseTimeAnalyticsData;
    }>('/analytics/response-times');
    return response.data.analytics;
  },

  // ADM-3: Download SOS response-time analytics CSV
  async downloadResponseTimeCsv(): Promise<void> {
    const response = await apiClient.get('/analytics/response-times?format=csv', {
      responseType: 'blob',
    });
    const blob =
      response.data instanceof Blob
        ? response.data
        : new Blob([String(response.data)], { type: 'text/csv;charset=utf-8' });
    triggerBlobDownload(blob, 'safora-response-times.csv');
  },

  // MED-1 / ADM-4: Fetch sensitive staff access audit log
  async getMedicalCardAuditLog(limit: number = 50): Promise<MedicalCardAuditLogItem[]> {
    const response = await apiClient.get<{
      success: boolean;
      entries: MedicalCardAuditLogItem[];
    }>(`/medical-card/audit-log?limit=${encodeURIComponent(String(limit))}`);
    return response.data.entries || [];
  },
};
