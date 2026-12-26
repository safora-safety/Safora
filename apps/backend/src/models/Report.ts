import { HazardCategory, HazardStatus } from "@safora/shared-types";

export interface ReportRow {
  id: number;
  user_id?: number | null;
  reporter_name?: string | null;
  reporter_email?: string | null;
  category: HazardCategory;
  title: string;
  description?: string | null;
  severity: number;
  latitude: number;
  longitude: number;
  photo_url?: string | null;
  source?: string | null;
  resolution_notes?: string | null;
  confirmations_count: number;
  status: HazardStatus;
  distance_meters?: number | string | null;
  duplicate_of?: number | null;
  exif_flagged?: boolean | null;
  show_reporter_name?: boolean | null;
  exif_metadata?: {
    hasExif?: boolean;
    lat?: number;
    lng?: number;
    takenAt?: string;
    warning?: string | null;
    distanceKm?: number | null;
    ageDays?: number | null;
  } | null;
  reporter_trust_score?: number | null;
  created_at: Date | string;
}

export interface ReportEntity {
  id: string | number;
  userId?: number | string | null;
  reporterName?: string;
  reporterEmail?: string;
  showReporterName?: boolean;
  reporterDisplay?: string | null;
  category: HazardCategory;
  title: string;
  description?: string;
  severity: number;
  latitude: number;
  longitude: number;
  photoUrl?: string | null;
  source?: string;
  resolutionNotes?: string;
  confirmationsCount?: number;
  status: HazardStatus;
  distanceMeters?: number;
  duplicateOf?: number | null;
  exifFlagged?: boolean;
  exifWarning?: string | null;
  createdAt: string;
}

export interface PublicReportDto {
  id: string | number;
  category: HazardCategory;
  title: string;
  description?: string;
  severity: number;
  latitude: number;
  longitude: number;
  photoUrl?: string | null;
  source?: string;
  resolutionNotes?: string;
  confirmationsCount?: number;
  status: HazardStatus;
  distanceMeters?: number;
  duplicateOf?: number | null;
  exifFlagged?: boolean;
  exifWarning?: string | null;
  reporterDisplay?: string | null;
  createdAt: string;
}

export interface StaffReportDto extends PublicReportDto {
  userId?: number | string | null;
  reporterName?: string;
  reporterEmail?: string;
  showReporterName?: boolean;
}

function extractFirstName(name?: string | null): string | null {
  if (typeof name !== "string") return null;
  const trimmed = name.trim();
  if (!trimmed) return null;
  const first = trimmed.split(/\s+/)[0];
  if (!first || first.includes("@") || /^\+?[\d()-]{7,}$/.test(first)) {
    return null;
  }
  return first;
}

export class ReportModel {
  static fromRow(row: ReportRow): ReportEntity {
    const showReporterName =
      row.category === "harassment" ? false : Boolean(row.show_reporter_name);
    const reporterDisplay = showReporterName
      ? extractFirstName(row.reporter_name)
      : null;

    return {
      id: row.id,
      userId: row.user_id,
      reporterName: row.reporter_name || undefined,
      reporterEmail: row.reporter_email || undefined,
      showReporterName,
      reporterDisplay,
      category: row.category,
      title: row.title,
      description: row.description || undefined,
      severity: Number(row.severity),
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      photoUrl: row.photo_url || null,
      source: row.source || "admin_dispatch",
      resolutionNotes: row.resolution_notes || undefined,
      confirmationsCount: Number(row.confirmations_count || 0),
      status: row.status || "active",
      distanceMeters:
        row.distance_meters != null
          ? Math.round(Number(row.distance_meters))
          : undefined,
      duplicateOf: row.duplicate_of ?? null,
      exifFlagged: Boolean(row.exif_flagged),
      exifWarning: row.exif_metadata?.warning ?? null,
      createdAt:
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : String(row.created_at),
    };
  }

  static toPublic(report: ReportEntity | any): PublicReportDto {
    const {
      userId: _userId,
      reporterName,
      reporterEmail: _reporterEmail,
      showReporterName,
      reporterDisplay,
      ...publicFields
    } = report;
    const allowName =
      showReporterName === true && report.category !== "harassment";
    const candidate =
      typeof reporterName === "string" && reporterName.trim()
        ? reporterName
        : reporterDisplay;
    const firstName = allowName ? extractFirstName(candidate) : null;
    if (firstName) {
      return { ...publicFields, reporterDisplay: firstName };
    }
    return publicFields;
  }

  static toStaff(report: ReportEntity | any): StaffReportDto {
    return report;
  }
}
