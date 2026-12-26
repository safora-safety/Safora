import { SosAlertStatus } from "@safora/shared-types";

export interface SosAlertRow {
  id: number;
  user_id: number | null;
  journey_id?: number | null;
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  battery_percentage?: number | null;
  audio_url?: string | null;
  is_test?: boolean;
  source?: string | null;
  escalation_reason?: string | null;
  status: SosAlertStatus;
  resolved_at?: Date | string | null;
  assigned_responder_name?: string | null;
  assigned_responder_phone?: string | null;
  is_false_alarm?: boolean;
  created_at: Date | string;
}

export interface SosAlertEntity {
  id: number;
  userId: number | null;
  journeyId?: number | null;
  latitude: number;
  longitude: number;
  accuracy?: number;
  batteryPercentage?: number;
  audioUrl?: string;
  isTest?: boolean;
  source?: string;
  escalationReason?: string | null;
  status: SosAlertStatus;
  resolvedAt?: string | null;
  assignedResponderName?: string | null;
  assignedResponderPhone?: string | null;
  isFalseAlarm?: boolean;
  createdAt: string;
}

export class SosAlertModel {
  static fromRow(row: SosAlertRow): SosAlertEntity {
    return {
      id: row.id,
      userId: row.user_id,
      journeyId: row.journey_id,
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      accuracy: row.accuracy != null ? Number(row.accuracy) : undefined,
      batteryPercentage:
        row.battery_percentage != null
          ? Number(row.battery_percentage)
          : undefined,
      audioUrl: row.audio_url || undefined,
      isTest: Boolean(row.is_test),
      source: row.source || undefined,
      escalationReason: row.escalation_reason || null,
      status: row.status || "dispatched",
      resolvedAt: row.resolved_at
        ? row.resolved_at instanceof Date
          ? row.resolved_at.toISOString()
          : String(row.resolved_at)
        : null,
      assignedResponderName: row.assigned_responder_name || null,
      assignedResponderPhone: row.assigned_responder_phone || null,
      isFalseAlarm: Boolean(row.is_false_alarm),
      createdAt:
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : String(row.created_at),
    };
  }
}
