// ==========================================
// SAFORA Shared Domain Models & Contracts
// ==========================================

// User roles:
// 'user' = Mobile App (Citizen, Student, Community Walker)
// 'admin' | 'moderator' = Web Operations Command Center Only
export type UserRole = 'user' | 'admin' | 'moderator';

export interface User {
  id: string | number;
  name: string;
  email: string;
  phone?: string;
  bloodGroup?: string;
  emergencyNotes?: string;
  role?: UserRole;
  isActive?: boolean;
  authProvider?: string;
  googleId?: string;
  avatarUrl?: string;
  age?: number | null;
  ageNoticeAck?: boolean;
  age_notice_ack?: boolean;
  termsAcceptedAt?: string | null;
  terms_accepted_at?: string | null;
  createdAt?: string;
}

export type HazardCategory =
  | 'lighting'
  | 'road_hazard'
  | 'waterlogging'
  | 'isolated_area'
  | 'traffic'
  | 'other';

export type HazardStatus = 'active' | 'resolved' | 'duplicate' | 'fake';

export type HazardSource =
  | 'campus_security'
  | 'municipal_sync'
  | 'police_liaison'
  | 'admin_dispatch'
  | 'community_crowdsource';

export interface HazardReport {
  id: string | number;
  userId?: string | number | null;
  reporterName?: string;
  category: HazardCategory;
  title: string;
  description?: string;
  severity: number; // 1 to 5
  latitude: number;
  longitude: number;
  photoUrl?: string | null;
  source?: HazardSource | string;
  resolutionNotes?: string;
  confirmationsCount?: number;
  status: HazardStatus;
  distanceMeters?: number;
  createdAt?: string;
}

export interface TrustedContact {
  id: string | number;
  userId: string | number;
  name: string;
  phone: string;
  email?: string;
  hasSaforaAccount?: boolean;
  status?: 'pending' | 'accepted' | 'declined';
  guardianUserId?: string | number | null;
  relationship?: string;
  createdAt?: string;
}

export type JourneyStatus = 'active' | 'completed' | 'cancelled' | 'deviated';

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface Journey {
  id: string | number;
  userId: string | number;
  origin: Coordinates;
  destination: Coordinates;
  plannedRoute?: Coordinates[] | [number, number][];
  trustedContactIds: (string | number)[];
  status: JourneyStatus;
  startedAt?: string;
  expectedArrivalAt?: string;
  endedAt?: string;
}

export type SosAlertStatus = 'dispatched' | 'acknowledged' | 'resolved';

export interface SosAlert {
  id: string | number;
  userId: string | number;
  journeyId?: string | number | null;
  latitude: number;
  longitude: number;
  accuracy?: number;
  batteryPercentage?: number;
  status: SosAlertStatus;
  audioUrl?: string;
  isTest?: boolean;
  source?: string;
  createdAt?: string;
}

export interface SosNotification {
  id: string | number;
  userId: string | number;
  senderId?: string | number;
  senderName: string;
  senderPhone?: string;
  type: 'sos_alert' | 'test_drill' | 'guardian_request';
  title: string;
  body: string;
  latitude: number | null;
  longitude: number | null;
  batteryPercentage?: number;
  audioUrl?: string;
  sosAlertId?: string | number | null;
  isTest: boolean;
  isRead: boolean;
  createdAt: string;
}

export interface SafetyScoreResponse {
  latitude: number;
  longitude: number;
  safetyScore: number; // 0 to 100
  riskLevel: 'safe' | 'moderate' | 'high';
  factors: {
    totalHazardsNearby: number;
    highSeverityCount: number;
    nearestHazardMeters?: number;
  };
}

export type AbuseFlagStatus = 'open' | 'actioned' | 'dismissed';

export interface AbuseFlag {
  id: string | number;
  flaggedUserId: string | number;
  flaggedUserName?: string;
  flaggedUserEmail?: string;
  flaggedUserRole?: UserRole;
  flaggedUserIsActive?: boolean;
  flaggedBy?: string | number | null;
  flaggedByName?: string;
  flaggedByEmail?: string;
  reason: string;
  evidenceReportIds: (string | number)[];
  status: AbuseFlagStatus;
  reviewedBy?: string | number | null;
  reviewedByName?: string;
  reviewedAt?: string | null;
  totalOpenFlagsForUser?: number;
  createdAt: string;
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  message?: string;
  data?: T;
  error?: string;
  details?: unknown;
}