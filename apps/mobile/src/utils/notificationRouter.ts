// Single source of truth for redirecting users from phone notification taps
// AND in-app Safety Alerts Center cards to the right screen/tab.

export type MainTabKey = 'Home' | 'Map' | 'SafeWalk' | 'Chat' | 'Profile';

export interface NotificationRouteInput {
  type?: string | null;
  journeyId?: string | number | null;
  threadId?: string | number | null;
  chatKind?: string | null;
  chatRefId?: string | number | null;
  chatPeerUserId?: string | number | null;
  chatSenderName?: string | null;
  walkerName?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  source?: 'tray' | 'alert_center';
}

export type NotificationDestination = {
  screen: 'GuardianLive' | 'MainTabs' | 'Notifications' | 'Settings';
  params?: Record<string, any>;
};

let pendingRoute: NotificationRouteInput | null = null;

export function resolveNotificationDestination(
  input: NotificationRouteInput,
): NotificationDestination {
  const type = String(input.type || '').trim().toLowerCase();
  const journeyId = input.journeyId != null && String(input.journeyId).trim() !== ''
    ? input.journeyId
    : undefined;
  const threadId = input.threadId != null && String(input.threadId).trim() !== ''
    ? input.threadId
    : undefined;

  if (
    (type === 'journey' ||
      type === 'safe_walk' ||
      type === 'safe_walk_started' ||
      type === 'safe_walk_deviation' ||
      type === 'walk_with_me' ||
      type === 'walk_soft_notice' ||
      type === 'walk_warning' ||
      type === 'low_battery' ||
      type === 'lost_contact_warning' ||
      type === 'overdue_warning') &&
    journeyId !== undefined
  ) {
    return {
      screen: 'GuardianLive',
      params: {
        journeyId,
        walkerName: input.walkerName ? String(input.walkerName) : undefined,
      },
    };
  }

  if (
    type === 'scheduled_walk_reminder' ||
    type === 'walk_warning' ||
    type === 'walk_soft_notice' ||
    type === 'low_battery' ||
    type === 'safe_walk' ||
    type === 'safe_walk_started' ||
    type === 'safe_walk_deviation' ||
    type === 'walk_with_me' ||
    type === 'lost_contact_warning' ||
    type === 'overdue_warning'
  ) {
    return {
      screen: 'MainTabs',
      params: { targetTab: 'SafeWalk', tabNavSeq: Date.now() },
    };
  }

  if (type === 'safe_walk_arrived' || type === 'safe_walk_cancelled') {
    return {
      screen: 'MainTabs',
      params: { targetTab: 'Home', tabNavSeq: Date.now() },
    };
  }

  if (type === 'support_update') {
    return {
      screen: 'Settings',
      params: { openSupportReports: true, supportNavSeq: Date.now() },
    };
  }

  if (type === 'hazard_alert' || type === 'hazard_update' || type === 'hazard') {
    const lat = Number(input.latitude);
    const lng = Number(input.longitude);
    const hasCoords =
      input.latitude != null &&
      input.longitude != null &&
      String(input.latitude).trim() !== '' &&
      String(input.longitude).trim() !== '' &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      (lat !== 0 || lng !== 0);
    return {
      screen: 'MainTabs',
      params: {
        targetTab: 'Map',
        tabNavSeq: Date.now(),
        ...(hasCoords ? { latitude: lat, longitude: lng } : {}),
      },
    };
  }

  if (
    type === 'advisory_alert' ||
    type === 'checkin_reminder' ||
    type === 'checkin_due' ||
    type === 'checkin_missed' ||
    type === 'checkin_ok'
  ) {
    return {
      screen: 'MainTabs',
      params: { targetTab: 'Home', tabNavSeq: Date.now() },
    };
  }

  if (type === 'chat' || type === 'chat_message') {
    const seq = Date.now();
    return {
      screen: 'MainTabs',
      params: {
        targetTab: 'Chat',
        tabNavSeq: seq,
        ...(threadId !== undefined ? { threadId } : {}),
        ...(input.chatKind ? { chatKind: input.chatKind } : {}),
        ...(input.chatRefId != null && String(input.chatRefId).trim() !== ''
          ? { chatRefId: Number(input.chatRefId) }
          : {}),
        ...(input.chatPeerUserId != null &&
        String(input.chatPeerUserId).trim() !== ''
          ? { chatPeerUserId: Number(input.chatPeerUserId) }
          : {}),
        ...(input.chatSenderName ? { chatSenderName: input.chatSenderName } : {}),
        chatNavSeq: seq,
      },
    };
  }

  if (
    type === 'guardian_request' ||
    type === 'guardian_accepted' ||
    type === 'guardian_declined' ||
    type === 'guardian_left' ||
    type === 'guardian_removed'
  ) {
    return {
      screen: 'MainTabs',
      params: {
        targetTab: 'Profile',
        tabNavSeq: Date.now(),
        ...(type === 'guardian_request' ? { profileSubTab: 'escorting' } : {}),
      },
    };
  }

  return { screen: 'Notifications' };
}

export function getNotificationActionLabel(
  input: NotificationRouteInput,
): string | null {
  const dest = resolveNotificationDestination(input);
  if (dest.screen === 'GuardianLive') return 'Track Live';
  if (dest.screen === 'Settings' && dest.params?.openSupportReports) {
    return 'View Reports';
  }
  if (dest.screen === 'MainTabs') {
    const tab = dest.params?.targetTab;
    if (tab === 'SafeWalk') return 'Open Safe Walk';
    if (tab === 'Map') return 'Open Map';
    if (tab === 'Home') return 'Open Home';
    if (tab === 'Chat') return 'Open Chat';
    if (tab === 'Profile') return 'Open Profile';
  }
  return null;
}

export function routeToNotificationDestination(
  input: NotificationRouteInput,
): boolean {
  try {
    const navRef = require('../navigation/RootNavigator')?.navigationRef;
    if (!navRef || !navRef.isReady()) {
      pendingRoute = input;
      return false;
    }
    const dest = resolveNotificationDestination(input);
    // Avoid pushing Notifications onto itself when already inside Alert Center
    if (input.source === 'alert_center' && dest.screen === 'Notifications') {
      return false;
    }
    navRef.navigate(dest.screen, dest.params);
    return true;
  } catch (err) {
    console.warn('[NotificationRouter] Navigation failed:', err);
    pendingRoute = input;
    return false;
  }
}

export function flushPendingNotificationRoute(): boolean {
  if (!pendingRoute) return false;
  const navRef = require('../navigation/RootNavigator')?.navigationRef;
  if (!navRef || !navRef.isReady()) {
    return false;
  }
  const next = pendingRoute;
  pendingRoute = null;
  return routeToNotificationDestination(next);
}
