import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  StatusBar,
  Alert,
  Vibration,
  Linking,
  ActivityIndicator,
  RefreshControl,
  Platform,
} from 'react-native';
import { useAuthStore } from '../store/authStore';
import { useTheme } from '../theme/ThemeContext';
import { useLanguage } from '../i18n/LanguageContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SirenService } from '../services/sirenService';
import {
  getCurrentCoordinates,
  LocationCoordinates,
  CAMPUS_COORDINATES,
} from '../services/locationService';
import { ReportService } from '../services/reportService';
import { SosService } from '../services/sosService';
import {
  AdvisoryItem,
  SafetyScoreResponse,
  WeatherConditions,
} from '@safora/shared-types';
import { WeatherGreetingCard } from '../components/home/WeatherGreetingCard';
import { FakeCallModal } from '../components/decoy/FakeCallModal';
import { CalculatorDecoyModal } from '../components/decoy/CalculatorDecoyModal';
import { SosGracePeriodOverlay, AudioWaveformBars } from '../components';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AudioRecorderService } from '../services/audioRecorderService';
import { JourneyService } from '../services/journeyService';
import {
  onJourneyLocation,
  onJourneyStart,
  onJourneyEnded,
  ensureSocketConnected,
} from '../services/socketService';
import { navigationRef } from '../navigation/RootNavigator';
import { Icon, Feather, FontAwesome5 } from '../components/common/Icon';
import { getSafetyScoreColor } from '../utils';
import { triggerHapticPattern } from '../utils/haptics';
import {
  EnvironmentService,
  AppVersionInfo,
} from '../services/environmentService';
import { CheckinModal } from '../components/safety/CheckinModal';
import { notificationService } from '../services/notificationService';
import { getJourneyLabel, getJourneyModeIcon } from '../utils/journeyMode';

const CURRENT_APP_VERSION = '2.0.0';

function isNewerVersion(remote: string, current: string): boolean {
  const r = remote.split('.').map(n => parseInt(n, 10) || 0);
  const c = current.split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(r.length, c.length); i++) {
    const rv = r[i] ?? 0;
    const cv = c[i] ?? 0;
    if (rv > cv) return true;
    if (rv < cv) return false;
  }
  return false;
}

