import * as MessagingModule from '@react-native-firebase/messaging';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Platform,
  PermissionsAndroid,
  Alert,
  NativeModules,
  DeviceEventEmitter,
} from 'react-native';
import { apiClient } from './apiClient';
import { encodeGeohash } from '../utils/geohash';
import { routeToNotificationDestination } from '../utils/notificationRouter';

const { getMessaging, AuthorizationStatus } = MessagingModule;
const ADVISORY_FCM_TOPIC = 'advisory-uttarakhand';
const HAZARD_TOPIC_STORAGE_KEY = '@safora_hazard_geohash_topic';

class NotificationService {
  private isInitialized = false;
  private listenerCleanups: Array<() => void> = [];
  private lastRegisteredToken: string | null = null;
  private registrationInFlight: Promise<string | null> | null = null;
  private initGeneration = 0;
  private advisoryTopicSubscribed = false;
  private activeHazardTopic: string | null = null;
  private hazardTopicSeq = 0;

  private get messaging(): any {
    return getMessaging();
  }

  public cleanup(): void {
    this.initGeneration++;
    this.listenerCleanups.forEach(fn => {
      try {
        fn();
      } catch {}
    });
    this.listenerCleanups = [];
    this.isInitialized = false;
    this.lastRegisteredToken = null;
    this.registrationInFlight = null;
    this.hazardTopicSeq++;
    const prevHazardTopic = this.activeHazardTopic;
    const wasAdvisorySubscribed = this.advisoryTopicSubscribed;
    this.activeHazardTopic = null;
    this.advisoryTopicSubscribed = false;
    this.unsubscribeOnCleanup(prevHazardTopic, wasAdvisorySubscribed).catch(
      () => {},
    );
  }

  public async initialize(): Promise<void> {
    if (this.isInitialized) return;
    const myGen = ++this.initGeneration;

    try {
      const hasPermission = await this.requestUserPermission();
      if (myGen !== this.initGeneration) return;
      if (hasPermission) {
        await this.completeInitializationAfterPermission(myGen);
      }
    } catch (err) {
      console.warn('[NotificationService] Initialization error:', err);
    }
  }

  /**
   * Registers the FCM token with the backend and attaches listeners without
   * re-prompting the OS permission dialog (so startup can chain OS dialogs
   * immediately before waiting on cold-start network requests).
   */
  public async completeInitializationAfterPermission(
    existingGen?: number,
  ): Promise<void> {
    if (this.isInitialized) return;
    const myGen = existingGen ?? ++this.initGeneration;
    try {
      await this.registerTokenWithBackend(true);
      if (myGen !== this.initGeneration) return;
      this.subscribeToAdvisoryTopic().catch(() => {});
      this.setupListeners();
      this.isInitialized = true;
    } catch (err) {
      console.warn('[NotificationService] Background init error:', err);
    }
  }

