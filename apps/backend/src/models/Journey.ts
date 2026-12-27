import { JourneyStatus, Coordinates } from "@safora/shared-types";

export interface JourneyRow {
  id: number;
  user_id: number;
  origin_lat: number;
  origin_lng: number;
  dest_lat: number;
  dest_lng: number;
  planned_route?: any;
  trusted_contact_ids?: number[] | null;
  status: JourneyStatus;
  started_at: Date | string;
  expected_arrival_at?: Date | string | null;
  ended_at?: Date | string | null;
  // V1 watchdog columns
  last_lat?: number | null;
  last_lng?: number | null;
  last_seen_at?: Date | string | null;
  deviated_at?: Date | string | null;
  escalated_at?: Date | string | null;
  // V2 Phase 3 columns
  mode?: string | null;
  type?: string | null;
  escalation_reason?: string | null;
  lost_contact_warned_at?: Date | string | null;
  lost_contact_soft_notified_at?: Date | string | null;
  overdue_warned_at?: Date | string | null;
  overdue_soft_notified_at?: Date | string | null;
}

export interface JourneyEntity {
  id: number;
  userId: number;
  origin: Coordinates;
  destination: Coordinates;
  plannedRoute?: Coordinates[] | [number, number][];
  trustedContactIds: number[];
  status: JourneyStatus;
  type: "safe_walk" | "walk_with_me";
  mode: "walk" | "bicycle" | "bike" | "scooter" | "car";
  escalationReason?: string | null;
  startedAt: string;
  expectedArrivalAt?: string;
  endedAt?: string;
}

export class JourneyModel {
  static fromRow(row: JourneyRow): JourneyEntity {
    return {
      id: row.id,
      userId: row.user_id,
      origin: {
        latitude: Number(row.origin_lat),
        longitude: Number(row.origin_lng),
      },
      destination: {
        latitude: Number(row.dest_lat),
        longitude: Number(row.dest_lng),
      },
      plannedRoute: row.planned_route || undefined,
      trustedContactIds: row.trusted_contact_ids || [],
      status: row.status || "active",
      type: row.type === "walk_with_me" ? "walk_with_me" : "safe_walk",
      mode:
        row.mode === "bicycle" ||
        row.mode === "bike" ||
        row.mode === "scooter" ||
        row.mode === "car"
          ? row.mode
          : "walk",
      escalationReason: row.escalation_reason || null,
      startedAt:
        row.started_at instanceof Date
          ? row.started_at.toISOString()
          : String(row.started_at),
      expectedArrivalAt: row.expected_arrival_at
        ? row.expected_arrival_at instanceof Date
          ? row.expected_arrival_at.toISOString()
          : String(row.expected_arrival_at)
        : undefined,
      endedAt: row.ended_at
        ? row.ended_at instanceof Date
          ? row.ended_at.toISOString()
          : String(row.ended_at)
        : undefined,
    };
  }
}