interface HomeScreenProps {
  isFocused?: boolean;
  onNavigateTab?: (
    tab: 'Home' | 'Map' | 'SafeWalk' | 'Profile',
    params?: any,
  ) => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  isFocused = true,
  onNavigateTab,
}) => {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 0,
  );
  const { user, isGuest } = useAuthStore();
  const { colors, isDark } = useTheme();
  const { t } = useLanguage();
  const [coords, setCoords] = useState<LocationCoordinates>(CAMPUS_COORDINATES);
  const [safetyScore, setSafetyScore] = useState<SafetyScoreResponse | null>(
    null,
  );
  const [scoreStatus, setScoreStatus] = useState<
    'loading' | 'success' | 'error'
  >('loading');
  const [sosCountdown, setSosCountdown] = useState<number | null>(null);
  const [showFakeCall, setShowFakeCall] = useState(false);
  const [fakeCallDelay, setFakeCallDelay] = useState<number | null>(null);
  const [showDecoyCalculator, setShowDecoyCalculator] = useState(false);
  const [activeTrackedWalker, setActiveTrackedWalker] = useState<{
    journeyId: string | number;
    walkerName: string;
    latitude: number;
    longitude: number;
    mode?: string;
    deviated?: boolean;
    lastSeen: Date;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [isSirenActive, setIsSirenActive] = useState(false);
  const [isAudioRecording, setIsAudioRecording] = useState(false);

  const lastAlertedJourneyIdRef = useRef<string | number | null>(null);
  const activeTrackedWalkerRef = useRef(activeTrackedWalker);
  activeTrackedWalkerRef.current = activeTrackedWalker;
  const weatherSeqRef = useRef(0);
  const scoreSeqRef = useRef(0);
  const isFocusedRef = useRef(isFocused);
  isFocusedRef.current = isFocused;
  const isDispatchingSosRef = useRef(false);
  const sosCancelledRef = useRef(false);
  const [sosHapticsEnabled, setSosHapticsEnabled] = useState(true);
  const [updateBanner, setUpdateBanner] = useState<AppVersionInfo | null>(null);
  const [showCheckinModal, setShowCheckinModal] = useState(false);
  const [checkinInitialTab, setCheckinInitialTab] = useState<
    'timer' | 'scheduled'
  >('timer');
  const [weather, setWeather] = useState<WeatherConditions | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(true);
  const [advisories, setAdvisories] = useState<AdvisoryItem[]>([]);
  const [dismissedAdvisoryIds, setDismissedAdvisoryIds] = useState<Set<number>>(
    new Set(),
  );

  // Clear tracked walker immediately if guest mode turns on
  useEffect(() => {
    if (isGuest) {
      lastAlertedJourneyIdRef.current = null;
      setActiveTrackedWalker(null);
    }
  }, [isGuest]);

  const checkActiveEscort = async () => {
    if (isGuest || !user) return;
    try {
      const escort = await JourneyService.getActiveEscort();
      if (escort && escort.id) {
        const isNewWalk =
          String(escort.id) !== String(lastAlertedJourneyIdRef.current);
        if (isNewWalk && isFocusedRef.current) {
          lastAlertedJourneyIdRef.current = escort.id;
          Vibration.vibrate([0, 400, 200, 400]);
          const walker = escort.walkerName || `Walker #${escort.userId}`;
          Alert.alert(
            'Live Safe Walk Detected',
            `${walker} is currently on an active Safe Walk escort session. Live GPS tracking is active!`,
            [
              { text: 'Later', style: 'cancel' },
              {
                text: 'Watch Live Escort',
                onPress: () => {
                  if (navigationRef.isReady()) {
                    (navigationRef as any).navigate('GuardianLive', {
                      journeyId: escort.id,
                      walkerName: walker,
                      initialLocation: escort.currentLocation,
                    });
                  }
                },
              },
            ],
          );
        }

        const escortLoc = escort.currentLocation || escort.lastLocation;
        const lat =
          escortLoc?.latitude != null ? Number(escortLoc.latitude) : NaN;
        const lng =
          escortLoc?.longitude != null ? Number(escortLoc.longitude) : NaN;
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          setActiveTrackedWalker({
            journeyId: escort.id,
            walkerName: escort.walkerName || `Walker #${escort.userId}`,
            latitude: lat,
            longitude: lng,
            mode: (escort as any).mode ? String((escort as any).mode) : 'walk',
            deviated: escort.status === 'deviated',
            lastSeen: new Date(escort.lastSeenAt || escort.startedAt),
          });
        }
      } else {
        lastAlertedJourneyIdRef.current = null;
        setActiveTrackedWalker(null);
      }
    } catch {
      // Offline fallback
    }
  };

  // Realtime guardian tracking listener
  useEffect(() => {
    if (isFocused) {
      checkActiveEscort();
    }

    // Auto-fetch active escort every 8 seconds only while Home tab is focused
    const pollTimer = isFocused
      ? setInterval(() => {
          checkActiveEscort();
        }, 8000)
      : null;

    const unsubLoc = onJourneyLocation((payload: any) => {
      if (isGuest || !user) return;
      if (!payload || payload.latitude == null || payload.longitude == null) {
        return;
      }
      const lat = Number(payload.latitude);
      const lng = Number(payload.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      if (payload.walkerName) {
        setActiveTrackedWalker({
          journeyId: payload.journeyId,
          walkerName: payload.walkerName,
          latitude: lat,
          longitude: lng,
          mode: payload.mode ? String(payload.mode) : undefined,
          deviated: payload.deviated,
          lastSeen: new Date(),
        });
      }
    });

    const unsubStart = onJourneyStart((payload: any) => {
      if (isGuest || !user) return;
      if (
        payload?.journeyId &&
        String(payload.journeyId) === String(lastAlertedJourneyIdRef.current)
      ) {
        return;
      }
      if (payload?.journeyId) {
        lastAlertedJourneyIdRef.current = payload.journeyId;
      }
      checkActiveEscort();
      Vibration.vibrate([0, 300, 100, 300]);
      const walker = payload?.walkerName || 'Your contact';
      Alert.alert(
        'Live Safe Walk Started',
        `${walker} has started a Safe Walk escort session. Live GPS tracking is active!`,
        [
          { text: 'Later', style: 'cancel' },
          {
            text: 'Watch Live Escort',
            onPress: () => {
              if (navigationRef.isReady()) {
                (navigationRef as any).navigate('GuardianLive', {
                  journeyId: payload?.journeyId,
                  walkerName: walker,
                  initialLocation: payload?.origin,
                });
              }
            },
          },
        ],
      );
    });

    const unsubEnd = onJourneyEnded((payload: any) => {
      const status = payload?.status || 'completed';
      const prev = activeTrackedWalkerRef.current;
      if (!prev) return;
      if (
        !payload?.journeyId ||
        String(prev.journeyId) === String(payload.journeyId)
      ) {
        const wName = prev.walkerName || 'Walker';
        setActiveTrackedWalker(null);
        if (status === 'completed') {
          Vibration.vibrate(500);
          Alert.alert(
            'Safe Arrival Confirmed',
            `${wName} has reached their destination safely! Safe Walk escort session completed.`,
          );
        } else if (status === 'cancelled') {
          Vibration.vibrate([0, 200, 100, 200]);
          Alert.alert(
            'Safe Walk Cancelled',
            `${wName} has cancelled their Safe Walk session.`,
          );
        }
      }
    });

    return () => {
      if (pollTimer) clearInterval(pollTimer);
      unsubLoc();
      unsubStart();
      unsubEnd();
    };
  }, [user, isGuest, isFocused]);

  const loadSafetyScore = (lat: number, lng: number) => {
    const seq = ++scoreSeqRef.current;
    setScoreStatus('loading');
    ReportService.getSafetyScore(lat, lng)
      .then(res => {
        if (seq !== scoreSeqRef.current) return;
        if (res && typeof res.safetyScore === 'number') {
          setSafetyScore(res);
          setScoreStatus('success');
        } else {
          setScoreStatus('error');
        }
      })
      .catch(() => {
        if (seq !== scoreSeqRef.current) return;
        setScoreStatus('error');
      });
  };

  const loadWeatherAndAdvisories = (lat: number, lng: number) => {
    const seq = ++weatherSeqRef.current;
    setWeatherLoading(true);
    EnvironmentService.getWeather(lat, lng)
      .then(w => {
        if (seq === weatherSeqRef.current) setWeather(w);
      })
      .catch(() => {
        if (seq === weatherSeqRef.current) setWeather(null);
      })
      .finally(() => {
        if (seq === weatherSeqRef.current) setWeatherLoading(false);
      });
    EnvironmentService.getAdvisories()
      .then(list => {
        if (seq === weatherSeqRef.current) setAdvisories(list);
      })
      .catch(() => {});
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      const c = await getCurrentCoordinates();
      setCoords(c);
      loadSafetyScore(c.latitude, c.longitude);
      loadWeatherAndAdvisories(c.latitude, c.longitude);
      if (!isGuest && c.isLive) {
        notificationService
          .updateHazardGeohash(c.latitude, c.longitude)
          .catch(() => {});
      }
      await checkActiveEscort();
    } catch {
    } finally {
      setRefreshing(false);
    }
  };

  const togglePanicSiren = async () => {
    if (isSirenActive) {
      await SirenService.stopSiren();
      setIsSirenActive(false);
      Alert.alert(
        'Siren Silenced',
        'Emergency siren alarm has been deactivated.',
      );
    } else {
      Vibration.vibrate([0, 500, 200, 500]);
      const started = await SirenService.startSiren();
      if (started) {
        setIsSirenActive(true);
      }
    }
  };

  useEffect(() => {
    let cancelled = false;

    // Start fetching weather immediately with initial coordinates so the card never waits for GPS lock
    loadWeatherAndAdvisories(coords.latitude, coords.longitude);

    getCurrentCoordinates().then(c => {
      if (cancelled) return;
      setCoords(c);
      loadSafetyScore(c.latitude, c.longitude);
      loadWeatherAndAdvisories(c.latitude, c.longitude);
      if (!isGuest && c.isLive) {
        notificationService
          .updateHazardGeohash(c.latitude, c.longitude)
          .catch(() => {});
      }

      // Prompt microphone permission after GPS resolves so Android doesn't drop overlapping dialogs
      AudioRecorderService.isPermissionGranted().then(granted => {
        if (!cancelled && !granted) {
          AudioRecorderService.requestPermissionOnce().catch(() => {});
        }
      });
    });

    // Check and recover any interrupted SOS audio recordings from cold reboot
    AudioRecorderService.recoverPendingEvidence().catch(() => {});

    const audioCheckTimer = setInterval(() => {
      setIsAudioRecording(AudioRecorderService.isCurrentlyRecording());
    }, 1500);

    // ENG-7: Soft app version check on mount
    EnvironmentService.checkAppVersion().then(info => {
      if (
        info &&
        (info.criticalUpdate ||
          isNewerVersion(info.latestVersion, CURRENT_APP_VERSION))
      ) {
        setUpdateBanner(info);
      }
    });

    return () => {
      cancelled = true;
      clearInterval(audioCheckTimer);
    };
  }, []);

  // 5-second countdown abort window for SOS (vibration handled by SosGracePeriodOverlay to avoid double-tick)
  useEffect(() => {
    let timer: any;
    if (sosCountdown !== null && sosCountdown > 0) {
      timer = setInterval(() => {
        setSosCountdown(prev => (prev !== null ? prev - 1 : null));
      }, 1000);
    } else if (sosCountdown === 0) {
      setSosCountdown(null);
      dispatchRealSos();
    }
    return () => clearInterval(timer);
  }, [sosCountdown]);

  // Delay timer for Fake Incoming Call
  useEffect(() => {
    let timer: any;
    if (fakeCallDelay !== null && fakeCallDelay > 0) {
      timer = setTimeout(() => {
        setFakeCallDelay(null);
        setShowFakeCall(true);
      }, fakeCallDelay * 1000);
    }
    return () => clearTimeout(timer);
  }, [fakeCallDelay]);

  const handleSosPress = async () => {
    if (isDispatchingSosRef.current || sosCountdown !== null) return;
    if (isGuest) {
      Alert.alert(
        'SOS Locked in Guest Mode',
        'Emergency SOS broadcasts live GPS, audio evidence, and notifies your emergency guardians.\n\nTo activate Emergency SOS and configure emergency contacts, please sign in or create an account.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Sign In / Switch Account',
            onPress: () => {
              if (navigationRef.isReady()) {
                (navigationRef as any).navigate('AccountSelect');
              }
            },
          },
        ],
      );
      return;
    }

    sosCancelledRef.current = false;
    let useCountdown = true;
    try {
      const [countdownPref, hapticPref] = await Promise.all([
        AsyncStorage.getItem('@safora_pref_sos_countdown'),
        AsyncStorage.getItem('@safora_pref_haptic_sos'),
      ]);
      if (countdownPref === 'false') useCountdown = false;
      setSosHapticsEnabled(hapticPref !== 'false');
    } catch {}

    if (useCountdown) {
      setSosCountdown(5);
    } else {
      dispatchRealSos();
    }
  };

  const cancelSos = () => {
    sosCancelledRef.current = true;
    isDispatchingSosRef.current = false;
    setSosCountdown(null);
    Vibration.cancel();
    SirenService.stopSiren().catch(() => {});
    setIsSirenActive(false);
    setIsAudioRecording(false);
    AudioRecorderService.stopSilent().catch(() => {});
    Alert.alert('SOS Cancelled', 'Emergency broadcast was safely aborted.');
  };

  const dispatchRealSos = async () => {
    if (isDispatchingSosRef.current || sosCancelledRef.current) return;
    isDispatchingSosRef.current = true;

    try {
      let hapticEnabled = sosHapticsEnabled;
      let isLoudSiren = false;
      try {
        const [loudPref, hapticPref] = await Promise.all([
          AsyncStorage.getItem('@safora_pref_loud_siren'),
          AsyncStorage.getItem('@safora_pref_haptic_sos'),
        ]);
        isLoudSiren = loudPref === 'true';
        if (hapticPref !== null) hapticEnabled = hapticPref === 'true';
      } catch {}

      if (sosCancelledRef.current) return;

      if (hapticEnabled) {
        triggerHapticPattern('sos');
      }

      // Start deterrent siren immediately before GPS wait
      if (isLoudSiren) {
        SirenService.startSiren().catch(() => {});
        setIsSirenActive(true);
      }

      // Refresh live GPS quickly (fallback to current coords after 3.5s)
      let activeCoords = coords;
      try {
        const fresh = await Promise.race([
          getCurrentCoordinates({ skipGeocode: true }),
          new Promise<null>(resolve => setTimeout(() => resolve(null), 3500)),
        ]);
        if (
          fresh &&
          Number.isFinite(fresh.latitude) &&
          Number.isFinite(fresh.longitude)
        ) {
          activeCoords = fresh;
          setCoords(fresh);
        }
      } catch {}

      if (sosCancelledRef.current) return;

      // Pre-warm Socket.IO connection in parallel with SOS dispatch
      ensureSocketConnected(3000).catch(() => {});

      if (!isLoudSiren) {
        AudioRecorderService.startRecording()
          .then(started => {
            if (started && !sosCancelledRef.current) {
              setIsAudioRecording(true);
            } else if (sosCancelledRef.current) {
              AudioRecorderService.stopSilent().catch(() => {});
            }
          })
          .catch(() => {});
      }

      let onlineSuccess = false;
      let contactsCount = 0;
      let alertId: string | number | undefined;

      try {
        const res = await SosService.triggerSOS({
          latitude: activeCoords.latitude,
          longitude: activeCoords.longitude,
        });

        if (sosCancelledRef.current) return;

        if (res && res.alert) {
          onlineSuccess = !res.isOffline;
          contactsCount = res.contactsNotified || 0;
          alertId = res.alert.id;
          if (!isLoudSiren) {
            AudioRecorderService.setAlertId(alertId);
          }
        }
      } catch {
        onlineSuccess = false;
      }

      if (sosCancelledRef.current) return;

      // Determine target primary contact for carrier SMS
      let targetPhone = '112';
      let contactName = 'Emergency Helpline';
      let eligibleContacts: any[] = [];
      try {
        const stored = await AsyncStorage.getItem(
          '@safora_custom_emergency_contacts',
        );
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            eligibleContacts = parsed;
            const firstReal = parsed.find(
              c => c.phone && c.phone.replace(/\D/g, '').length >= 10,
            );
            if (firstReal && firstReal.phone) {
              targetPhone = firstReal.phone.replace(/[^\d+]/g, '');
              contactName = firstReal.name || 'Guardian';
            }
          }
        }
      } catch {}

      if (sosCancelledRef.current) return;

      const mapsLink = `https://maps.google.com/?q=${activeCoords.latitude.toFixed(5)},${activeCoords.longitude.toFixed(5)}`;
      const plainSosMessage = `EMERGENCY SOS! I need immediate help. My live GPS coordinates: ${mapsLink} (${activeCoords.areaName}) - Sent via SAFORA`;
      const body = encodeURIComponent(plainSosMessage);

      if (sosCancelledRef.current) return;

      const audioStatusLine = isLoudSiren
        ? '• Loud emergency siren active (ambient audio recording paused while siren sounds).'
        : '• 30s ambient audio evidence is recording.';

      // Dual Dispatch Dialog: Confirms online dispatch and offers manual SMS app composer (no SEND_SMS permission)
      Alert.alert(
        'EMERGENCY SOS BROADCAST',
        onlineSuccess
          ? `Emergency broadcast transmitted!\n\n• GPS: ${activeCoords.latitude.toFixed(4)}°N, ${activeCoords.longitude.toFixed(4)}°E (${activeCoords.areaName})\n• ${contactsCount} guardian(s) alerted via push notification.\n${audioStatusLine}\n\nOpen SMS app now to send text to ${contactName} (${targetPhone})?`
          : `Network offline or server unreachable.\n\nImmediate cellular failover: Send emergency SMS to ${contactName} (${targetPhone}) now with live GPS coordinates?`,
        [
          { text: 'Dismiss', style: 'cancel' },
          {
            text: 'Send Emergency SMS',
            style: 'destructive',
            onPress: () => {
              Linking.openURL(`sms:${targetPhone}?body=${body}`).catch(() => {
                Linking.openURL(`sms:?body=${body}`).catch(() => {
                  Alert.alert(
                    'Offline SMS',
                    `Emergency coordinates: ${activeCoords.latitude.toFixed(5)}, ${activeCoords.longitude.toFixed(5)}\nPlease text ${targetPhone}.`,
                  );
                });
              });
            },
          },
        ],
        { cancelable: false },
      );
    } finally {
      isDispatchingSosRef.current = false;
    }
  };

  // Offline SMS Fallback (Zero-Internet SOS Dispatch)
  const dispatchOfflineSmsSos = async () => {
    if (isGuest) {
      Alert.alert(
        'Offline SOS Locked in Guest Mode',
        'Offline SMS SOS broadcasts emergency coordinates to your registered emergency contacts.\n\nPlease sign in or create an account to configure contacts.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Sign In / Switch Account',
            onPress: () => {
              if (navigationRef.isReady()) {
                (navigationRef as any).navigate('AccountSelect');
              }
            },
          },
        ],
      );
      return;
    }
    let targetPhone = '112';
    try {
      const stored = await AsyncStorage.getItem(
        '@safora_custom_emergency_contacts',
      );
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const firstReal = parsed.find(
            c => c.phone && c.phone.replace(/\D/g, '').length >= 10,
          );
          if (firstReal && firstReal.phone) {
            targetPhone = firstReal.phone.replace(/\s+/g, '');
          }
        }
      }
    } catch {}

    const mapsLink = `https://maps.google.com/?q=${coords.latitude.toFixed(5)},${coords.longitude.toFixed(5)}`;
    const body = encodeURIComponent(
      `EMERGENCY SOS! I need immediate help. My live GPS coordinates: ${mapsLink} (${coords.areaName}) - Sent via SAFORA`,
    );
    Linking.openURL(`sms:${targetPhone}?body=${body}`).catch(() => {
      Linking.openURL(`sms:?body=${body}`).catch(() => {
        Alert.alert(
          'Offline SMS',
          `Emergency coordinates: ${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}\nPlease text ${targetPhone}.`,
        );
      });
    });
  };

  const triggerFakeCallNow = () => {
    setShowFakeCall(true);
  };

  const triggerFakeCallWithDelay = (seconds: number) => {
    setFakeCallDelay(seconds);
    Alert.alert(
      'Escape Call Scheduled',
      `Your phone will ring in ${seconds} seconds with a realistic incoming call. Place it in your pocket or hold it naturally.`,
      [{ text: 'OK' }],
    );
  };

  const getScoreColor = (score: number) => {
    return getSafetyScoreColor(score, colors);
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {/* Top Header Bar */}
      <View
        style={[
          styles.topBar,
          {
            backgroundColor: colors.backgroundCard,
            borderBottomColor: colors.border,
            paddingTop: topInset + 10,
          },
        ]}
      >
        <View style={styles.logoRow}>
          <View style={styles.beaconDot} />
          <Text style={[styles.brandTitle, { color: colors.textPrimary }]}>
            SAFORA
          </Text>
        </View>

        <TouchableOpacity
          style={styles.userActions}
          onPress={() => onNavigateTab?.('Profile')}
        >
          <View
            style={[
              styles.badge,
              isGuest ? styles.guestBadge : styles.memberBadge,
              { flexDirection: 'row', alignItems: 'center', gap: 5 },
            ]}
          >
            {isGuest ? (
              <Feather name="user" size={11} color="#94A3B8" />
            ) : (
              <Feather name="shield" size={11} color="#10B981" />
            )}
            <Text
              style={[
                styles.badgeText,
                {
                  color: isGuest
                    ? isDark
                      ? '#F59E0B'
                      : '#B45309'
                    : colors.primary,
                },
              ]}
            >
              {isGuest
                ? 'GUEST MODE'
                : (user?.name?.split(' ')[0] || 'MEMBER').toUpperCase()}
            </Text>
          </View>
        </TouchableOpacity>
      </View>

      {/* ENG-7: Dismissible App Update Banner */}
      {updateBanner && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingHorizontal: 16,
            paddingVertical: 10,
            backgroundColor: updateBanner.criticalUpdate
              ? 'rgba(239, 68, 68, 0.2)'
              : 'rgba(56, 189, 248, 0.14)',
            borderBottomWidth: 1,
            borderBottomColor: updateBanner.criticalUpdate
              ? '#EF4444'
              : '#38BDF8',
          }}
        >
          <Feather
            name="download-cloud"
            size={15}
            color={
              updateBanner.criticalUpdate
                ? '#EF4444'
                : isDark
                  ? '#38BDF8'
                  : '#0284C7'
            }
          />
          <Text
            style={{
              flex: 1,
              fontSize: 12,
              fontWeight: '700',
              color: colors.textPrimary,
            }}
          >
            {updateBanner.criticalUpdate
              ? `Critical update v${updateBanner.latestVersion} available`
              : `Update v${updateBanner.latestVersion} available`}
          </Text>
          {updateBanner.releasesUrl ? (
            <TouchableOpacity
              onPress={() =>
                Linking.openURL(updateBanner.releasesUrl!).catch(() => {})
              }
            >
              <Text
                style={{
                  color: updateBanner.criticalUpdate
                    ? '#EF4444'
                    : isDark
                      ? '#38BDF8'
                      : '#0284C7',
                  fontSize: 12,
                  fontWeight: '800',
                }}
              >
                Update
              </Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={() => setUpdateBanner(null)}
            accessibilityLabel="Dismiss update banner"
          >
            <Feather name="x" size={14} color={colors.textMuted} />
          </TouchableOpacity>
        </View>
      )}

      {/* Live Hardware GPS Bar */}
      <View
        style={[
          styles.gpsBar,
          {
            backgroundColor: isDark ? '#0A0F1D' : colors.surfaceHover,
            borderBottomColor: colors.border,
          },
        ]}
      >
        <Feather
          name="map-pin"
          size={12}
          color="#94A3B8"
          style={{ marginRight: 6 }}
        />
        <Text
          style={[styles.gpsText, { color: colors.textSecondary }]}
          numberOfLines={1}
        >
          {coords.areaName || 'Detecting live street...'}
        </Text>
        <View style={styles.liveChip}>
          <View style={styles.pulseDot} />
          <Text style={styles.liveChipText}>
            {coords.isLive ? 'LIVE GPS' : 'GPS READY'}
          </Text>
        </View>
      </View>

      {/* Live Audio Streaming Status Banner with Waveform Equalizer */}
      {isAudioRecording && (
        <View style={styles.audioBanner}>
          <AudioWaveformBars
            isRecording={true}
            barCount={7}
            height={18}
            activeColor="#EF4444"
            labelText="EMERGENCY AUDIO EVIDENCE STREAMING"
          />
        </View>
      )}

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 20) + 40 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
      >
        {/* Dynamic Time & Weather Greeting Card (scrolls with content, display-only) */}
        <WeatherGreetingCard
          userName={user?.name}
          weather={weather}
          isLoading={weatherLoading}
        />

        {/* Active Safety Advisories (Sachet / Earthquake / Weather Alerts) */}
        {(() => {
          const visibleAdvisories = advisories.filter(
            a => !dismissedAdvisoryIds.has(a.id),
          );
          if (visibleAdvisories.length === 0) return null;
          return (
            <View style={styles.advisoriesContainer}>
              {visibleAdvisories.slice(0, 3).map(adv => (
                <View key={adv.id} style={styles.advisoryCard}>
                  <Feather name="alert-octagon" size={16} color="#FCA5A5" />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.advisoryBadgeText}>
                      {t('advisory_banner')}
                    </Text>
                    <Text style={styles.advisoryHeadline} numberOfLines={2}>
                      {adv.headline}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() =>
                      setDismissedAdvisoryIds(prev => {
                        const next = new Set(prev);
                        next.add(adv.id);
                        return next;
                      })
                    }
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessibilityLabel="Dismiss advisory"
                  >
                    <Feather name="x" size={16} color="#FCA5A5" />
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          );
        })()}

        {/* Active Guardian Live Escort Banner */}
        {activeTrackedWalker && (
          <TouchableOpacity
            style={[
              styles.guardianLiveBanner,
              {
                backgroundColor: activeTrackedWalker.deviated
                  ? 'rgba(239, 68, 68, 0.15)'
                  : 'rgba(16, 185, 129, 0.15)',
                borderColor: activeTrackedWalker.deviated
                  ? '#EF4444'
                  : '#10B981',
              },
            ]}
            activeOpacity={0.8}
            onPress={() => {
              if (navigationRef.isReady()) {
                (navigationRef as any).navigate('GuardianLive', {
                  journeyId: activeTrackedWalker.journeyId,
                  walkerName: activeTrackedWalker.walkerName,
                  initialLocation: {
                    latitude: activeTrackedWalker.latitude,
                    longitude: activeTrackedWalker.longitude,
                  },
                });
              }
            }}
          >
            <View style={styles.guardianLiveIconCircle}>
              <FontAwesome5
                name={getJourneyModeIcon(activeTrackedWalker.mode)}
                size={18}
                color={activeTrackedWalker.deviated ? '#EF4444' : '#10B981'}
              />
            </View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
              >
                <View
                  style={[
                    styles.pulseDot,
                    {
                      backgroundColor: activeTrackedWalker.deviated
                        ? '#EF4444'
                        : '#10B981',
                    },
                  ]}
                />
                <Text
                  style={[
                    styles.guardianLiveTitle,
                    { color: colors.textPrimary },
                  ]}
                  numberOfLines={1}
                >
                  {activeTrackedWalker.walkerName} is on a{' '}
                  {getJourneyLabel(activeTrackedWalker.mode)}
                </Text>
              </View>
              <Text
                style={[
                  styles.guardianLiveSub,
                  { color: colors.textSecondary },
                ]}
              >
                {activeTrackedWalker.deviated
                  ? 'Off safe route — Tap to track live'
                  : 'Live GPS escort active — Tap to view map'}
              </Text>
            </View>
            <Text style={[styles.guardianLiveArrow, { color: colors.primary }]}>
              →
            </Text>
          </TouchableOpacity>
        )}

        {/* Live Community Safety Index Widget */}
        {scoreStatus === 'loading' && (
          <View
            style={[
              styles.scoreCard,
              {
                backgroundColor: colors.backgroundCard,
                borderColor: colors.border,
                alignItems: 'center',
                justifyContent: 'center',
                paddingVertical: 24,
                gap: 8,
              },
            ]}
          >
            <ActivityIndicator size="small" color={colors.primary} />
            <Text
              style={[styles.scoreCardSub, { color: colors.textSecondary }]}
            >
              Calculating community safety index for your location...
            </Text>
          </View>
        )}

        {scoreStatus === 'error' && (
          <View
            style={[
              styles.scoreCard,
              {
                backgroundColor: colors.backgroundCard,
                borderColor: colors.border,
              },
            ]}
          >
            <View style={styles.scoreHeader}>
              <View style={styles.scoreTitleGroup}>
                <Text
                  style={[styles.scoreCardTitle, { color: colors.textPrimary }]}
                >
                  {t('home_safety_index')}
                </Text>
                <Text style={[styles.scoreCardSub, { color: colors.danger }]}>
                  Couldn't load your safety score
                </Text>
              </View>
              <TouchableOpacity
                style={[
                  styles.retryBtn,
                  {
                    backgroundColor: colors.surfaceHover,
                    borderColor: colors.border,
                  },
                ]}
                onPress={() =>
                  loadSafetyScore(coords.latitude, coords.longitude)
                }
              >
                <View
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}
                >
                  <Feather name="refresh-cw" size={12} color={colors.primary} />
                  <Text
                    style={[styles.retryBtnText, { color: colors.primary }]}
                  >
                    Retry
                  </Text>
                </View>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {scoreStatus === 'success' && safetyScore && (
          <View
            style={[
              styles.scoreCard,
              {
                backgroundColor: colors.backgroundCard,
                borderColor: colors.border,
              },
            ]}
          >
            <View style={styles.scoreHeader}>
              <View style={styles.scoreTitleGroup}>
                <Text
                  style={[styles.scoreCardTitle, { color: colors.textPrimary }]}
                >
                  {t('home_safety_index')}
                </Text>
                <Text
                  style={[styles.scoreCardSub, { color: colors.textSecondary }]}
                >
                  Real-time active street & lighting reports
                </Text>
              </View>
              <View
                style={[
                  styles.scoreNumberCircle,
                  {
                    backgroundColor: colors.backgroundInput,
                    borderColor: getScoreColor(safetyScore.safetyScore),
                  },
                ]}
              >
                <Text
                  style={[
                    styles.scoreNumberText,
                    { color: getScoreColor(safetyScore.safetyScore) },
                  ]}
                >
                  {safetyScore.safetyScore}
                </Text>
              </View>
            </View>

            <View style={styles.scoreFooterRow}>
              <View
                style={[
                  styles.riskPill,
                  {
                    backgroundColor:
                      getScoreColor(safetyScore.safetyScore) + '20',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.riskPillText,
                    { color: getScoreColor(safetyScore.safetyScore) },
                  ]}
                >
                  {safetyScore.safetyScore >= 80
                    ? 'CALM & WELL-LIT'
                    : safetyScore.safetyScore >= 50
                      ? 'MODERATE VIGILANCE'
                      : 'HIGH RISK AREA'}
                </Text>
              </View>
              <Text
                style={[
                  styles.scoreNearbyText,
                  { color: colors.textSecondary, flex: 1, textAlign: 'right' },
                ]}
                numberOfLines={2}
              >
                {safetyScore.factors?.totalHazardsNearby || 0} active community
                hazards nearby
              </Text>
            </View>
          </View>
        )}

        {/* SOS Emergency Action Card */}
        <View
          style={[
            styles.sosCard,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 4,
            }}
          >
            <Text style={styles.sosHeading}>{t('home_instant_sos')}</Text>
            {isGuest && (
              <View
                style={[
                  styles.guestLockedBadge,
                  { flexDirection: 'row', alignItems: 'center', gap: 4 },
                ]}
              >
                <Feather
                  name="lock"
                  size={10}
                  color={isDark ? '#F59E0B' : '#B45309'}
                />
                <Text
                  style={[
                    styles.guestLockedBadgeText,
                    { color: isDark ? '#F59E0B' : '#B45309' },
                  ]}
                >
                  GUEST LOCKED
                </Text>
              </View>
            )}
          </View>
          <Text style={[styles.sosSubheading, { color: colors.textSecondary }]}>
            {isGuest
              ? 'SOS broadcast is locked in Guest Mode • Tap to unlock'
              : sosCountdown !== null
                ? `DISPATCHING IN ${sosCountdown}s • TAP TO ABORT`
                : 'Press & hold or tap to notify emergency network'}
          </Text>

          {/* Concentric Circle SOS Button */}
          <View style={styles.sosRippleContainer}>
            <View
              style={[
                styles.sosOuterRing,
                isGuest && styles.sosOuterRingLocked,
              ]}
            />
            {sosCountdown === null ? (
              <TouchableOpacity
                style={[styles.sosButton, isGuest && styles.sosButtonLocked]}
                activeOpacity={0.85}
                onPress={handleSosPress}
              >
                <View
                  style={{ alignItems: 'center', justifyContent: 'center' }}
                >
                  {isGuest && (
                    <Feather
                      name="lock"
                      size={18}
                      color="#FFFFFF"
                      style={{ marginBottom: 2 }}
                    />
                  )}
                  <Text
                    style={[styles.sosButtonText, isGuest && { fontSize: 24 }]}
                  >
                    SOS
                  </Text>
                </View>
                <Text style={styles.sosButtonSubtext}>
                  {isGuest ? 'TAP TO UNLOCK' : 'PRESS FOR HELP'}
                </Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.sosButton, styles.sosButtonCountdown]}
                activeOpacity={0.85}
                onPress={cancelSos}
              >
                <Text style={styles.sosCountdownNumber}>{sosCountdown}</Text>
                <Text style={styles.sosAbortText}>TAP TO ABORT</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Offline SMS SOS Fallback Button */}
          <TouchableOpacity
            style={[styles.offlineSmsBtn, isGuest && { opacity: 0.65 }]}
            onPress={dispatchOfflineSmsSos}
            activeOpacity={0.8}
          >
            <Feather
              name="radio"
              size={14}
              color={isDark ? '#38BDF8' : '#0284C7'}
            />
            <Text
              style={[
                styles.offlineSmsBtnText,
                { color: isDark ? '#38BDF8' : '#0284C7' },
              ]}
            >
              {isGuest
                ? 'Offline SMS SOS (Requires Account)'
                : 'Offline SMS SOS (No Internet / Basements)'}
            </Text>
          </TouchableOpacity>

          <Text style={[styles.sosFooterNote, { color: colors.textMuted }]}>
            {isGuest
              ? 'Emergency broadcast and guardian notification loops are locked in Guest Mode. Tap SOS to sign in and activate full protection.'
              : 'Sends live coordinates and audio to your guardians. Quick-dial 112 is one tap away.'}
          </Text>
        </View>

        {/* Compact Quick Actions: Check-in Timer (TRK-5) & Scheduled Walks (TRK-13) */}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TouchableOpacity
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 14,
              paddingVertical: 11,
              paddingHorizontal: 10,
            }}
            activeOpacity={0.8}
            onPress={() => {
              if (isGuest) {
                Alert.alert(
                  'Sign In Required',
                  'Sign in to start safety check-in timers and scheduled walks.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Sign In',
                      onPress: () => {
                        if (navigationRef.isReady()) {
                          (navigationRef as any).navigate('AccountSelect');
                        }
                      },
                    },
                  ],
                );
                return;
              }
              setCheckinInitialTab('timer');
              setShowCheckinModal(true);
            }}
          >
            <Feather name="clock" size={15} color="#10B981" />
            <Text
              style={{
                color: colors.textPrimary,
                fontSize: 12.5,
                fontWeight: '800',
                flexShrink: 1,
              }}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {t('home_checkin_timer')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 14,
              paddingVertical: 11,
              paddingHorizontal: 10,
            }}
            activeOpacity={0.8}
            onPress={() => {
              if (isGuest) {
                Alert.alert(
                  'Sign In Required',
                  'Sign in to schedule Safe Walk reminders.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Sign In',
                      onPress: () => {
                        if (navigationRef.isReady()) {
                          (navigationRef as any).navigate('AccountSelect');
                        }
                      },
                    },
                  ],
                );
                return;
              }
              setCheckinInitialTab('scheduled');
              setShowCheckinModal(true);
            }}
          >
            <Feather
              name="calendar"
              size={15}
              color={isDark ? '#38BDF8' : '#0284C7'}
            />
            <Text
              style={{
                color: colors.textPrimary,
                fontSize: 12.5,
                fontWeight: '800',
                flexShrink: 1,
              }}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {t('home_scheduled_walks')}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Human Safety Features: Discrete Escape & Stealth Decoy */}
        <View
          style={[
            styles.escapeCard,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          <View style={styles.escapeHeaderRow}>
            <View style={styles.escapeIconCircle}>
              <Feather
                name="shield"
                size={20}
                color={isDark ? '#38BDF8' : '#0284C7'}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.escapeTitle, { color: colors.textPrimary }]}>
                Discrete Escape & Decoy Tools
              </Text>
              <Text
                style={[styles.escapeSubtitle, { color: colors.textSecondary }]}
              >
                Fake phone calls to excuse yourself, or a stealth calculator
                decoy with your custom duress PIN from Settings.
              </Text>
            </View>
          </View>

          <View style={styles.escapeActionsRow}>
            <TouchableOpacity
              style={[
                styles.escapeBtnNow,
                { flexDirection: 'row', justifyContent: 'center', gap: 6 },
              ]}
              onPress={triggerFakeCallNow}
              activeOpacity={0.8}
            >
              <Feather name="phone-call" size={13} color="#070A11" />
              <Text style={styles.escapeBtnNowText}>Ring Call Now</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.escapeBtnDelay,
                {
                  flexDirection: 'row',
                  justifyContent: 'center',
                  gap: 6,
                  backgroundColor: isDark
                    ? 'rgba(255, 255, 255, 0.08)'
                    : colors.backgroundInput,
                  borderColor: colors.border,
                },
              ]}
              onPress={() => triggerFakeCallWithDelay(15)}
              activeOpacity={0.8}
            >
              <Feather name="clock" size={13} color={colors.textPrimary} />
              <Text
                style={[
                  styles.escapeBtnDelayText,
                  { color: colors.textPrimary },
                ]}
              >
                In 15s
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.decoyBtn,
                { flexDirection: 'row', justifyContent: 'center', gap: 6 },
              ]}
              onPress={() => setShowDecoyCalculator(true)}
              activeOpacity={0.8}
            >
              <Feather
                name="grid"
                size={13}
                color={isDark ? '#F59E0B' : '#B45309'}
              />
              <Text
                style={[
                  styles.decoyBtnText,
                  { color: isDark ? '#F59E0B' : '#B45309' },
                ]}
              >
                Calculator Decoy
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Personal Panic Siren Deterrent Card */}
        <TouchableOpacity
          style={[
            styles.panicSirenCard,
            isSirenActive && styles.panicSirenCardActive,
            {
              backgroundColor: isSirenActive
                ? 'rgba(239, 68, 68, 0.2)'
                : colors.backgroundCard,
              borderColor: isSirenActive ? '#EF4444' : colors.border,
            },
          ]}
          onPress={togglePanicSiren}
          activeOpacity={0.8}
        >
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              backgroundColor: isSirenActive
                ? 'rgba(239, 68, 68, 0.25)'
                : isDark
                  ? 'rgba(255, 255, 255, 0.08)'
                  : 'rgba(15, 23, 42, 0.06)',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Feather
              name={isSirenActive ? 'stop-circle' : 'volume-2'}
              size={22}
              color={isSirenActive ? '#EF4444' : colors.primary}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text
              style={[
                styles.panicSirenTitle,
                { color: isSirenActive ? '#EF4444' : colors.textPrimary },
              ]}
            >
              {isSirenActive
                ? 'SIREN ACTIVE — TAP TO STOP'
                : t('home_panic_siren')}
            </Text>
            <Text
              style={[
                styles.panicSirenSubtitle,
                { color: colors.textSecondary },
              ]}
            >
              {isSirenActive
                ? 'Blasting high-decibel alarm through device speakers'
                : 'High-decibel audible deterrent to scare attackers'}
            </Text>
          </View>
          <View
            style={[
              styles.panicSirenBadge,
              {
                backgroundColor: isSirenActive
                  ? '#EF4444'
                  : 'rgba(239, 68, 68, 0.15)',
              },
            ]}
          >
            <Text
              style={[
                styles.panicSirenBadgeText,
                { color: isSirenActive ? '#FFFFFF' : '#EF4444' },
              ]}
            >
              {isSirenActive ? 'SILENCE' : 'SOUND ALARM'}
            </Text>
          </View>
        </TouchableOpacity>

        {/* Core Services Grid */}
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          {t('home_safety_tools')}
        </Text>
        <View style={styles.gridContainer}>
          {[
            {
              key: 'Safe Walk',
              iconName: 'walking',
              iconFamily: 'fa' as const,
              iconColor: '#10B981',
              title: t('tab_safe_walk'),
              desc: 'Turn-by-turn road escort with arrival alert',
              action: 'Start Route →',
              tab: 'SafeWalk' as const,
            },
            {
              key: 'Report Hazard',
              iconName: 'alert-triangle',
              iconFamily: 'feather' as const,
              iconColor: isDark ? '#F59E0B' : '#B45309',
              title: t('home_report_hazard'),
              desc: 'Pin broken lights with photo proof',
              action: 'Pin Hazard →',
              tab: 'Map' as const,
            },
            {
              key: 'Live Heatmap',
              iconName: 'map',
              iconFamily: 'feather' as const,
              iconColor: isDark ? '#38BDF8' : '#0284C7',
              title: t('home_live_heatmap'),
              desc: 'Verified street safety scores & search bar',
              action: 'View Map →',
              tab: 'Map' as const,
            },
            {
              key: 'Guardian Network',
              iconName: 'users',
              iconFamily: 'feather' as const,
              iconColor: '#A855F7',
              title: t('home_guardian_network'),
              desc: 'Emergency contacts & family notification loop',
              action: 'Manage →',
              tab: 'Profile' as const,
            },
          ].map(item => (
            <TouchableOpacity
              key={item.key}
              style={[
                styles.gridCard,
                {
                  backgroundColor: colors.backgroundCard,
                  borderColor: colors.border,
                },
              ]}
              onPress={() => {
                if (item.key === 'Report Hazard' && isGuest) {
                  Alert.alert(
                    'Citizen Account Required',
                    'To maintain safety radar integrity and prevent false alarms, hazard reporting requires a registered citizen account.',
                    [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Sign In / Register',
                        onPress: () => onNavigateTab?.('Profile'),
                      },
                    ],
                  );
                  return;
                }
                onNavigateTab?.(
                  item.tab,
                  item.key === 'Live Heatmap'
                    ? { showHeatmap: true }
                    : item.key === 'Report Hazard'
                      ? { openReport: true }
                      : undefined,
                );
              }}
            >
              <View style={{ marginBottom: 8 }}>
                <Icon
                  family={item.iconFamily}
                  name={item.iconName}
                  size={24}
                  color={item.iconColor}
                />
              </View>
              <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                {item.title}
              </Text>
              <Text style={[styles.cardDesc, { color: colors.textSecondary }]}>
                {item.desc}
              </Text>
              <Text style={[styles.cardAction, { color: colors.primary }]}>
                {item.action}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Persistent Legal & Safety Disclaimer */}
        <View style={styles.persistentSafetyNote}>
          <View
            style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}
          >
            <Feather
              name="info"
              size={14}
              color={colors.textMuted}
              style={{ marginTop: 2 }}
            />
            <Text
              style={[
                styles.persistentSafetyNoteText,
                { color: colors.textMuted, flex: 1, textAlign: 'left' },
              ]}
            >
              Safora is a companion safety and virtual escort network.{' '}
              <Text style={{ fontWeight: '700', color: colors.textSecondary }}>
                Safora does not replace calling 112.
              </Text>{' '}
              In any immediate emergency, always dial 112 directly.
            </Text>
          </View>
        </View>
      </ScrollView>

      {/* Fake Call Modal */}
      <FakeCallModal
        visible={showFakeCall}
        onClose={() => setShowFakeCall(false)}
        callerName="Mom"
        callerNumber="+91 98765 43210"
      />

      {/* Stealth Calculator Decoy Modal */}
      <CalculatorDecoyModal
        visible={showDecoyCalculator}
        onClose={() => setShowDecoyCalculator(false)}
      />

      {/* Check-in Timer & Scheduled Walks Modal (TRK-5 / TRK-13) */}
      <CheckinModal
        visible={showCheckinModal}
        initialTab={checkinInitialTab}
        onClose={() => setShowCheckinModal(false)}
      />

      {/* 5-Second Emergency SOS Grace-Period Abort Overlay */}
      <SosGracePeriodOverlay
        visible={sosCountdown !== null && sosCountdown > 0}
        countdown={sosCountdown || 0}
        hapticsEnabled={sosHapticsEnabled}
        onCancel={cancelSos}
        onTriggerImmediately={() => {
          sosCancelledRef.current = false;
          setSosCountdown(null);
          dispatchRealSos();
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 48,
    paddingBottom: 14,
  },
  logoRow: { flexDirection: 'row', alignItems: 'center' },
  beaconDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#10B981',
    marginRight: 8,
  },
  brandTitle: {
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: 2,
  },
  userActions: { flexDirection: 'row', alignItems: 'center' },
  badge: { paddingVertical: 5, paddingHorizontal: 12, borderRadius: 14 },
  guestBadge: {
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  memberBadge: {
    backgroundColor: 'rgba(56, 189, 248, 0.15)',
    borderWidth: 1,
    borderColor: '#38BDF8',
  },
  badgeText: { fontSize: 11, fontWeight: '800', color: '#38BDF8' },
  gpsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  advisoriesContainer: {
    gap: 8,
  },
  advisoryCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: 'rgba(127, 29, 29, 0.92)',
    borderWidth: 1,
    borderColor: '#EF4444',
  },
  advisoryBadgeText: {
    color: '#FCA5A5',
    fontSize: 10,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  advisoryHeadline: {
    color: '#FEE2E2',
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 16,
  },
  gpsIcon: { fontSize: 13 },
  gpsText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  liveChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    gap: 5,
  },
  pulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  liveChipText: {
    color: '#10B981',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  audioBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(239, 68, 68, 0.3)',
    paddingHorizontal: 20,
    paddingVertical: 8,
    gap: 8,
  },
  audioDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EF4444',
  },
  audioBannerText: {
    color: '#EF4444',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  scrollContent: { padding: 20, paddingBottom: 40, gap: 16 },
  scoreCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  scoreHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  scoreTitleGroup: { flex: 1, paddingRight: 10 },
  scoreCardTitle: {
    fontSize: 16,
    fontWeight: '800',
  },
  scoreCardSub: { fontSize: 11, marginTop: 2 },
  retryBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
  },
  retryBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  scoreNumberCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scoreNumberText: { fontSize: 20, fontWeight: '900' },
  scoreFooterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  riskPill: { paddingVertical: 4, paddingHorizontal: 10, borderRadius: 8 },
  riskPillText: { fontSize: 10, fontWeight: '800' },
  scoreNearbyText: { color: '#94A3B8', fontSize: 11 },
  sosCard: {
    borderWidth: 1,
    borderRadius: 22,
    padding: 22,
    alignItems: 'center',
  },
  sosHeading: {
    color: '#EF4444',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.5,
    marginBottom: 4,
  },
  sosSubheading: {
    fontSize: 12,
    marginBottom: 20,
    textAlign: 'center',
  },
  sosRippleContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 170,
    height: 170,
    marginBottom: 14,
  },
  sosOuterRing: {
    position: 'absolute',
    width: 160,
    height: 160,
    borderRadius: 80,
    borderWidth: 1.5,
    borderColor: 'rgba(239, 68, 68, 0.25)',
    backgroundColor: 'rgba(239, 68, 68, 0.05)',
  },
  sosButton: {
    width: 130,
    height: 130,
    borderRadius: 65,
    backgroundColor: '#EF4444',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 4,
    borderColor: '#FFFFFF',
    shadowColor: '#EF4444',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.6,
    shadowRadius: 18,
    elevation: 10,
  },
  guestLockedBadge: {
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    borderWidth: 1,
    borderColor: '#F59E0B',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  guestLockedBadgeText: {
    color: '#F59E0B',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  sosButtonLocked: {
    backgroundColor: '#78350F',
    borderColor: '#F59E0B',
    shadowColor: '#B45309',
  },
  sosOuterRingLocked: {
    borderColor: 'rgba(245, 158, 11, 0.25)',
    backgroundColor: 'rgba(245, 158, 11, 0.05)',
  },
  sosButtonCountdown: {
    backgroundColor: '#991B1B',
    borderColor: '#F59E0B',
  },
  sosButtonText: {
    color: '#FFFFFF',
    fontSize: 32,
    fontWeight: '900',
    letterSpacing: 2,
  },
  sosButtonSubtext: {
    color: 'rgba(255, 255, 255, 0.9)',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  sosCountdownNumber: {
    color: '#FFFFFF',
    fontSize: 44,
    fontWeight: '900',
  },
  sosAbortText: {
    color: '#F59E0B',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1,
  },
  offlineSmsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(56, 189, 248, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 14,
    gap: 8,
    marginBottom: 12,
  },
  offlineSmsBtnIcon: { fontSize: 14 },
  offlineSmsBtnText: {
    color: '#38BDF8',
    fontSize: 11,
    fontWeight: '800',
  },
  sosFooterNote: { fontSize: 11, textAlign: 'center' },
  escapeCard: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
    gap: 14,
  },
  escapeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  escapeIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  escapeEmoji: { fontSize: 22 },
  escapeTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  escapeSubtitle: {
    fontSize: 11,
    lineHeight: 16,
    marginTop: 2,
  },
  escapeActionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  escapeBtnNow: {
    flex: 1.2,
    backgroundColor: '#38BDF8',
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  escapeBtnNowText: {
    color: '#070A11',
    fontWeight: '800',
    fontSize: 11,
  },
  escapeBtnDelay: {
    flex: 0.9,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  escapeBtnDelayText: {
    color: '#F8FAFC',
    fontWeight: '700',
    fontSize: 11,
  },
  decoyBtn: {
    flex: 1.4,
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  decoyBtnText: {
    color: '#F59E0B',
    fontWeight: '800',
    fontSize: 11,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  gridContainer: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  gridCard: {
    flexBasis: '46%',
    flexGrow: 1,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
  },
  cardEmoji: { fontSize: 24, marginBottom: 6 },
  cardTitle: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 3,
  },
  cardDesc: {
    fontSize: 10,
    lineHeight: 14,
    marginBottom: 8,
  },
  cardAction: { fontSize: 11, fontWeight: '700' },
  guardianLiveBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 16,
    borderWidth: 1.5,
  },
  guardianLiveIconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  guardianLiveTitle: {
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  guardianLiveSub: {
    fontSize: 11,
    marginTop: 2,
  },
  guardianLiveArrow: {
    fontSize: 18,
    fontWeight: '700',
    marginLeft: 8,
  },
  persistentSafetyNote: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: 'rgba(148, 163, 184, 0.12)',
    marginTop: 8,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.2)',
  },
  persistentSafetyNoteText: {
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
  },
  panicSirenCard: {
    borderWidth: 1.5,
    borderRadius: 18,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  panicSirenCardActive: {
    borderColor: '#EF4444',
  },
  panicSirenEmoji: {
    fontSize: 26,
  },
  panicSirenTitle: {
    fontSize: 14,
    fontWeight: '800',
  },
  panicSirenSubtitle: {
    fontSize: 11,
    marginTop: 2,
    lineHeight: 15,
  },
  panicSirenBadge: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  panicSirenBadgeText: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
});
