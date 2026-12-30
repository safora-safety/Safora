import { NotificationType, SosNotification } from "@safora/shared-types";

export interface NotificationRow {
  id: number;
  user_id: number;
  sender_id?: number | null;
  sender_name: string;
  sender_phone?: string | null;
  type: string;
  title: string;
  body: string;
  latitude?: number | null;
  longitude?: number | null;
  battery_percentage?: number | null;
  audio_url?: string | null;
  sos_alert_id?: number | null;
  journey_id?: number | null;
  sos_status?: string | null;
  acked_by_me?: boolean | null;
  is_test: boolean;
  is_read: boolean;
  created_at: Date | string;
}

export class NotificationModel {
  static fromRow(row: NotificationRow): SosNotification {
    return {
      id: row.id,
      userId: row.user_id,
      senderId: row.sender_id || undefined,
      senderName: row.sender_name,
      senderPhone: row.sender_phone || undefined,
      type: (row.type as NotificationType) || "sos_alert",
      title: row.title,
      body: row.body,
      latitude:
        row.latitude !== null && row.latitude !== undefined
          ? Number(row.latitude)
          : null,
      longitude:
        row.longitude !== null && row.longitude !== undefined
          ? Number(row.longitude)
          : null,
      batteryPercentage:
        row.battery_percentage !== null && row.battery_percentage !== undefined
          ? Number(row.battery_percentage)
          : undefined,
      audioUrl: row.audio_url || undefined,
      sosAlertId: row.sos_alert_id ?? null,
      journeyId:
        row.journey_id !== null && row.journey_id !== undefined
          ? Number(row.journey_id)
          : null,
      sosStatus: (row.sos_status as any) || null,
      ackedByMe: Boolean(row.acked_by_me),
      isTest: Boolean(row.is_test),
      isRead: Boolean(row.is_read),
      createdAt:
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : String(row.created_at),
    };
  }
}