  public async requestUserPermission(): Promise<boolean> {
    try {
      if (Platform.OS === 'android' && Platform.Version >= 33) {
        const alreadyGranted = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
        );
        if (alreadyGranted) {
          return true;
        }
        const granted = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
        );
        if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
          console.log(
            '[NotificationService] Android 13+ notification permission denied',
          );
          return false;
        }
        // On Android 13+, POST_NOTIFICATIONS is the authoritative runtime grant;
        // skipping a redundant Firebase requestPermission() avoids dialog focus races.
        return true;
      }

      if (Platform.OS === 'android') {
        return true;
      }

      const instance = this.messaging;
      const modularRequest = (MessagingModule as any).requestPermission;
      const authStatus =
        typeof modularRequest === 'function'
          ? await modularRequest(instance)
          : await instance.requestPermission();
      const enabled =
        authStatus === AuthorizationStatus.AUTHORIZED ||
        authStatus === AuthorizationStatus.PROVISIONAL;

      return enabled;
    } catch (err) {
      console.warn('[NotificationService] Failed to request permissions:', err);
      return false;
    }
  }

  public async registerTokenWithBackend(
    skipPermissionPrompt = false,
  ): Promise<string | null> {
    if (this.registrationInFlight) {
      return this.registrationInFlight;
    }

    const myGen = this.initGeneration;
    this.registrationInFlight = (async () => {
      try {
        if (!skipPermissionPrompt) {
          const hasPermission = await this.requestUserPermission();
          if (!hasPermission || myGen !== this.initGeneration) return null;
        }
        const instance = this.messaging;
        const modularGetToken = (MessagingModule as any).getToken;
        const token =
          typeof modularGetToken === 'function'
            ? await modularGetToken(instance)
            : await instance.getToken();
        if (myGen !== this.initGeneration) return null;
        if (token) {
          if (this.lastRegisteredToken === token) {
            return token;
          }
          console.log(
            '[NotificationService] FCM Token obtained:',
            token.substring(0, 15) + '...',
          );
          await apiClient.post('/users/fcm-token', { token });
          if (myGen !== this.initGeneration) return null;
          this.lastRegisteredToken = token;
          console.log(
            '[NotificationService] Push notification token registered with backend',
          );
          return token;
        }
        return null;
      } catch (err: any) {
        console.warn(
          '[NotificationService] Failed to register token with backend:',
          err?.response?.data?.message || err?.message || 'Network error',
        );
        return null;
      } finally {
        if (myGen === this.initGeneration) {
          this.registrationInFlight = null;
        }
      }
    })();

    return this.registrationInFlight;
  }

  private async unsubscribeOnCleanup(
    prevHazardTopic: string | null,
    wasAdvisorySubscribed: boolean,
  ): Promise<void> {
    try {
      const instance = this.messaging;
      const mod = MessagingModule as any;
      const unsubscribe = async (topic: string) => {
        if (typeof mod.unsubscribeFromTopic === 'function') {
          await mod.unsubscribeFromTopic(instance, topic);
        } else if (typeof instance?.unsubscribeFromTopic === 'function') {
          await instance.unsubscribeFromTopic(topic);
        }
      };
      const storedHazard =
        prevHazardTopic ||
        (await AsyncStorage.getItem(HAZARD_TOPIC_STORAGE_KEY).catch(() => null));
      if (storedHazard) {
        await unsubscribe(storedHazard).catch(() => {});
      }
      if (wasAdvisorySubscribed) {
        await unsubscribe(ADVISORY_FCM_TOPIC).catch(() => {});
      }
      await AsyncStorage.removeItem(HAZARD_TOPIC_STORAGE_KEY).catch(() => {});
    } catch {}
  }

  /**
   * MAP-8: Subscribe to the user's ~4.9 km x 4.9 km hazard geohash FCM topic
   * so high-severity (4-5) nearby reports appear in the phone notification bar.
   * Unsubscribes from the previous cell topic when moving across cell boundaries.
   */
  public async updateHazardGeohash(lat: number, lng: number): Promise<void> {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    if (lat === 0 && lng === 0) return;
    const isGuest =
      (await AsyncStorage.getItem('@safora_is_guest').catch(() => null)) ===
      'true';
    if (isGuest || !this.isInitialized) return;
    const hash = encodeGeohash(lat, lng, 5);
    if (!hash) return;
    const nextTopic = `hazard_${hash}`;
    if (this.activeHazardTopic === nextTopic) return;

    const mySeq = ++this.hazardTopicSeq;
    const myGen = this.initGeneration;
    try {
      const instance = this.messaging;
      const mod = MessagingModule as any;
      const subscribe = async (topic: string) => {
        if (typeof mod.subscribeToTopic === 'function') {
          await mod.subscribeToTopic(instance, topic);
        } else if (typeof instance?.subscribeToTopic === 'function') {
          await instance.subscribeToTopic(topic);
        }
      };
      const unsubscribe = async (topic: string) => {
        if (typeof mod.unsubscribeFromTopic === 'function') {
          await mod.unsubscribeFromTopic(instance, topic);
        } else if (typeof instance?.unsubscribeFromTopic === 'function') {
          await instance.unsubscribeFromTopic(topic);
        }
      };

      const prevTopic =
        this.activeHazardTopic ||
        (await AsyncStorage.getItem(HAZARD_TOPIC_STORAGE_KEY).catch(() => null));
      if (mySeq !== this.hazardTopicSeq || myGen !== this.initGeneration) {
        return;
      }
      if (prevTopic && prevTopic !== nextTopic) {
        await unsubscribe(prevTopic).catch(() => {});
      }
      if (mySeq !== this.hazardTopicSeq || myGen !== this.initGeneration) {
        return;
      }
      await subscribe(nextTopic);
      if (mySeq !== this.hazardTopicSeq || myGen !== this.initGeneration) {
        await unsubscribe(nextTopic).catch(() => {});
        return;
      }
      this.activeHazardTopic = nextTopic;
      await AsyncStorage.setItem(HAZARD_TOPIC_STORAGE_KEY, nextTopic).catch(
        () => {},
      );
    } catch (err) {
      console.warn('[NotificationService] updateHazardGeohash failed:', err);
    }
  }

  private async subscribeToAdvisoryTopic(): Promise<void> {
    if (this.advisoryTopicSubscribed) return;
    try {
      const instance = this.messaging;
      const mod = MessagingModule as any;
      if (typeof mod.subscribeToTopic === 'function') {
        await mod.subscribeToTopic(instance, ADVISORY_FCM_TOPIC);
      } else if (typeof instance?.subscribeToTopic === 'function') {
        await instance.subscribeToTopic(ADVISORY_FCM_TOPIC);
      } else {
        return;
      }
      this.advisoryTopicSubscribed = true;
      console.log(
        `[NotificationService] Subscribed to FCM topic: ${ADVISORY_FCM_TOPIC}`,
      );
    } catch (err) {
      console.warn(
        `[NotificationService] Failed to subscribe to ${ADVISORY_FCM_TOPIC}:`,
        err,
      );
    }
  }

  private setupListeners(): void {
    const instance = this.messaging;
    const mod = MessagingModule as any;

    this.listenerCleanups.forEach(fn => {
      try {
        fn();
      } catch {}
    });
    this.listenerCleanups = [];

    const handleForeground = async (remoteMessage: any) => {
      console.log(
        '[NotificationService] Foreground notification received:',
        remoteMessage,
      );
      const dataType = String(remoteMessage?.data?.type || '').toLowerCase();
      // Live SOS alerts are already presented by GuardianSosLiveModal when socket is active;
      // fall back to a high-priority local notification if no activeEmergency is currently shown.
      if (dataType === 'sos' || dataType === 'sos_alert') {
        const hasActiveOverlay = (() => {
          try {
            return Boolean(
              require('./guardianSosService')?.guardianSosService?.getState?.()
                ?.activeEmergency,
            );
          } catch {
            return false;
          }
        })();
        if (hasActiveOverlay) {
          return;
        }
      }
      const title = String(
        remoteMessage.notification?.title ||
          remoteMessage.data?.title ||
          'Safora Alert',
      );
      const body = String(
        remoteMessage.notification?.body ||
          remoteMessage.data?.body ||
          'Safety alert received.',
      );

      // Post to Android's actual notification bar (heads-up banner + tray entry + sound)
      // even when the app is open, so Check-in, Scheduled, Advisory, and Safe Walk alerts
      // always appear in the phone notification shade instead of only an in-app Alert.
      if (
        Platform.OS === 'android' &&
        typeof NativeModules.SafeWalkService?.showLocalNotification === 'function'
      ) {
        const channelId =
          dataType === 'sos' || dataType === 'sos_alert'
            ? 'emergency_sos'
            : remoteMessage.notification?.android?.channelId || 'safety_alerts_v2';
        try {
          const dataJson = JSON.stringify(remoteMessage?.data || {});
          const shown = await NativeModules.SafeWalkService.showLocalNotification(
            title,
            body,
            channelId,
            dataJson,
          );
          if (shown) return;
        } catch {}
      }

      Alert.alert(title, body, [{ text: 'OK' }]);
    };

    const handleTokenRefresh = async (newToken: string) => {
      const myGen = this.initGeneration;
      try {
        const isGuest =
          (await AsyncStorage.getItem('@safora_is_guest')) === 'true';
        if (isGuest || myGen !== this.initGeneration) {
          return;
        }
        console.log('[NotificationService] FCM token refreshed');
        await apiClient.post('/users/fcm-token', { token: newToken });
        if (myGen === this.initGeneration) {
          this.lastRegisteredToken = newToken;
        }
      } catch (err) {
        if (myGen === this.initGeneration) {
          console.warn(
            '[NotificationService] Failed to update refreshed token:',
            err,
          );
        }
      }
    };

    const routeNotificationTap = (remoteMessage: any) => {
      const data = remoteMessage?.data || {};
      routeToNotificationDestination({
        type: data.type ? String(data.type) : undefined,
        journeyId: data.journeyId,
        threadId: data.threadId,
        chatKind: data.kind ? String(data.kind) : undefined,
        chatRefId: data.refId,
        chatPeerUserId: data.peerUserId,
        chatSenderName: data.senderName ? String(data.senderName) : undefined,
        walkerName: data.walkerName ? String(data.walkerName) : undefined,
        latitude: data.latitude,
        longitude: data.longitude,
        source: 'tray',
      });
    };

    const routeFromJson = (rawJson: string | null | undefined) => {
      if (!rawJson) return;
      try {
        const parsed = JSON.parse(rawJson);
        routeNotificationTap({ data: parsed });
      } catch {}
    };

    // Handle taps on foreground-posted Android local notifications
    if (Platform.OS === 'android') {
      const nativeSub = DeviceEventEmitter.addListener(
        'onSaforaNotificationTap',
        (event: any) => {
          if (
            typeof NativeModules.SafeWalkService
              ?.clearPendingNotificationData === 'function'
          ) {
            NativeModules.SafeWalkService.clearPendingNotificationData().catch(
              () => {},
            );
          }
          setTimeout(() => routeFromJson(event?.dataJson), 120);
        },
      );
      this.listenerCleanups.push(() => nativeSub.remove());

      if (
        typeof NativeModules.SafeWalkService?.consumePendingNotificationData ===
        'function'
      ) {
        NativeModules.SafeWalkService.consumePendingNotificationData()
          .then((raw: string | null) => {
            if (raw) {
              setTimeout(() => routeFromJson(raw), 350);
            }
          })
          .catch(() => {});
      }
    }

    const handleOpenedApp = (remoteMessage: any) => {
      console.log(
        '[NotificationService] Notification opened app from background:',
        remoteMessage,
      );
      routeNotificationTap(remoteMessage);
    };

    // Handle foreground notifications
    if (typeof mod.onMessage === 'function') {
      const unsub = mod.onMessage(instance, handleForeground);
      if (typeof unsub === 'function') this.listenerCleanups.push(unsub);
    } else if (typeof instance?.onMessage === 'function') {
      const unsub = instance.onMessage(handleForeground);
      if (typeof unsub === 'function') this.listenerCleanups.push(unsub);
    }

    // Handle token refresh (modular in RN Firebase v26, with legacy fallback)
    if (typeof mod.onTokenRefresh === 'function') {
      const unsub = mod.onTokenRefresh(instance, handleTokenRefresh);
      if (typeof unsub === 'function') this.listenerCleanups.push(unsub);
    } else if (typeof instance?.onTokenRefresh === 'function') {
      const unsub = instance.onTokenRefresh(handleTokenRefresh);
      if (typeof unsub === 'function') this.listenerCleanups.push(unsub);
    }

    // Handle background notification clicks when app is opened
    if (typeof mod.onNotificationOpenedApp === 'function') {
      const unsub = mod.onNotificationOpenedApp(instance, handleOpenedApp);
      if (typeof unsub === 'function') this.listenerCleanups.push(unsub);
    } else if (typeof instance?.onNotificationOpenedApp === 'function') {
      const unsub = instance.onNotificationOpenedApp(handleOpenedApp);
      if (typeof unsub === 'function') this.listenerCleanups.push(unsub);
    }

    // Check if app was opened from a quit state via a notification
    const initialPromise =
      typeof mod.getInitialNotification === 'function'
        ? mod.getInitialNotification(instance)
        : typeof instance?.getInitialNotification === 'function'
          ? instance.getInitialNotification()
          : null;

    if (initialPromise && typeof initialPromise.then === 'function') {
      initialPromise
        .then((remoteMessage: any) => {
          if (remoteMessage) {
            console.log(
              '[NotificationService] App opened from quit state by notification:',
              remoteMessage,
            );
            setTimeout(() => routeNotificationTap(remoteMessage), 350);
          }
        })
        .catch(() => {});
    }
  }
}

export const notificationService = new NotificationService();
