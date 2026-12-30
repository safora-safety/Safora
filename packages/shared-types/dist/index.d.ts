export type UserRole = 'user' | 'admin' | 'moderator';
export interface UserConsents {
    location?: boolean;
    microphone?: boolean;
    notifications?: boolean;
    sms?: boolean;
}
export interface MedicalCardData {
    bloodGroup?: string | null;
    allergies?: string | null;
    conditions?: string | null;
    medications?: string | null;
    notes?: string | null;
    updatedAt?: string;
}
export interface StaffAuditLogEntry {
    id: number;
    actorId?: number | null;
    actorName?: string | null;
    action: string;
    targetType: string;
    targetId?: number | null;
    metadata?: Record<string, unknown>;
    createdAt: string;
}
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
    avatarUrl?: string | null;
    deletionRequestedAt?: string | null;
    deletionScheduledFor?: string | null;
    deletionStatus?: 'none' | 'pending_review' | 'cancelled' | null;
    age?: number | null;
    ageNoticeAck?: boolean;
    age_notice_ack?: boolean;
    ageConfirmed18Plus?: boolean;
    age_confirmed_18_plus?: boolean;
    ageConfirmedAt?: string | null;
    age_confirmed_at?: string | null;
    consents?: UserConsents;
    termsAcceptedAt?: string | null;
    terms_accepted_at?: string | null;
    emailVerified?: boolean;
    emailVerifiedAt?: string | null;
    language?: string;
    createdAt?: string;
}
export type HazardCategory = 'lighting' | 'road_hazard' | 'waterlogging' | 'isolated_area' | 'traffic' | 'harassment' | 'landslide' | 'wildlife' | 'poor_coverage' | 'damaged_bridge' | 'other';
export type HazardStatus = 'active' | 'resolved' | 'duplicate' | 'fake';
export type HazardSource = 'campus_security' | 'municipal_sync' | 'police_liaison' | 'admin_dispatch' | 'community_crowdsource';
export interface HazardReport {
    id: string | number;
    userId?: string | number | null;
    reporterName?: string;
    reporterEmail?: string;
    category: HazardCategory;
    title: string;
    description?: string;
    severity: number;
    latitude: number;
    longitude: number;
    photoUrl?: string | null;
    source?: HazardSource | string;
    resolutionNotes?: string;
    confirmationsCount?: number;
    status: HazardStatus;
    distanceMeters?: number;
    duplicateOf?: string | number | null;
    exifFlagged?: boolean;
    exifWarning?: string | null;
    showReporterName?: boolean;
    reporterDisplay?: string | null;
    createdAt?: string;
}
export type RouteMode = 'walk' | 'bicycle' | 'bike' | 'scooter' | 'car';
export interface RouteStep {
    instruction: string;
    maneuver: string;
    distanceM: number;
    streetName?: string;
    pointIndex: number;
}
export interface RouteSafetyInfo {
    score: number;
    hazardCount: number;
    risk: number;
    unlitShare?: number | null;
}
export interface RouteEtaFactors {
    baseDurationS: number;
    trafficMultiplier: number;
    weatherMultiplier: number;
    trafficLabel: 'Free-flow' | 'Normal' | 'Busy hour' | 'Heavy rush';
    weatherLabel?: string | null;
    isNight?: boolean;
}
export interface ComputedRoute {
    geometry: string;
    coordinates: Coordinates[];
    distanceM: number;
    durationS: number;
    steps: RouteStep[];
    safety: RouteSafetyInfo;
    provider: 'stadia' | 'ors' | 'osrm' | 'offline';
    approximate?: boolean;
    label?: 'fastest' | 'safest' | 'alternative';
    extraSeconds?: number;
    hazardsAvoided?: number;
    etaFactors?: RouteEtaFactors;
}
export interface RouteResponse {
    success: boolean;
    mode: RouteMode;
    prefer: 'fastest' | 'safest';
    provider: string;
    warning?: string | null;
    routes: ComputedRoute[];
}
export interface MapConfigResponse {
    success: boolean;
    styleUrl: string;
    darkStyleUrl: string;
    satelliteUrl: string;
    attribution: string;
}
export type TrustedContactStatus = 'pending' | 'accepted' | 'declined' | 'revoked';
export interface TrustedContact {
    id: string | number;
    userId: string | number;
    name: string;
    phone: string;
    email?: string;
    hasSaforaAccount?: boolean;
    status?: TrustedContactStatus;
    guardianUserId?: string | number | null;
    relationship?: string;
    priorityTier?: 1 | 2 | 3;
    acceptedAt?: string | null;
    revokedAt?: string | null;
    language?: string;
    createdAt?: string;
}
export interface GuardianLink {
    id: string | number;
    wardUserId: string | number;
    wardName: string;
    wardEmail?: string;
    wardPhone?: string;
    relationship?: string;
    status: TrustedContactStatus;
    priorityTier?: 1 | 2 | 3;
    acceptedAt?: string | null;
    createdAt?: string;
}
export type JourneyStatus = 'active' | 'completed' | 'cancelled' | 'deviated';
export type JourneyType = 'safe_walk' | 'walk_with_me';
export type JourneyMode = 'walk' | 'bicycle' | 'bike' | 'scooter' | 'car';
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
    type?: JourneyType;
    mode?: JourneyMode;
    escalationReason?: string | null;
    startedAt?: string;
    expectedArrivalAt?: string;
    endedAt?: string;
}
export interface AlertDelivery {
    id: string | number;
    eventId: string;
    sosId: string | number;
    contactId?: string | number | null;
    tier: 1 | 2 | 3;
    channel: 'fcm' | 'sms' | 'link';
    status: 'queued' | 'sent' | 'failed' | 'delivered' | 'acked';
    error?: string | null;
    attempts: number;
    sentAt?: string | null;
    ackedAt?: string | null;
    createdAt: string;
}
export interface SosEscalationState {
    sosId: string | number;
    currentTier: 1 | 2 | 3;
    tierNotifiedAt: string;
    ackedAt?: string | null;
    ackedByUserId?: string | number | null;
    allClearSentAt?: string | null;
}
export interface SafetyCheckin {
    id: string | number;
    userId: string | number;
    reason?: string | null;
    dueAt: string;
    extensions: number;
    contactIds: (string | number)[];
    status: 'active' | 'resolved' | 'escalated' | 'cancelled';
    createdAt: string;
    resolvedAt?: string | null;
}
export interface ScheduledWalk {
    id: string | number;
    userId: string | number;
    destinationLat?: number | null;
    destinationLng?: number | null;
    destinationLabel?: string | null;
    dayOfWeek: number[];
    timeOfDay: string;
    active: boolean;
    createdAt: string;
}
export type SosAlertStatus = 'dispatched' | 'acknowledged' | 'resolved';
export interface SosAlert {
    id: string | number;
    userId: string | number | null;
    journeyId?: string | number | null;
    latitude: number;
    longitude: number;
    accuracy?: number;
    batteryPercentage?: number;
    status: SosAlertStatus;
    audioUrl?: string;
    isTest?: boolean;
    source?: string;
    escalationReason?: string | null;
    resolvedAt?: string | null;
    assignedResponderName?: string | null;
    assignedResponderPhone?: string | null;
    isFalseAlarm?: boolean;
    createdAt?: string;
}
export type NotificationType = 'sos_alert' | 'test_drill' | 'guardian_request' | 'guardian_accepted' | 'guardian_declined' | 'guardian_left' | 'guardian_removed' | 'sos_acked' | 'sos_all_clear' | 'low_battery' | 'lost_contact_warning' | 'overdue_warning' | 'walk_soft_notice' | 'walk_warning' | 'checkin_reminder' | 'checkin_due' | 'checkin_ok' | 'checkin_missed' | 'scheduled_walk_reminder' | 'support_update' | 'safe_walk_started' | 'safe_walk_deviation' | 'safe_walk_arrived' | 'safe_walk_cancelled' | 'hazard_alert' | 'hazard_update' | 'advisory_alert' | 'chat_message';
export interface SosNotification {
    id: string | number;
    userId: string | number;
    senderId?: string | number;
    senderName: string;
    senderPhone?: string;
    type: NotificationType;
    title: string;
    body: string;
    latitude: number | null;
    longitude: number | null;
    batteryPercentage?: number;
    audioUrl?: string;
    sosAlertId?: string | number | null;
    journeyId?: number | null;
    sosStatus?: SosAlertStatus | null;
    ackedByMe?: boolean;
    isTest: boolean;
    isRead: boolean;
    createdAt: string;
}
export interface SafetyScoreResponse {
    latitude: number;
    longitude: number;
    safetyScore: number;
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
export type ChatContactStatus = 'pending' | 'accepted' | 'blocked';
export type ChatThreadKind = 'journey' | 'sos' | 'direct';
export type ChatMessageKind = 'text' | 'quick' | 'system' | 'voice' | 'image';
export interface ChatContact {
    userId: number;
    name: string;
    email?: string;
    outgoingStatus?: ChatContactStatus | null;
    incomingStatus?: ChatContactStatus | null;
    isMutual: boolean;
    createdAt?: string;
}
export interface ChatThread {
    id: string;
    kind: ChatThreadKind;
    refId?: number | null;
    userA?: number | null;
    userB?: number | null;
    peerName?: string | null;
    isMuted?: boolean;
    createdAt: string;
    lastMessageAt?: string | null;
    closedAt?: string | null;
}
export interface ChatMessage {
    id: number;
    threadId: string;
    senderId?: number | null;
    senderName?: string | null;
    clientId: string;
    kind: ChatMessageKind;
    body?: string | null;
    mediaUrl?: string | null;
    mediaSeconds?: number | null;
    mediaBytes?: number | null;
    createdAt: string;
    deliveredAt?: string | null;
    readAt?: string | null;
    deletedAt?: string | null;
}
export interface WeatherConditions {
    gridCell: string;
    temperatureC: number | null;
    precipitationMm: number;
    windSpeedKmh: number | null;
    weatherCode: number | null;
    conditionLabel: string;
    cautionBanner: string | null;
    waterloggingMultiplier: number;
    sunriseIso?: string | null;
    sunsetIso?: string | null;
    isDay?: boolean | null;
    attribution: string;
    fetchedAt: string;
}
export interface AdvisoryItem {
    id: number;
    source: 'usgs' | 'sachet' | 'manual';
    externalId?: string | null;
    event?: string | null;
    severity: 'minor' | 'moderate' | 'severe' | 'extreme';
    urgency: 'past' | 'future' | 'expected' | 'immediate';
    headline: string;
    description?: string | null;
    centerLat?: number | null;
    centerLng?: number | null;
    radiusKm?: number | null;
    effectiveAt: string;
    expiresAt: string;
}
export interface SafePlace {
    id: number;
    type: 'police' | 'hospital' | 'clinic' | 'pharmacy' | 'shop_24h' | 'fire_station' | 'fuel' | 'transit';
    name: string;
    phone?: string | null;
    openingHours?: string | null;
    latitude: number;
    longitude: number;
    distanceMeters?: number;
    isVerifiedStop?: false;
}
export interface SafeStop {
    id: number;
    name: string;
    category?: string | null;
    address?: string | null;
    phone?: string | null;
    openingHours?: string | null;
    helpNote?: string | null;
    latitude: number;
    longitude: number;
    distanceMeters?: number;
    verifiedAt?: string | null;
    isActive?: boolean;
    isVerifiedStop: true;
}
export interface SosDispatchEvent {
    id: number;
    sosId: number;
    actorId?: number | null;
    actorName?: string | null;
    eventType: 'assigned' | 'note' | 'callback_attempt' | 'false_alarm' | 'status_change';
    note?: string | null;
    metadata?: Record<string, unknown>;
    createdAt: string;
}
export interface ResponseTimeAnalytics {
    totalAlerts: number;
    resolvedAlerts: number;
    falseAlarmCount: number;
    falseAlarmRate: number;
    avgTimeToAckSec: number | null;
    avgTimeToResolveSec: number | null;
    guardianAckRate: number;
    byHour: Array<{
        hour: number;
        count: number;
    }>;
    byDayOfWeek: Array<{
        day: number;
        count: number;
    }>;
}
export interface PlaceAuditFactorScores {
    lighting: number;
    openness: number;
    visibility: number;
    crowd: number;
    security: number;
    walkpath: number;
    publicTransport: number;
    genderUsage: number;
    feeling: number;
}
export interface PlaceAudit extends PlaceAuditFactorScores {
    id: number;
    userId?: number | null;
    latitude: number;
    longitude: number;
    overallScore: number;
    note?: string | null;
    distanceMeters?: number;
    createdAt: string;
}
export interface AntiCoercionVisibility {
    activeJourneys: Array<{
        id: number;
        type: JourneyType;
        status: JourneyStatus;
        startedAt: string;
        expectedArrivalAt?: string | null;
        trustedContactIds: number[];
    }>;
    guardiansWhoCanSeeYou: Array<{
        id: number;
        name: string;
        phone: string;
        email?: string | null;
        relationship?: string | null;
        priorityTier: 1 | 2 | 3;
        acceptedAt?: string | null;
    }>;
    pendingInvites: Array<{
        id: number;
        name: string;
        phone: string;
        email?: string | null;
        relationship?: string | null;
        priorityTier: 1 | 2 | 3;
        inviteExpiresAt?: string | null;
        createdAt: string;
    }>;
    activeCheckins?: Array<{
        id: number;
        dueAt: string;
        status: string;
    }>;
    activeSosAlerts?: Array<{
        id: number;
        status: string;
        createdAt: string;
    }>;
}
export interface EmailQuotaStatus {
    sentTodayUtc: number;
    dailyCap: number;
    warnThreshold: number;
    warningActive: boolean;
    capReached: boolean;
    queuedCount: number;
}
export interface ApiResponse<T = unknown> {
    success: boolean;
    message?: string;
    data?: T;
    error?: string;
    details?: unknown;
}
