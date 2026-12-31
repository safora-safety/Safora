import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  StatusBar,
  Alert,
  Vibration,
  Linking,
  Modal,
  ActivityIndicator,
  BackHandler,
  Platform,
  NativeModules,
  Keyboard,
  Share,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  OpenMapView,
  OpenMapViewRef,
  MapMarkerItem,
} from '../components/map/OpenMapView';
import { useTheme } from '../theme/ThemeContext';
import {
  getCurrentCoordinates,
  hasLocationPermission,
  watchUserLocation,
  reverseGeocode,
  LocationCoordinates,
  CAMPUS_COORDINATES,
} from '../services/locationService';
import { JourneyService } from '../services/journeyService';
import {
  fetchFootRoute,
  fetchWalkingPaths,
  DualWalkingRoutesResult,
  searchPlaces,
  saveRecentSearch,
  PlaceSearchResult,
  RouteCoord,
  calculateTravelTimes,
  MultiModalTravelTimes,
} from '../services/routingService';
import {
  MultiModalRouteSheet,
  TransportMode,
  RouteStrategy,
} from '../components/safewalk/MultiModalRouteSheet';
import { ActiveWalkCockpitHud } from '../components/safewalk/ActiveWalkCockpitHud';
import { HoldToConfirmButton } from '../components/safewalk/HoldToConfirmButton';
import {
  DeviationCountdownModal,
  ArrivalCelebrationModal,
} from '../components';
import { SosService } from '../services/sosService';
import { AudioRecorderService } from '../services/audioRecorderService';
import { SirenService } from '../services/sirenService';
import { getAccessToken } from '../services/tokenService';
import { apiClient } from '../services/apiClient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { joinJourneyRoom, leaveJourneyRoom } from '../services/socketService';
import { notificationService } from '../services/notificationService';
import { useAuthStore } from '../store/authStore';
import { useJourneyStore } from '../store/journeyStore';
import { Feather, FontAwesome5 } from '../components/common/Icon';
import { navigationRef } from '../navigation/RootNavigator';
import { formatDistance, formatDuration as formatWalkDuration } from '../utils';
import {
  BatteryOptimizationService,
  DeviceInfo,
} from '../services/batteryOptimizationService';
import { getBatteryLevel } from 'react-native-device-info';
import { triggerHapticPattern } from '../utils/haptics';
import { RouteStep, RouteMode } from '@safora/shared-types';
import { getJourneyLabel } from '../utils/journeyMode';
import {
  evaluateNavigationTick,
  getDefaultNavPrefs,
} from '../services/navigationService';
import {
  formatVoiceInstruction,
  isHeadphonesConnected,
  speakDirection,
  stopSpeaking,
} from '../services/ttsService';
import { AppLanguage } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';

export interface SafeWalkScreenProps {
  initialDestination?: {
    latitude: number;
    longitude: number;
    name: string;
  };
  initialMode?: RouteMode;
  initialHandoffSeq?: number;
  onConsumeInitialParams?: () => void;
  isFocused?: boolean;
}

function downsampleRouteCoords(
  coords: RouteCoord[],
  maxPoints = 200,
): [number, number][] {
  if (!coords || coords.length === 0) return [];
  if (coords.length <= maxPoints) {
    return coords.map(c => [c.latitude, c.longitude]);
  }
  const step = (coords.length - 1) / (maxPoints - 1);
  const sampled: [number, number][] = [];
  for (let i = 0; i < maxPoints - 1; i++) {
    const idx = Math.round(i * step);
    sampled.push([coords[idx].latitude, coords[idx].longitude]);
  }
  sampled.push([
    coords[coords.length - 1].latitude,
    coords[coords.length - 1].longitude,
  ]);
  return sampled;
}

export const SafeWalkScreen: React.FC<SafeWalkScreenProps> = ({
  initialDestination,
  initialMode,
  initialHandoffSeq = 0,
  onConsumeInitialParams,
  isFocused = true,
}) => {
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? StatusBar.currentHeight || 28 : 0,
  );
  const { colors, isDark } = useTheme();
  const { t, language: appLanguage } = useLanguage();
  const { isGuest, token } = useAuthStore();
  const mapRef = useRef<OpenMapViewRef | null>(null);
  const [userPos, setUserPos] =
    useState<LocationCoordinates>(CAMPUS_COORDINATES);
  const [destPos, setDestPos] = useState<{
    latitude: number;
    longitude: number;
    name: string;
  } | null>(initialDestination || null);

  const lastConsumedHandoffRef = useRef<number>(0);
  const pinGeocodeSeqRef = useRef<number>(0);

  // Search & Routing state
  const [searchQuery, setSearchQuery] = useState('');
  const suppressNextSearchRef = useRef(false);
  const [searchResults, setSearchResults] = useState<PlaceSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [routeCoords, setRouteCoords] = useState<RouteCoord[]>([]);
  const [routeSteps, setRouteSteps] = useState<RouteStep[]>([]);
  const [routeDistanceMeters, setRouteDistanceMeters] = useState(
    initialDestination ? 850 : 0,
  );
  const [routeDurationSeconds, setRouteDurationSeconds] = useState(
    initialDestination ? 600 : 0,
  );
  const [isCalculatingRoute, setIsCalculatingRoute] = useState(false);
  const [isSharingLink, setIsSharingLink] = useState(false);
  const sharingLinkRef = useRef(false);
  const [selectedMode, setSelectedMode] = useState<TransportMode>(
    initialMode || 'walk',
  );
  const [voiceNavEnabled, setVoiceNavEnabled] = useState<boolean>(
    () => getDefaultNavPrefs(initialMode || 'walk').voiceEnabled,
  );
  const [voiceNavTip, setVoiceNavTip] = useState<string | null>(null);
  const [navLanguage, setNavLanguage] = useState<AppLanguage>('en');
  const [selectedStrategy, setSelectedStrategy] =
    useState<RouteStrategy>('safest');
  const [dualRoutes, setDualRoutes] = useState<DualWalkingRoutesResult | null>(
    null,
  );
  const [walkingSpeedMs, setWalkingSpeedMs] = useState<number>(1.4);

  const navAnnouncedKeysRef = useRef<Set<string>>(new Set());
  const navOffRouteSinceRef = useRef<number | null>(null);
  const routeCoordsRef = useRef<RouteCoord[]>(routeCoords);
  routeCoordsRef.current = routeCoords;
  const routeStepsRef = useRef<RouteStep[]>(routeSteps);
  routeStepsRef.current = routeSteps;
  const selectedModeRef = useRef<TransportMode>(selectedMode);
  selectedModeRef.current = selectedMode;
  const voiceNavEnabledRef = useRef<boolean>(voiceNavEnabled);
  voiceNavEnabledRef.current = voiceNavEnabled;
  const navLanguageRef = useRef<AppLanguage>(navLanguage);
  navLanguageRef.current = navLanguage;

  const travelTimes: MultiModalTravelTimes =
    calculateTravelTimes(routeDistanceMeters);

  const handleSelectStrategy = (strategy: RouteStrategy) => {
    setSelectedStrategy(strategy);
    if (dualRoutes) {
      const active =
        strategy === 'safest' ? dualRoutes.mainRoad : dualRoutes.shortcut;
      setRouteCoords(active.coordinates);
      setRouteSteps(active.steps || dualRoutes.safestRoute?.steps || []);
      setRouteDistanceMeters(active.distanceMeters);
      setRouteDurationSeconds(active.durationSeconds);
    }
  };

  const handleClearRoute = () => {
    routeSeqRef.current++;
    searchSeqRef.current++;
    pinGeocodeSeqRef.current++;
    setIsCalculatingRoute(false);
    setIsSearching(false);
    setDestPos(null);
    setDualRoutes(null);
    setRouteCoords([]);
    setRouteSteps([]);
    setRouteDistanceMeters(0);
    setRouteDurationSeconds(0);
    setSearchQuery('');
    setSearchResults([]);
    setVoiceNavTip(null);
    navAnnouncedKeysRef.current = new Set();
    navOffRouteSinceRef.current = null;
  };

  // Active Journey state synced with persistent Zustand store
  const {
    isActive,
    journeyId,
    destination: storedDestination,
    routeCoords: storedRouteCoords,
    routeDistanceMeters: storedRouteDistanceMeters,
    routeDurationSeconds: storedRouteDurationSeconds,
    secondsRemaining,
    isDeviated,
    deviationCountdown,
    startSession,
    updateSecondsRemaining,
    setDeviation,
    stopSession,
    hydrateSession,
  } = useJourneyStore();

  useEffect(() => {
    if (isActive) return;
    const hasNewHandoff =
      initialHandoffSeq > 0 &&
      initialHandoffSeq !== lastConsumedHandoffRef.current;
    if (!hasNewHandoff && !initialDestination && !initialMode) return;
    if (initialHandoffSeq > 0 && !hasNewHandoff) return;

    if (initialDestination) {
      suppressNextSearchRef.current = true;
      searchSeqRef.current++;
      setIsSearching(false);
      setSearchQuery('');
      setSearchResults([]);
      setDualRoutes(null);
      setDestPos(initialDestination);
      if (mapRef.current) {
        mapRef.current.recenter(
          initialDestination.latitude,
          initialDestination.longitude,
          15,
        );
      }
    }
    if (initialMode) {
      setSelectedMode(initialMode);
    }
    if (initialHandoffSeq > 0) {
      lastConsumedHandoffRef.current = initialHandoffSeq;
    }
    onConsumeInitialParams?.();
  }, [
    initialDestination,
    initialMode,
    initialHandoffSeq,
    isActive,
    onConsumeInitialParams,
  ]);

  const [showArrivalModal, setShowArrivalModal] = useState(false);
  const [showPreWalkModal, setShowPreWalkModal] = useState(false);
  const [availableGuardians, setAvailableGuardians] = useState<any[]>([]);
  const [selectedGuardianIds, setSelectedGuardianIds] = useState<
    (string | number)[]
  >([]);
  const [isStartingWalk, setIsStartingWalk] = useState(false);
  const [walkWithMeMode, setWalkWithMeMode] = useState(false);
  const [walkWithMeMinutes, setWalkWithMeMinutes] = useState(15);
  const [batteryWarningPrompt, setBatteryWarningPrompt] = useState<{
    level: number;
    secondsLeft: number;
  } | null>(null);
  const reportedBatteryThresholdsRef = useRef<Set<number>>(new Set());
  const [isBatteryUnrestricted, setIsBatteryUnrestricted] = useState(true);
  const [dismissedBatteryBanner, setDismissedBatteryBanner] = useState(false);
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const deviationSnoozedUntilRef = useRef<number>(0);
  const userPosRef = useRef<LocationCoordinates>(userPos);
  userPosRef.current = userPos;
  const isDeviatedRef = useRef<boolean>(isDeviated);
  isDeviatedRef.current = isDeviated;
  const journeyIdRef = useRef<string | number | null>(journeyId);
  journeyIdRef.current = journeyId;
  const deviationEscalatingRef = useRef<boolean>(false);
  const isFocusedRef = useRef<boolean>(isFocused);
  isFocusedRef.current = isFocused;
  const lastGeohashUpdateRef = useRef<number>(0);
  const routeSeqRef = useRef<number>(0);
  const searchSeqRef = useRef<number>(0);
  const batteryCheckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const journeyActionInFlightRef = useRef<boolean>(false);
  const hadDeviationRef = useRef<boolean>(false);

  useEffect(() => {
    if (isDeviated) {
      hadDeviationRef.current = true;
    }
  }, [isDeviated]);

  useEffect(() => {
    if (!isActive) {
      hadDeviationRef.current = false;
    }
  }, [isActive]);

  useEffect(() => {
    return () => {
      if (batteryCheckTimerRef.current) {
        clearTimeout(batteryCheckTimerRef.current);
        batteryCheckTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    BatteryOptimizationService.isIgnoringBatteryOptimizations().then(
      unrestricted => {
        setIsBatteryUnrestricted(unrestricted);
      },
    );
    BatteryOptimizationService.getDeviceInfo().then(info => {
      setDeviceInfo(info);
    });
  }, []);

  const handleFixBatteryOptimization = async () => {
    const success =
      await BatteryOptimizationService.requestIgnoreBatteryOptimizations();
    if (success) {
      if (batteryCheckTimerRef.current) {
        clearTimeout(batteryCheckTimerRef.current);
      }
      batteryCheckTimerRef.current = setTimeout(async () => {
        batteryCheckTimerRef.current = null;
        const unrestricted =
          await BatteryOptimizationService.isIgnoringBatteryOptimizations();
        setIsBatteryUnrestricted(unrestricted);
      }, 1500);
    } else {
      Alert.alert(
        'Background Power Settings',
        `To prevent ${deviceInfo?.brand ? deviceInfo.brand.toUpperCase() : 'your device'} from interrupting Safe Walk GPS tracking and emergency audio when your screen is locked, please allow SAFORA to run unrestricted.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Open Settings',
            onPress: async () => {
              await BatteryOptimizationService.openManufacturerPowerSettings();
            },
          },
        ],
      );
    }
  };

  // Hydrate persistent walk session on mount
  useEffect(() => {
    hydrateSession();
  }, []);

  // Restore destination, polyline, mode, and HUD metrics when an active walk is hydrated after restart
  useEffect(() => {
    if (!isActive) return;
    const storedMode = useJourneyStore.getState().mode;
    if (storedMode && storedMode !== selectedMode) {
      setSelectedMode(storedMode);
    }
    if (storedDestination && !destPos) {
      setDestPos(storedDestination);
    }
    if (storedRouteCoords.length > 0 && routeCoords.length === 0) {
      setRouteCoords(storedRouteCoords);
    }
    if (storedRouteDistanceMeters > 0 && routeDistanceMeters === 0) {
      setRouteDistanceMeters(storedRouteDistanceMeters);
    }
    if (storedRouteDurationSeconds > 0 && routeDurationSeconds === 0) {
      setRouteDurationSeconds(storedRouteDurationSeconds);
    }
  }, [
    isActive,
    storedDestination,
    storedRouteCoords,
    storedRouteDistanceMeters,
    storedRouteDurationSeconds,
  ]);

  // Initialize live position and retry on focus if still on default fallback
  const hasCenteredLiveRef = useRef<boolean>(false);
  useEffect(() => {
    let cancelled = false;
    let stopWatch: (() => void) | null = null;

    getCurrentCoordinates().then(c => {
      if (cancelled) return;
      setUserPos(c);
      if (c.isLive && !hasCenteredLiveRef.current && !destPos) {
        hasCenteredLiveRef.current = true;
        mapRef.current?.recenter(c.latitude, c.longitude, 15);
      } else if (!c.isLive && isFocused) {
        hasLocationPermission().then(granted => {
          if (!granted || cancelled) return;
          stopWatch = watchUserLocation(livePos => {
            if (cancelled) return;
            setUserPos(livePos);
            if (!hasCenteredLiveRef.current && !destPos) {
              hasCenteredLiveRef.current = true;
              mapRef.current?.recenter(livePos.latitude, livePos.longitude, 15);
            }
            if (stopWatch) {
              stopWatch();
              stopWatch = null;
            }
          });
        });
      }
    });

    return () => {
      cancelled = true;
      if (stopWatch) {
        stopWatch();
        stopWatch = null;
      }
    };
  }, [isFocused, userPos.isLive]);

  // Keep voice direction language synced with saved preference
  useEffect(() => {
    setNavLanguage(appLanguage);
  }, [appLanguage]);

  useEffect(() => {
    if (!isFocused) return;
    AsyncStorage.getItem('@safora_pref_language')
      .then(val => {
        if (val === 'hi' || val === 'en') setNavLanguage(val);
      })
      .catch(() => {});
  }, [isFocused]);

  // Reset voice default per transport mode while idle (walk defaults OFF per safety rule)
  useEffect(() => {
    if (!isActive) {
      const defaults = getDefaultNavPrefs(selectedMode);
      setVoiceNavEnabled(defaults.voiceEnabled);
      setVoiceNavTip(null);
    }
  }, [selectedMode, isActive]);

  // Stop speech cleanly when walk ends or screen unmounts
  useEffect(() => {
    if (!isActive) {
      navAnnouncedKeysRef.current = new Set();
      navOffRouteSinceRef.current = null;
      setVoiceNavTip(null);
      stopSpeaking().catch(() => {});
    }
  }, [isActive]);

  useEffect(() => {
    return () => {
      stopSpeaking().catch(() => {});
    };
  }, []);

  const handleToggleVoiceNav = async () => {
    if (voiceNavEnabled) {
      setVoiceNavEnabled(false);
      setVoiceNavTip(null);
      await stopSpeaking();
      return;
    }

    const mode = selectedModeRef.current;
    const basePrefs = getDefaultNavPrefs(mode);
    const headphones = await isHeadphonesConnected();
    setVoiceNavEnabled(true);

    if (basePrefs.earphoneOnly && !headphones) {
      setVoiceNavTip(t('safe_walk_earphone_tip'));
      return;
    }

    setVoiceNavTip(null);
    const steps = routeStepsRef.current;
    if (steps.length > 0) {
      const firstStep = steps[0];
      const phrase = formatVoiceInstruction(
        firstStep,
        firstStep.distanceM ?? 0,
        navLanguageRef.current,
      );
      if (phrase) {
        speakDirection(phrase, navLanguageRef.current).catch(() => {});
      }
    }
  };

  // Live GPS tracking when Safe Walk escort is active
  useEffect(() => {
    if (!isActive) return;
    const unsub = watchUserLocation(updatedCoords => {
      setUserPos(prev => ({
        ...prev,
        latitude: updatedCoords.latitude,
        longitude: updatedCoords.longitude,
        accuracy: updatedCoords.accuracy,
        speed: updatedCoords.speed,
        isLive: true,
      }));

      if (
        !isGuest &&
        updatedCoords.isLive &&
        Date.now() - lastGeohashUpdateRef.current > 30_000
      ) {
        lastGeohashUpdateRef.current = Date.now();
        notificationService
          .updateHazardGeohash(updatedCoords.latitude, updatedCoords.longitude)
          .catch(() => {});
      }

      if (
        typeof updatedCoords.speed === 'number' &&
        Number.isFinite(updatedCoords.speed) &&
        updatedCoords.speed >= 0.3 &&
        updatedCoords.speed <= 4.5
      ) {
        setWalkingSpeedMs(updatedCoords.speed);
      }

      // Live turn-by-turn voice & haptic evaluation (M5)
      const activeSteps = routeStepsRef.current;
      const activePolyline = routeCoordsRef.current;
      if (activeSteps.length > 0 && activePolyline.length > 0) {
        const mode = selectedModeRef.current;
        const basePrefs = getDefaultNavPrefs(mode);
        const wantsVoice = voiceNavEnabledRef.current;
        isHeadphonesConnected()
          .then(headphones => {
            if (wantsVoice && basePrefs.earphoneOnly && headphones) {
              setVoiceNavTip(null);
            }
            const tick = evaluateNavigationTick({
              position: {
                latitude: updatedCoords.latitude,
                longitude: updatedCoords.longitude,
              },
              polyline: activePolyline,
              steps: activeSteps,
              mode,
              nowMs: Date.now(),
              prevOffRouteSinceMs: navOffRouteSinceRef.current,
              announcedKeys: navAnnouncedKeysRef.current,
              prefs: { ...basePrefs, voiceEnabled: wantsVoice },
              headphonesConnected: headphones,
            });
            navAnnouncedKeysRef.current = tick.announcedKeys;
            navOffRouteSinceRef.current = tick.offRouteSinceMs;

            const targetStep = tick.nextStep ?? tick.currentStep;
            if (tick.shouldAnnounce && targetStep) {
              const phrase = formatVoiceInstruction(
                targetStep,
                tick.distanceToNextTurnM,
                navLanguageRef.current,
              );
              if (phrase) {
                speakDirection(phrase, navLanguageRef.current).catch(() => {});
              }
            }
            if (tick.hapticPattern) {
              try {
                Vibration.vibrate(tick.hapticPattern, false);
              } catch {}
            }
          })
          .catch(() => {});
      }

      // Stream live coordinates to backend during active walk
      const activeJourneyId = journeyIdRef.current;
      if (activeJourneyId) {
        if (Platform.OS === 'android' && NativeModules.SafeWalkService) {
          NativeModules.SafeWalkService.updateLocation(
            updatedCoords.latitude,
            updatedCoords.longitude,
          ).catch(() => {});
        }

        JourneyService.updateLocation(activeJourneyId, {
          latitude: updatedCoords.latitude,
          longitude: updatedCoords.longitude,
        })
          .then(res => {
            if (journeyIdRef.current !== activeJourneyId) return;
            if (
              res &&
              res.isDeviated &&
              !isDeviatedRef.current &&
              Date.now() > deviationSnoozedUntilRef.current
            ) {
              triggerDeviationPrompt(
                'Corridor Deviation Detected',
                'You have moved away from the planned safe pedestrian route.',
              );
            }
          })
          .catch(() => {});
      }
    });
    return () => unsub();
  }, [isActive]);

  // Handle hardware back press inside SafeWalkScreen (only when tab is focused)
  useEffect(() => {
    if (!isFocused) return;
    const onBackPress = () => {
      if (searchResults.length > 0 || searchQuery.length > 0) {
        searchSeqRef.current++;
        setIsSearching(false);
        setSearchResults([]);
        setSearchQuery('');
        return true;
      }
      return false; // Bubble up to MainTabNavigator
    };

    const backSub = BackHandler.addEventListener(
      'hardwareBackPress',
      onBackPress,
    );
    return () => backSub.remove();
  }, [isFocused, searchResults, searchQuery]);

  const recenterMap = async () => {
    const c = await getCurrentCoordinates();
    setUserPos(c);
    if (mapRef.current) {
      mapRef.current.recenter(c.latitude, c.longitude, 16);
    }
  };

  // Update street route when destination or mode changes (skip during active walk to prevent map jerking)
  useEffect(() => {
    if (userPos && destPos && !isActive) {
      updateStreetRoute();
    } else if (!destPos && !isActive) {
      routeSeqRef.current++;
      setIsCalculatingRoute(false);
      setRouteCoords([]);
      setRouteDistanceMeters(0);
      setRouteDurationSeconds(0);
    }
  }, [destPos?.latitude, destPos?.longitude, selectedMode, isActive]);

  const updateStreetRoute = async () => {
    if (!destPos) return;
    const mySeq = ++routeSeqRef.current;
    const origin = userPosRef.current;
    setIsCalculatingRoute(true);
    try {
      const paths = await fetchWalkingPaths(
        { latitude: origin.latitude, longitude: origin.longitude },
        { latitude: destPos.latitude, longitude: destPos.longitude },
        selectedMode,
      );
      if (mySeq !== routeSeqRef.current) return;
      setDualRoutes(paths);
      const active =
        selectedStrategy === 'safest' ? paths.mainRoad : paths.shortcut;
      setRouteCoords(active.coordinates);
      setRouteSteps(active.steps || paths.safestRoute?.steps || []);
      setRouteDistanceMeters(active.distanceMeters);
      setRouteDurationSeconds(active.durationSeconds);
    } catch {
      if (mySeq === routeSeqRef.current) {
        Alert.alert(
          'Route Unavailable',
          `Could not calculate a ${selectedMode} route right now. Please check your internet connection.`,
        );
      }
    } finally {
      if (mySeq === routeSeqRef.current) {
        setIsCalculatingRoute(false);
      }
    }
  };

  // Search input debouncer with AbortController cancellation
  useEffect(() => {
    if (suppressNextSearchRef.current) {
      suppressNextSearchRef.current = false;
      return;
    }
    if (!searchQuery.trim() || searchQuery.length < 2) {
      searchSeqRef.current++;
      setIsSearching(false);
      setSearchResults([]);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const mySeq = ++searchSeqRef.current;
      setIsSearching(true);
      try {
        const results = await searchPlaces(
          searchQuery,
          {
            latitude: userPos.latitude,
            longitude: userPos.longitude,
          },
          controller.signal,
        );
        if (mySeq === searchSeqRef.current && !controller.signal.aborted) {
          setSearchResults(results);
        }
      } finally {
        if (mySeq === searchSeqRef.current && !controller.signal.aborted) {
          setIsSearching(false);
        }
      }
    }, 280);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, userPos.latitude, userPos.longitude]);

  // TRK-10: Monitor battery thresholds (15% / 10% / 5%) during active walks
  useEffect(() => {
    if (!isActive || !journeyId) {
      reportedBatteryThresholdsRef.current = new Set();
      setBatteryWarningPrompt(null);
      return;
    }
    const checkBattery = async () => {
      try {
        const raw = await getBatteryLevel();
        if (typeof raw !== 'number' || Number.isNaN(raw) || raw < 0) return;
        const pct = Math.round(raw * 100);
        const threshold = [5, 10, 15].find(
          t => pct <= t && !reportedBatteryThresholdsRef.current.has(t),
        );
        if (threshold !== undefined) {
          reportedBatteryThresholdsRef.current.add(threshold);
          setBatteryWarningPrompt({ level: pct, secondsLeft: 30 });
        }
      } catch {
        // Simulator or unavailable
      }
    };
    checkBattery();
    const timer = setInterval(checkBattery, 60_000);
    return () => clearInterval(timer);
  }, [isActive, journeyId]);

  useEffect(() => {
    if (!batteryWarningPrompt) return;
    if (batteryWarningPrompt.secondsLeft <= 0) {
      const level = batteryWarningPrompt.level;
      setBatteryWarningPrompt(null);
      if (journeyIdRef.current) {
        const p = userPosRef.current;
        JourneyService.reportBatteryWarning(journeyIdRef.current, {
          batteryLevel: level,
          cancelled: false,
          latitude: p.latitude,
          longitude: p.longitude,
        }).catch(() => {});
      }
      return;
    }
    const t = setTimeout(() => {
      setBatteryWarningPrompt(prev =>
        prev ? { ...prev, secondsLeft: prev.secondsLeft - 1 } : null,
      );
    }, 1000);
    return () => clearTimeout(t);
  }, [batteryWarningPrompt]);

  // Active Countdown Timer — driven by wall-clock endsAtMs deadline so backgrounding never drifts
  useEffect(() => {
    if (!isActive) return;

    const timer = setInterval(() => {
      const state = useJourneyStore.getState();
      if (!state.isActive) return;

      const remaining =
        state.endsAtMs != null
          ? Math.max(0, Math.ceil((state.endsAtMs - Date.now()) / 1000))
          : Math.max(0, state.secondsRemaining - 1);

      if (remaining !== state.secondsRemaining) {
        state.updateSecondsRemaining(remaining);
      }

      if (
        remaining <= 0 &&
        !state.isDeviated &&
        Date.now() > deviationSnoozedUntilRef.current
      ) {
        triggerDeviationPrompt(
          `${getJourneyLabel(useJourneyStore.getState().mode || selectedMode)} Timer Expired`,
          'You have not arrived within the estimated time window.',
        );
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [isActive]);

  // 60-second Auto-Escalation Timer on Corridor Deviation (uses wall-clock deadline)
  useEffect(() => {
    if (!isDeviated) {
      deviationEscalatingRef.current = false;
      return;
    }

    const interval = setInterval(() => {
      const currentState = useJourneyStore.getState();
      if (
        !currentState.isDeviated ||
        currentState.deviationCountdown === null
      ) {
        return;
      }

      const deadline = currentState.deviationDeadlineMs;
      const secsLeft =
        deadline != null
          ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
          : Math.max(0, currentState.deviationCountdown - 1);

      if (secsLeft > 0) {
        if (secsLeft !== currentState.deviationCountdown) {
          currentState.setDeviation(
            true,
            secsLeft,
            deadline ?? Date.now() + secsLeft * 1000,
          );
        }
        return;
      }

      // Countdown reached 0: guard against double-escalation
      if (deviationEscalatingRef.current) return;
      deviationEscalatingRef.current = true;
      currentState.setDeviation(false, null, null);
      AsyncStorage.getItem('@safora_pref_haptic_sos')
        .then(h => {
          if (h !== 'false') Vibration.vibrate([0, 1000, 500, 1000]);
        })
        .catch(() => Vibration.vibrate([0, 1000, 500, 1000]));

      const latestPos = userPosRef.current;
      const latestJourneyId = journeyIdRef.current;

      AsyncStorage.getItem('@safora_pref_loud_siren')
        .catch(() => null)
        .then(pref => {
          const isLoudSiren = pref === 'true';
          useJourneyStore.getState().setGuardianAlertDispatched(true);
          if (isLoudSiren) {
            SirenService.startSiren().catch(() => {});
          } else {
            // Skip mic recording while loud siren is active (matches HomeScreen)
            AudioRecorderService.startRecording().catch(() => {});
          }

          return SosService.triggerSOS({
            latitude: latestPos.latitude,
            longitude: latestPos.longitude,
            accuracy: latestPos.accuracy || 5,
            journey_id: latestJourneyId,
            journeyId: latestJourneyId,
          }).then(res => {
            Alert.alert(
              'Auto-Escalation: Emergency SOS Dispatched',
              `No response received within 60 seconds of route deviation. Emergency alerts transmitted to ${res.contactsNotified} emergency contacts with live GPS coordinates (${latestPos.latitude.toFixed(4)}, ${latestPos.longitude.toFixed(4)}).\n\n${isLoudSiren ? 'Loud emergency siren active.' : '30s ambient audio evidence is recording.'}`,
            );

            if (!isLoudSiren && res?.alert?.id) {
              AudioRecorderService.setAlertId(res.alert.id);
            }
          });
        })
        .catch(() => {
          Alert.alert(
            'Emergency Dispatch Offline',
            `60s deviation window expired. Network unreachable.\n\nCoordinates: ${latestPos.latitude.toFixed(4)}, ${latestPos.longitude.toFixed(4)}\n\nLaunch emergency dialer or carrier SMS now?`,
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Call 112',
                style: 'destructive',
                onPress: () => Linking.openURL('tel:112'),
              },
              {
                text: 'Send SMS',
                onPress: () => {
                  const mapsLink = `https://maps.google.com/?q=${latestPos.latitude.toFixed(5)},${latestPos.longitude.toFixed(5)}`;
                  const body = encodeURIComponent(
                    `EMERGENCY SOS! I need immediate help. My live GPS coordinates: ${mapsLink} - Sent via SAFORA Safe Walk`,
                  );
                  Linking.openURL(`sms:?body=${body}`).catch(() => {});
                },
              },
            ],
          );
        });
    }, 1000);

    return () => clearInterval(interval);
  }, [isDeviated]);

  const handleSelectPlace = (place: PlaceSearchResult) => {
    saveRecentSearch(place).catch(() => {});
    searchSeqRef.current++;
    suppressNextSearchRef.current = true;
    Keyboard.dismiss();
    setIsSearching(false);
    pinGeocodeSeqRef.current++;
    setDestPos({
      latitude: place.latitude,
      longitude: place.longitude,
      name: place.name,
    });
    setSearchQuery(place.name);
    setSearchResults([]);
    if (mapRef.current) {
      mapRef.current.recenter(place.latitude, place.longitude, 15);
    }
  };

  const handleSubmitSearch = async () => {
    if (searchResults.length > 0) {
      handleSelectPlace(searchResults[0]);
    } else if (searchQuery.trim().length >= 2) {
      const mySeq = ++searchSeqRef.current;
      setIsSearching(true);
      try {
        const results = await searchPlaces(searchQuery.trim(), {
          latitude: userPos.latitude,
          longitude: userPos.longitude,
        });
        if (mySeq === searchSeqRef.current && results.length > 0) {
          handleSelectPlace(results[0]);
        }
      } catch (err) {
        console.warn('[SafeWalkScreen] Search submit error:', err);
      } finally {
        if (mySeq === searchSeqRef.current) {
          setIsSearching(false);
        }
      }
    }
  };

  const handleInitiateWalk = async () => {
    if (isGuest) {
      Alert.alert(
        `Account Required for ${getJourneyLabel(selectedMode)}`,
        'Virtual escort and emergency guardian tracking require a registered account with emergency contacts. Would you like to sign in or register?',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Sign In / Switch Account',
            onPress: () => {
              if (navigationRef.isReady()) {
                navigationRef.navigate('AccountSelect');
              }
            },
          },
        ],
      );
      return;
    }

    // Android Battery Optimization Check
    if (Platform.OS === 'android') {
      try {
        const batPrompted = await AsyncStorage.getItem(
          '@safora_battery_optimization_prompted',
        );
        if (batPrompted !== 'true') {
          Alert.alert(
            'Ensure Reliable Background GPS',
            'To prevent phone battery savers (Samsung, Xiaomi, OnePlus) from interrupting live escort GPS when your screen is locked, please allow SAFORA in unrestricted battery settings.',
            [
              {
                text: 'Later',
                style: 'cancel',
                onPress: async () => {
                  await AsyncStorage.setItem(
                    '@safora_battery_optimization_prompted',
                    'true',
                  );
                  continueInitiateWalk();
                },
              },
              {
                text: 'Open Battery Settings',
                onPress: async () => {
                  await AsyncStorage.setItem(
                    '@safora_battery_optimization_prompted',
                    'true',
                  );
                  Linking.sendIntent(
                    'android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS',
                  ).catch(() => {
                    Linking.openSettings().catch(() => {});
                  });
                  continueInitiateWalk();
                },
              },
            ],
          );
          return;
        }
      } catch {}
    }

    await continueInitiateWalk();
  };

  const continueInitiateWalk = async () => {
    try {
      const contacts = await SosService.getContacts();
      const valid = contacts.filter(
        c =>
          !String(c.id).startsWith('police-') &&
          !String(c.id).startsWith('ambulance-'),
      );
      setAvailableGuardians(valid);
      const initialIds = valid
        .filter(c => {
          const gid = Number(c.guardianUserId);
          return (
            c.status === 'accepted' && Number.isSafeInteger(gid) && gid > 0
          );
        })
        .map(c => Number(c.guardianUserId));
      setSelectedGuardianIds(initialIds);
      setShowPreWalkModal(true);
    } catch {
      Alert.alert(
        'Could Not Load Guardians',
        'Unable to fetch your trusted contacts right now. Please check your connection and try again, or continue without live guardian alerts.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Start Anyway',
            onPress: () => executeStartWalk(undefined),
          },
        ],
      );
    }
  };

  const toggleGuardianSelection = (id: string | number) => {
    setSelectedGuardianIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id],
    );
  };

  const executeStartWalk = async (guardianIds?: (string | number)[]) => {
    if (!destPos && !walkWithMeMode) return;
    setIsStartingWalk(true);
    const etaMins = walkWithMeMode
      ? Math.min(30, Math.max(5, walkWithMeMinutes))
      : Math.ceil(routeDurationSeconds / 60) || 10;
    const effectiveDest =
      destPos ||
      (walkWithMeMode
        ? {
            latitude: userPos.latitude,
            longitude: userPos.longitude,
            name: `Walk With Me (${etaMins}m)`,
          }
        : null);
    if (!effectiveDest) {
      setIsStartingWalk(false);
      return;
    }
    try {
      // Refresh current coordinates before journey creation so origin is accurate
      let startCoords = userPos;
      try {
        const fresh = await getCurrentCoordinates();
        if (fresh && fresh.isLive) {
          startCoords = fresh;
          setUserPos(fresh);
        }
      } catch {}

      // 60-second initial departure grace period for satellite lock & building exit
      deviationSnoozedUntilRef.current = Date.now() + 60 * 1000;

      const acceptedGuardianIdSet = new Set(
        availableGuardians
          .filter(c => {
            const gid = Number(c.guardianUserId);
            return (
              c.status === 'accepted' && Number.isSafeInteger(gid) && gid > 0
            );
          })
          .map(c => Number(c.guardianUserId)),
      );
      const linkedGuardianIds = Array.isArray(guardianIds)
        ? guardianIds
            .map(id => Number(id))
            .filter(
              id =>
                Number.isSafeInteger(id) &&
                id > 0 &&
                acceptedGuardianIdSet.has(id),
            )
        : undefined;
      const plannedRoute = walkWithMeMode
        ? []
        : downsampleRouteCoords(routeCoords);
      const journey = await JourneyService.startJourney({
        origin: {
          latitude: startCoords.latitude,
          longitude: startCoords.longitude,
        },
        destination:
          walkWithMeMode && !destPos
            ? null
            : {
                latitude: effectiveDest.latitude,
                longitude: effectiveDest.longitude,
              },
        planned_route: plannedRoute.length >= 2 ? plannedRoute : undefined,
        expected_duration_minutes: etaMins,
        trusted_contact_ids: linkedGuardianIds,
        type: walkWithMeMode ? 'walk_with_me' : 'safe_walk',
        mode: selectedMode,
      });

      joinJourneyRoom(journey.id);

      // Start native foreground service with fresh Keychain token
      if (Platform.OS === 'android' && NativeModules.SafeWalkService) {
        const freshToken =
          (await getAccessToken().catch(() => null)) || token || '';
        if (NativeModules.SafeWalkService.startWithDetailsAndMode) {
          NativeModules.SafeWalkService.startWithDetailsAndMode(
            String(journey.id),
            effectiveDest.latitude,
            effectiveDest.longitude,
            effectiveDest.name,
            routeDistanceMeters || 0,
            freshToken,
            selectedMode,
          ).catch(() => {});
        } else if (NativeModules.SafeWalkService.startWithDetails) {
          NativeModules.SafeWalkService.startWithDetails(
            String(journey.id),
            effectiveDest.latitude,
            effectiveDest.longitude,
            effectiveDest.name,
            routeDistanceMeters || 0,
            freshToken,
          ).catch(() => {});
        } else {
          NativeModules.SafeWalkService.start(
            String(journey.id),
            effectiveDest.latitude,
            effectiveDest.longitude,
            freshToken,
          ).catch(() => {});
        }
      }

      startSession({
        journeyId: journey.id,
        mode: selectedMode,
        destination: effectiveDest,
        routeCoords: walkWithMeMode && !destPos ? [] : routeCoords,
        distanceMeters: walkWithMeMode && !destPos ? 0 : routeDistanceMeters,
        durationSeconds: etaMins * 60,
        selectedGuardianIds: guardianIds,
      });

      setShowPreWalkModal(false);

      const journeyLabel = getJourneyLabel(selectedMode);
      Alert.alert(
        walkWithMeMode ? 'Walk With Me Activated' : `${journeyLabel} Activated`,
        walkWithMeMode
          ? `Live guardian sharing active for ${etaMins} mins. No destination required.`
          : `Virtual guardian active along road route to ${effectiveDest.name}.\nEstimated trip: ${formatDistance(routeDistanceMeters)} (${etaMins} mins).`,
      );
    } catch {
      const journeyLabel = getJourneyLabel(selectedMode);
      Alert.alert(
        `${journeyLabel} Failed`,
        `Couldn't start ${journeyLabel} — no guardian monitoring. Check your connection and try again.`,
      );
    } finally {
      setIsStartingWalk(false);
    }
  };

  const handleCompleteWalk = async () => {
    if (journeyActionInFlightRef.current) return;
    journeyActionInFlightRef.current = true;
    try {
      stopSpeaking().catch(() => {});
      if (!useJourneyStore.getState().guardianAlertDispatched) {
        AudioRecorderService.stopSilent().catch(() => {});
        SirenService.stopSiren().catch(() => {});
      }
      setVoiceNavTip(null);
      let serverSyncFailed = false;
      if (journeyId) {
        leaveJourneyRoom(journeyId);
        try {
          await JourneyService.completeJourney(journeyId);
        } catch (err) {
          serverSyncFailed = true;
          console.warn(
            '[SafeWalkScreen] Failed to complete journey on server:',
            err,
          );
        }
      }
      if (Platform.OS === 'android' && NativeModules.SafeWalkService) {
        NativeModules.SafeWalkService.stop().catch(() => {});
      }
      deviationSnoozedUntilRef.current = 0;
      stopSession();
      triggerHapticPattern('arrival');
      let showArrivalPref = true;
      try {
        const pref = await AsyncStorage.getItem(
          '@safora_pref_reached_notification',
        );
        if (pref === 'false') {
          showArrivalPref = false;
        }
      } catch {}
      if (showArrivalPref) {
        setShowArrivalModal(true);
      } else {
        handleClearRoute();
      }
      if (serverSyncFailed) {
        Alert.alert(
          'Sync Notice',
          `Your ${getJourneyLabel(selectedMode).toLowerCase()} ended locally, but the server could not be reached to close the session. Please notify your guardians if needed.`,
        );
      }
    } finally {
      journeyActionInFlightRef.current = false;
    }
  };

  const handleShareTrackingLink = async () => {
    const activeId = journeyIdRef.current;
    if (!activeId || sharingLinkRef.current) return;
    sharingLinkRef.current = true;
    setIsSharingLink(true);
    try {
      const res = await apiClient.post(`/journeys/${activeId}/tracking-links`, {
        expiresInHours: 4,
      });
      if (
        !useJourneyStore.getState().isActive ||
        journeyIdRef.current !== activeId
      ) {
        return;
      }
      const shareUrl = res.data?.shareUrl;
      if (!shareUrl) {
        Alert.alert('Could not create link', 'Please try again.');
        return;
      }
      await Share.share(
        Platform.OS === 'ios'
          ? {
              message: 'Track my live Safora Safe Journey (expires in 4h):',
              url: shareUrl,
            }
          : {
              message: `Track my live Safora Safe Journey (expires in 4h): ${shareUrl}`,
            },
      );
    } catch (err: any) {
      Alert.alert(
        'Could not create link',
        err?.response?.data?.message || 'Check your connection and try again.',
      );
    } finally {
      sharingLinkRef.current = false;
      setIsSharingLink(false);
    }
  };

  const handleCancelWalk = () => {
    if (journeyActionInFlightRef.current) return;
    const journeyLabel = getJourneyLabel(
      useJourneyStore.getState().mode || selectedMode,
    );
    Alert.alert(
      `Cancel ${journeyLabel}?`,
      `Are you sure you want to stop this ${journeyLabel.toLowerCase()} session? Your guardians will be notified that the trip has ended.`,
      [
        { text: 'Keep Going', style: 'cancel' },
        {
          text: 'Yes, Stop Trip',
          style: 'destructive',
          onPress: async () => {
            if (journeyActionInFlightRef.current) return;
            journeyActionInFlightRef.current = true;
            try {
              stopSpeaking().catch(() => {});
              if (!useJourneyStore.getState().guardianAlertDispatched) {
                AudioRecorderService.stopSilent().catch(() => {});
                SirenService.stopSiren().catch(() => {});
              }
              setVoiceNavTip(null);
              const jId = journeyId;
              let serverSyncFailed = false;
              if (jId) {
                leaveJourneyRoom(jId);
                try {
                  await JourneyService.cancelJourney(jId);
                } catch (err) {
                  serverSyncFailed = true;
                  console.warn(
                    '[SafeWalkScreen] Failed to cancel journey on server:',
                    err,
                  );
                }
              }
              if (Platform.OS === 'android' && NativeModules.SafeWalkService) {
                NativeModules.SafeWalkService.stop().catch(() => {});
              }
              deviationSnoozedUntilRef.current = 0;
              stopSession();
              handleClearRoute();
              setShowPreWalkModal(false);
              if (serverSyncFailed) {
                Alert.alert(
                  'Sync Notice',
                  `Your ${journeyLabel.toLowerCase()} stopped locally, but the server could not be reached to cancel the session. Please notify your guardians if needed.`,
                );
              }
            } finally {
              journeyActionInFlightRef.current = false;
            }
          },
        },
      ],
    );
  };

  const shareArrivalWhatsApp = () => {
    const destination = destPos?.name || 'my destination';
    const text = encodeURIComponent(
      `Hey! I have reached ${destination} safely. My SAFORA Safe Walk companion escort session is completed.`,
    );
    Linking.openURL(`whatsapp://send?text=${text}`).catch(() => {
      Linking.openURL(`sms:?body=${text}`).catch(() => {
        Alert.alert(
          'Arrival Notification',
          'Could not launch messaging client. Please verify WhatsApp or SMS app is installed.',
        );
      });
    });
    setShowArrivalModal(false);
    handleClearRoute();
  };

  const handleDisarmDeviation = () => {
    // Snooze corridor deviation alerts for 3 minutes upon confirming safe
    deviationSnoozedUntilRef.current = Date.now() + 3 * 60 * 1000;
    setDeviation(false, null);
    SirenService.stopSiren().catch(() => {});
    if (journeyId) {
      JourneyService.confirmSafe(journeyId);
    }
    Alert.alert(
      'Route Safe',
      'Corridor deviation alert disarmed. Snoozed for 3 minutes.',
      [
        { text: 'OK' },
        {
          text: 'Reroute From Here',
          onPress: () => {
            if (destPos) {
              updateStreetRoute();
            }
          },
        },
      ],
    );
  };

  const handleEscalateDeviation = async () => {
    setDeviation(false, null, null);
    try {
      const h = await AsyncStorage.getItem('@safora_pref_haptic_sos');
      if (h !== 'false') Vibration.vibrate([0, 800, 300, 800]);
    } catch {
      Vibration.vibrate([0, 800, 300, 800]);
    }

    let isLoudSiren = false;
    try {
      isLoudSiren =
        (await AsyncStorage.getItem('@safora_pref_loud_siren')) === 'true';
    } catch {}

    useJourneyStore.getState().setGuardianAlertDispatched(true);
    if (isLoudSiren) {
      SirenService.startSiren().catch(() => {});
    } else {
      // Skip mic recording while loud siren is active (matches HomeScreen)
      AudioRecorderService.startRecording().catch(() => {});
    }

    try {
      const res = await SosService.triggerSOS({
        latitude: userPos.latitude,
        longitude: userPos.longitude,
        accuracy: userPos.accuracy || 5,
        journey_id: journeyId,
        journeyId: journeyId,
      });
      Alert.alert(
        'Emergency SOS Dispatched',
        `Alert transmitted to ${res.contactsNotified} emergency contacts with live GPS coordinates (${userPos.latitude.toFixed(4)}, ${userPos.longitude.toFixed(4)}).\n\n${isLoudSiren ? 'Loud emergency siren active.' : '30s ambient audio evidence is recording.'}`,
      );

      if (!isLoudSiren && res?.alert?.id) {
        AudioRecorderService.setAlertId(res.alert.id);
      }
    } catch {
      Alert.alert(
        'Emergency Dispatch Offline',
        `Network unavailable to transmit online alert.\n\nCoordinates: ${userPos.latitude.toFixed(4)}, ${userPos.longitude.toFixed(4)}\n\nLaunch emergency dialer or carrier SMS now?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Call 112',
            style: 'destructive',
            onPress: () => Linking.openURL('tel:112'),
          },
          {
            text: 'Send SMS',
            onPress: () => {
              const mapsLink = `https://maps.google.com/?q=${userPos.latitude.toFixed(5)},${userPos.longitude.toFixed(5)}`;
              const body = encodeURIComponent(
                `EMERGENCY SOS! I need immediate help. My live GPS coordinates: ${mapsLink} - Sent via SAFORA Safe Walk`,
              );
              Linking.openURL(`sms:?body=${body}`).catch(() => {});
            },
          },
        ],
      );
    }
  };

  const triggerDeviationPrompt = (_title: string, _msg: string) => {
    setDeviation(true, 60, Date.now() + 60_000);
    // Distinct deviation haptic pattern (LOC-5)
    triggerHapticPattern('deviation');
  };

  const handleManualSosTrigger = () => {
    Alert.alert(
      'Dispatch Emergency SOS?',
      `Broadcast immediate emergency distress signal with live GPS location (${userPos.latitude.toFixed(4)}, ${userPos.longitude.toFixed(4)}) and stream live ambient audio to your linked guardians?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'DISPATCH SOS',
          style: 'destructive',
          onPress: async () => {
            try {
              const h = await AsyncStorage.getItem('@safora_pref_haptic_sos');
              if (h !== 'false') Vibration.vibrate([0, 1000, 400, 1000]);
            } catch {
              Vibration.vibrate([0, 1000, 400, 1000]);
            }

            let isLoudSiren = false;
            try {
              isLoudSiren =
                (await AsyncStorage.getItem('@safora_pref_loud_siren')) ===
                'true';
            } catch {}

            useJourneyStore.getState().setGuardianAlertDispatched(true);
            if (isLoudSiren) {
              SirenService.startSiren().catch(() => {});
            } else {
              // Skip mic recording while loud siren is active (matches HomeScreen)
              AudioRecorderService.startRecording().catch(() => {});
            }

            try {
              const res = await SosService.triggerSOS({
                latitude: userPos.latitude,
                longitude: userPos.longitude,
                accuracy: userPos.accuracy || 5,
                journey_id: journeyId,
                journeyId: journeyId,
              });

              Alert.alert(
                'Emergency SOS Dispatched',
                `Distress beacon dispatched to ${res.contactsNotified} emergency contacts with live GPS coordinates (${userPos.latitude.toFixed(4)}, ${userPos.longitude.toFixed(4)}).\n\nJourney ID #${journeyId || 'Active'}\n${isLoudSiren ? 'Loud emergency siren active.' : '30s live ambient audio is streaming.'}`,
              );

              if (!isLoudSiren && res?.alert?.id) {
                AudioRecorderService.setAlertId(res.alert.id);
              }
            } catch {
              Alert.alert(
                'Emergency Dispatch Offline',
                `Network unavailable to transmit online alert.\n\nCoordinates: ${userPos.latitude.toFixed(4)}, ${userPos.longitude.toFixed(4)}\n\nLaunch emergency dialer or carrier SMS now?`,
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Call 112',
                    style: 'destructive',
                    onPress: () => Linking.openURL('tel:112'),
                  },
                  {
                    text: 'Send SMS',
                    onPress: () => {
                      const mapsLink = `https://maps.google.com/?q=${userPos.latitude.toFixed(5)},${userPos.longitude.toFixed(5)}`;
                      const body = encodeURIComponent(
                        `EMERGENCY SOS! I need immediate help. My live GPS coordinates: ${mapsLink} - Sent via SAFORA Safe Walk (Journey #${journeyId || 'Active'})`,
                      );
                      Linking.openURL(`sms:?body=${body}`).catch(() => {});
                    },
                  },
                ],
              );
            }
          },
        },
      ],
    );
  };

  // Synchronize exact road route distance and ETA with native Android foreground notification
  useEffect(() => {
    if (isActive && routeDistanceMeters > 0) {
      if (
        Platform.OS === 'android' &&
        NativeModules.SafeWalkService?.updateRouteProgress
      ) {
        NativeModules.SafeWalkService.updateRouteProgress(
          routeDistanceMeters,
          secondsRemaining,
        ).catch(() => {});
      }
    }
  }, [isActive, routeDistanceMeters, Math.floor(secondsRemaining / 10)]);

  const handleMapPress = (coords: { latitude: number; longitude: number }) => {
    if (isActive) return;
    const coordLabel = `${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)}`;
    const mySeq = ++pinGeocodeSeqRef.current;
    setDestPos({
      latitude: coords.latitude,
      longitude: coords.longitude,
      name: `Pinned Location (${coordLabel})`,
    });
    reverseGeocode(coords.latitude, coords.longitude)
      .then(resolved => {
        if (mySeq !== pinGeocodeSeqRef.current) return;
        const clean = typeof resolved === 'string' ? resolved.trim() : '';
        const isRawCoords =
          !clean ||
          clean === coordLabel ||
          /^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(clean);
        if (!isRawCoords) {
          setDestPos(prev =>
            prev &&
            prev.latitude === coords.latitude &&
            prev.longitude === coords.longitude
              ? { ...prev, name: clean }
              : prev,
          );
        }
      })
      .catch(() => {});
  };

  const formatCountdown = (totalSecs: number) => {
    const m = Math.floor(totalSecs / 60);
    const s = totalSecs % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const activeMarkerMode = useJourneyStore.getState().mode || selectedMode;
  const mapMarkers: MapMarkerItem[] = [
    {
      id: 'walker',
      latitude: userPos.latitude,
      longitude: userPos.longitude,
      title: 'Your Location',
      icon:
        activeMarkerMode === 'car'
          ? 'car'
          : activeMarkerMode === 'bicycle'
            ? 'bicycle'
            : activeMarkerMode === 'bike' || activeMarkerMode === 'scooter'
              ? 'bike'
              : 'walking',
      color: colors.primary,
    },
    ...(destPos
      ? [
          {
            id: 'destination',
            latitude: destPos.latitude,
            longitude: destPos.longitude,
            title: destPos.name,
            icon: 'pin',
            color: '#EF4444',
          },
        ]
      : []),
  ];

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {/* Top Header (only when not in active walk escort) */}
      {!isActive && (
        <View
          style={[
            styles.header,
            {
              backgroundColor: colors.backgroundCard,
              borderBottomColor: colors.border,
              paddingTop: topInset + 10,
            },
          ]}
        >
          <View>
            <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
              {t('safe_walk_title')}
            </Text>
            <Text
              style={[styles.headerSubtitle, { color: colors.textSecondary }]}
            >
              {t('safe_walk_subtitle')}
            </Text>
          </View>
        </View>
      )}

      {/* OEM Battery Optimization Reminder Banner (positioned cleanly below HUD when active) */}
      {!isBatteryUnrestricted && !dismissedBatteryBanner && (
        <View
          style={[
            styles.batteryWarningBanner,
            {
              backgroundColor: isDark ? '#261803' : '#FFFBEB',
              borderColor: isDark ? '#B45309' : '#FDE68A',
            },
            isActive && {
              position: 'absolute',
              top: topInset + 148,
              left: 12,
              right: 12,
              borderRadius: 12,
              borderWidth: 1,
            },
          ]}
        >
          <Feather
            name="alert-triangle"
            size={16}
            color={isDark ? '#FBBF24' : '#92400E'}
            style={{ marginRight: 6 }}
          />
          <View style={styles.batteryBannerTextContainer}>
            <Text
              style={[
                styles.batteryBannerTitle,
                { color: isDark ? '#FBBF24' : '#92400E' },
              ]}
            >
              Background Power Restricted
            </Text>
            <Text
              style={[
                styles.batteryBannerDesc,
                { color: isDark ? '#FDE68A' : '#B45309' },
              ]}
              numberOfLines={2}
            >
              {deviceInfo?.brand
                ? `${deviceInfo.brand.toUpperCase()} battery saver`
                : 'Battery saver'}{' '}
              may pause locked-screen audio & GPS.
            </Text>
          </View>
          <TouchableOpacity
            style={styles.batteryFixButton}
            onPress={handleFixBatteryOptimization}
            activeOpacity={0.8}
          >
            <Text style={styles.batteryFixButtonText}>Fix</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.batteryDismissButton}
            onPress={() => setDismissedBatteryBanner(true)}
            activeOpacity={0.8}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Feather
              name="x"
              size={14}
              color={isDark ? '#FDE68A' : '#92400E'}
            />
          </TouchableOpacity>
        </View>
      )}

      {/* Top Floating Active Walk Cockpit HUD */}
      {isActive && (
        <ActiveWalkCockpitHud
          distanceMeters={routeDistanceMeters}
          secondsRemaining={secondsRemaining}
          walkingSpeedMs={walkingSpeedMs}
          isDeviated={isDeviated}
          deviationCountdown={deviationCountdown}
          destinationName={destPos?.name || 'Destination'}
          mode={useJourneyStore.getState().mode || selectedMode}
          topInset={topInset}
          showVoiceToggle={routeSteps.length > 0}
          voiceEnabled={voiceNavEnabled}
          onToggleVoice={handleToggleVoiceNav}
          voiceTip={voiceNavTip}
        />
      )}

      {/* Real Interactive Map View with Real Street Route & 150m Corridor Halo */}
      <View style={styles.mapContainer}>
        <OpenMapView
          ref={mapRef}
          center={{ latitude: userPos.latitude, longitude: userPos.longitude }}
          zoom={16}
          isDark={isDark}
          markers={mapMarkers}
          polyline={routeCoords}
          polylineColor={
            isDeviated
              ? '#EF4444'
              : selectedStrategy === 'safest'
                ? '#10B981'
                : '#6366F1'
          }
          polylineDash={!isActive}
          showCorridorHalo={isActive}
          corridorHaloColor={isDeviated ? '#EF4444' : '#10B981'}
          tilt3D={false}
          layerSwitcherTop={
            isActive
              ? !isBatteryUnrestricted && !dismissedBatteryBanner
                ? topInset + 216
                : topInset + 148
              : searchResults.length > 0
                ? 74 + Math.min(searchResults.length * 60, keyboardHeight > 0 ? 160 : 220) + 12
                : 76
          }
          onMapPress={handleMapPress}
          onPoiPress={poi => {
            if (isActive || !poi) return;
            if (!Number.isFinite(poi.latitude) || !Number.isFinite(poi.longitude)) {
              return;
            }
            pinGeocodeSeqRef.current++;
            setDestPos({
              latitude: poi.latitude,
              longitude: poi.longitude,
              name: poi.name || 'Pinned Location',
            });
          }}
          style={styles.map}
        />

        {/* Floating Google Maps-Style Destination Search Bar (Inside mapContainer) */}
        {!isActive && (
          <View style={styles.searchContainer}>
            <View
              style={[
                styles.searchBar,
                {
                  backgroundColor: colors.backgroundCard,
                  borderColor: colors.border,
                },
              ]}
            >
              <Feather
                name="search"
                size={16}
                color={colors.textSecondary}
                style={{ marginRight: 8 }}
              />
              <TextInput
                style={[styles.searchInput, { color: colors.textPrimary }]}
                placeholder={
                  destPos
                    ? `Destination: ${destPos.name}`
                    : t('safe_walk_search_placeholder')
                }
                placeholderTextColor={
                  destPos ? colors.textPrimary : colors.textMuted
                }
                value={searchQuery}
                onChangeText={text => {
                  suppressNextSearchRef.current = false;
                  setSearchQuery(text);
                }}
                returnKeyType="search"
                onSubmitEditing={handleSubmitSearch}
              />
              {isSearching && (
                <ActivityIndicator size="small" color={colors.primary} />
              )}
              {(searchQuery.length > 0 || destPos !== null) && !isSearching && (
                <TouchableOpacity
                  onPress={() => {
                    handleClearRoute();
                  }}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Feather name="x" size={16} color={colors.textMuted} />
                </TouchableOpacity>
              )}
            </View>

            {/* Autocomplete Search Results Dropdown */}
            {searchResults.length > 0 && (
              <View
                style={[
                  styles.searchResultsBox,
                  {
                    backgroundColor: colors.backgroundCard,
                    borderColor: colors.border,
                  },
                ]}
              >
                <ScrollView
                  nestedScrollEnabled
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={true}
                  style={{ maxHeight: keyboardHeight > 0 ? 160 : 220 }}
                >
                  {searchResults.map(item => (
                    <TouchableOpacity
                      key={item.id}
                      style={[
                        styles.searchResultItem,
                        { borderBottomColor: colors.border },
                      ]}
                      onPress={() => handleSelectPlace(item)}
                    >
                      <Feather
                        name="map-pin"
                        size={15}
                        color="#EF4444"
                        style={{ marginRight: 10, marginTop: 2 }}
                      />
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.resultName,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {item.name}
                        </Text>
                        <Text
                          style={[
                            styles.resultSub,
                            { color: colors.textSecondary },
                          ]}
                          numberOfLines={1}
                        >
                          {item.placeName}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            )}
          </View>
        )}

        {/* Route Info Badge Floating on Map (when idle) */}
        {!isActive && destPos && routeCoords.length > 0 && (
          <View
            style={[
              styles.routeBadge,
              {
                backgroundColor: colors.backgroundCard,
                borderColor: colors.border,
              },
            ]}
          >
            {isCalculatingRoute ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <>
                <Feather
                  name={selectedStrategy === 'safest' ? 'shield' : 'zap'}
                  size={14}
                  color={colors.primary}
                  style={{ marginRight: 4 }}
                />
                <Text
                  style={[styles.routeBadgeText, { color: colors.textPrimary }]}
                >
                  {selectedStrategy === 'safest' ? 'Main Road' : 'Shortcut'} •{' '}
                  {formatDistance(routeDistanceMeters)} •{' '}
                  {formatWalkDuration(routeDurationSeconds)}
                </Text>
                <TouchableOpacity
                  onPress={handleClearRoute}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  style={[
                    styles.routeBadgeClearBtn,
                    { flexDirection: 'row', alignItems: 'center', gap: 3 },
                  ]}
                >
                  <Feather name="x" size={11} color="#EF4444" />
                  <Text style={styles.routeBadgeClearText}>Clear</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        )}

        {/* Floating Share Live Link Pill (active walk only — keeps bottom bar strictly 3 controls) */}
        {isActive && (
          <TouchableOpacity
            style={[
              styles.recenterFab,
              {
                backgroundColor: colors.backgroundCard,
                borderColor: colors.border,
                bottom: 84,
                right: 16,
                opacity: isSharingLink ? 0.6 : 1,
              },
            ]}
            onPress={handleShareTrackingLink}
            disabled={isSharingLink}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Share live web tracking link"
          >
            {isSharingLink ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Feather name="share-2" size={17} color={colors.primary} />
            )}
          </TouchableOpacity>
        )}

        {/* Recenter Live GPS Button */}
        <TouchableOpacity
          style={[
            styles.recenterFab,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
              bottom: 20,
            },
          ]}
          onPress={recenterMap}
          activeOpacity={0.85}
        >
          <Feather name="crosshair" size={18} color={colors.primary} />
        </TouchableOpacity>
      </View>

      {/* Bottom Panel: Route Selection Comparison or Active Escort Controls */}
      {!isActive ? (
        keyboardHeight > 0 && !destPos ? null : destPos ? (
          <MultiModalRouteSheet
            destinationName={destPos.name}
            distanceMeters={routeDistanceMeters}
            travelTimes={travelTimes}
            selectedMode={selectedMode}
            onSelectMode={setSelectedMode}
            selectedStrategy={selectedStrategy}
            onSelectStrategy={handleSelectStrategy}
            safestDistanceMeters={dualRoutes?.mainRoad.distanceMeters}
            safestDurationSeconds={dualRoutes?.mainRoad.durationSeconds}
            shortcutDistanceMeters={dualRoutes?.shortcut.distanceMeters}
            shortcutDurationSeconds={dualRoutes?.shortcut.durationSeconds}
            onStartWalk={handleInitiateWalk}
            onClearRoute={handleClearRoute}
            isStarting={isStartingWalk}
          />
        ) : (
          <View
            style={[
              styles.idlePromptSheet,
              {
                backgroundColor: isDark ? colors.surfaceElevated : '#FFFFFF',
                borderTopColor: isDark
                  ? 'rgba(255, 255, 255, 0.08)'
                  : colors.border,
                shadowColor: colors.cardShadowColor,
              },
            ]}
          >
            <View style={styles.idlePromptContent}>
              <View
                style={[
                  styles.idlePromptIconCircle,
                  {
                    backgroundColor: isDark
                      ? 'rgba(56, 189, 248, 0.15)'
                      : '#E0F2FE',
                  },
                ]}
              >
                <Feather name="map-pin" size={22} color={colors.primary} />
              </View>
              <View style={styles.idlePromptTextCol}>
                <Text
                  style={[
                    styles.idlePromptTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  {t('safe_walk_set_destination')}
                </Text>
                <Text
                  style={[
                    styles.idlePromptSub,
                    { color: colors.textSecondary },
                  ]}
                >
                  Search any place above or tap anywhere on the map to preview
                  safe well-lit corridors.
                </Text>
              </View>
            </View>

            {/* TRK-12: Walk With Me toggle (optional destination, 5-30 min) */}
            <View
              style={{
                marginTop: 12,
                paddingTop: 12,
                borderTopWidth: 1,
                borderTopColor: colors.border,
                gap: 8,
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text
                    style={{
                      color: colors.textPrimary,
                      fontSize: 13,
                      fontWeight: '800',
                    }}
                  >
                    {t('safe_walk_walk_with_me')}
                  </Text>
                  <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                    Quick live guardian share for {walkWithMeMinutes} minutes
                  </Text>
                </View>
                <TouchableOpacity
                  style={{
                    backgroundColor: walkWithMeMode
                      ? '#10B981'
                      : colors.backgroundInput,
                    borderColor: walkWithMeMode ? '#10B981' : colors.border,
                    borderWidth: 1,
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 10,
                  }}
                  onPress={() => setWalkWithMeMode(prev => !prev)}
                >
                  <Text
                    style={{
                      color: walkWithMeMode ? '#FFFFFF' : colors.textSecondary,
                      fontSize: 12,
                      fontWeight: '800',
                    }}
                  >
                    {walkWithMeMode ? 'ON' : 'OFF'}
                  </Text>
                </TouchableOpacity>
              </View>

              {walkWithMeMode && (
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  {[10, 15, 20, 30].map(mins => (
                    <TouchableOpacity
                      key={mins}
                      style={{
                        flex: 1,
                        paddingVertical: 7,
                        borderRadius: 10,
                        borderWidth: 1,
                        alignItems: 'center',
                        backgroundColor:
                          walkWithMeMinutes === mins
                            ? 'rgba(16, 185, 129, 0.18)'
                            : colors.backgroundInput,
                        borderColor:
                          walkWithMeMinutes === mins
                            ? '#10B981'
                            : colors.border,
                      }}
                      onPress={() => setWalkWithMeMinutes(mins)}
                    >
                      <Text
                        style={{
                          color:
                            walkWithMeMinutes === mins
                              ? '#10B981'
                              : colors.textSecondary,
                          fontSize: 12,
                          fontWeight: '800',
                        }}
                      >
                        {mins}m
                      </Text>
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity
                    style={{
                      flex: 1.5,
                      paddingVertical: 8,
                      borderRadius: 10,
                      backgroundColor: '#10B981',
                      alignItems: 'center',
                    }}
                    onPress={handleInitiateWalk}
                    disabled={isStartingWalk}
                  >
                    <Text
                      style={{
                        color: '#FFFFFF',
                        fontSize: 12,
                        fontWeight: '800',
                      }}
                    >
                      {t('safe_walk_start_share')}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          </View>
        )
      ) : (
        <View
          style={[
            styles.bottomPanel,
            {
              backgroundColor: isDark ? colors.surfaceElevated : '#FFFFFF',
              borderColor: colors.border,
              paddingBottom: Math.max(insets.bottom, 18),
            },
          ]}
        >
          {/* Active Cockpit Controls: Emergency SOS + Hold-To-Confirm + Cancel */}
          <View style={styles.activeCockpitBottomRow}>
            <TouchableOpacity
              style={styles.activeSosTriggerBtn}
              onPress={handleManualSosTrigger}
              activeOpacity={0.8}
              accessibilityLabel="Trigger Emergency SOS"
            >
              <Feather name="bell" size={20} color="#FFFFFF" />
              <Text style={styles.activeSosTriggerBtnText}>SOS</Text>
            </TouchableOpacity>

            <View style={{ flex: 1 }}>
              <HoldToConfirmButton
                onConfirmed={handleCompleteWalk}
                label={t('safe_walk_hold_complete')}
                confirmedLabel={t('safe_walk_reached_safely')}
              />
            </View>

            <TouchableOpacity
              style={[
                styles.cancelWalkBtnSmall,
                { flexDirection: 'row', alignItems: 'center', gap: 4 },
              ]}
              onPress={handleCancelWalk}
              activeOpacity={0.85}
              accessibilityLabel="Cancel safe walk escort"
            >
              <Feather name="x" size={13} color="#EF4444" />
              <Text style={styles.cancelWalkBtnSmallText}>{t('common_cancel')}</Text>
            </TouchableOpacity>
          </View>

          <View
            style={[
              styles.activeNoticeRow,
              {
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
              },
            ]}
          >
            <Feather name="shield" size={12} color={colors.textMuted} />
            <Text
              style={[styles.activeNoticeText, { color: colors.textMuted }]}
            >
              150m Safety Buffer active. Live guardian GPS tracking is on.
            </Text>
          </View>
        </View>
      )}

      {/* Pre-Walk Guardian Confirmation Modal */}
      <Modal
        visible={showPreWalkModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowPreWalkModal(false)}
      >
        <View style={styles.preWalkOverlay}>
          <View
            style={[
              styles.preWalkCard,
              {
                backgroundColor: colors.backgroundCard,
                borderColor: colors.border,
                paddingBottom: Math.max(insets.bottom, 16) + 16,
              },
            ]}
          >
            <View style={styles.preWalkDragHandle} />

            <View style={styles.preWalkHeader}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  marginBottom: 4,
                }}
              >
                <Feather name="shield" size={18} color="#10B981" />
                <Text
                  style={[styles.preWalkTitle, { color: colors.textPrimary }]}
                >
                  {walkWithMeMode
                    ? 'Confirm Walk With Me'
                    : `Confirm ${getJourneyLabel(selectedMode)} Escort`}
                </Text>
              </View>
              <Text
                style={[
                  styles.preWalkSubtitle,
                  { color: colors.textSecondary },
                ]}
              >
                {walkWithMeMode
                  ? `Live guardian location sharing active for ${walkWithMeMinutes} mins (no destination required).`
                  : `Virtual companion will monitor your route to ${destPos?.name || 'your destination'} (${Math.ceil(routeDurationSeconds / 60) || 10} mins).`}
              </Text>
            </View>

            <View style={styles.preWalkSectionHeader}>
              <Text
                style={[
                  styles.preWalkSectionTitle,
                  { color: colors.textPrimary },
                ]}
              >
                Alerted Safety Guardians ({selectedGuardianIds.length})
              </Text>
              <Text
                style={[styles.preWalkSectionSub, { color: colors.textMuted }]}
              >
                Selected guardians receive your live GPS tracking & deviation
                alerts
              </Text>
            </View>

            <ScrollView
              style={styles.guardiansListScroll}
              showsVerticalScrollIndicator={false}
            >
              {availableGuardians.length === 0 ? (
                <View
                  style={[
                    styles.noGuardiansBox,
                    { backgroundColor: colors.backgroundInput },
                  ]}
                >
                  <Text style={styles.noGuardiansText}>
                    No registered personal guardians found. Add trusted contacts
                    in your Profile to alert them automatically during{' '}
                    {getJourneyLabel(selectedMode)}.
                  </Text>
                </View>
              ) : (
                availableGuardians.map(g => {
                  const gid = Number(g.guardianUserId);
                  const isAcceptedLinked =
                    g.status === 'accepted' &&
                    Number.isSafeInteger(gid) &&
                    gid > 0;
                  const gId = isAcceptedLinked ? gid : null;
                  const isSelected =
                    gId !== null && selectedGuardianIds.includes(gId);
                  const statusLabel =
                    g.status === 'pending'
                      ? 'Pending invite'
                      : g.status === 'declined'
                        ? 'Declined'
                        : !g.guardianUserId
                          ? 'SMS only (no app)'
                          : null;
                  return (
                    <TouchableOpacity
                      key={String(g.id)}
                      style={[
                        styles.guardianCheckItem,
                        {
                          backgroundColor: isSelected
                            ? 'rgba(16, 185, 129, 0.1)'
                            : colors.backgroundInput,
                          borderColor: isSelected ? '#10B981' : colors.border,
                          opacity: isAcceptedLinked ? 1 : 0.6,
                        },
                      ]}
                      onPress={() => {
                        if (gId !== null) {
                          toggleGuardianSelection(gId);
                        }
                      }}
                      disabled={!isAcceptedLinked}
                      activeOpacity={0.8}
                    >
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.guardianNameText,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {g.name} ({g.relationship || 'Guardian'})
                        </Text>
                        <Text
                          style={[
                            styles.guardianPhoneText,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {g.phone || g.email}
                          {statusLabel ? ` • ${statusLabel}` : ''}
                        </Text>
                      </View>

                      <View
                        style={[
                          styles.checkboxCircle,
                          isSelected && styles.checkboxCircleActive,
                        ]}
                      >
                        {isSelected && (
                          <Feather name="check" size={13} color="#FFFFFF" />
                        )}
                      </View>
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>

            <View style={styles.preWalkFooter}>
              <TouchableOpacity
                style={[
                  styles.preWalkCancelBtn,
                  {
                    backgroundColor: colors.backgroundInput,
                    borderColor: colors.border,
                  },
                ]}
                onPress={() => setShowPreWalkModal(false)}
              >
                <Text
                  style={[
                    styles.preWalkCancelBtnText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Cancel
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.preWalkStartBtn,
                  { backgroundColor: colors.primary },
                ]}
                onPress={() => executeStartWalk(selectedGuardianIds)}
                disabled={isStartingWalk}
                activeOpacity={0.85}
              >
                {isStartingWalk ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                    }}
                  >
                    <Feather name="navigation" size={14} color="#FFFFFF" />
                    <Text style={styles.preWalkStartBtnText}>
                      {walkWithMeMode
                        ? 'Start Sharing'
                        : `Start ${selectedMode === 'car' ? 'Drive' : selectedMode === 'walk' ? 'Walk' : 'Ride'}`}{' '}
                      {selectedGuardianIds.length > 0
                        ? `(${selectedGuardianIds.length} Alerted)`
                        : ''}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* "I Reached Safely" Broadcast & Celebration Modal */}
      <ArrivalCelebrationModal
        visible={showArrivalModal}
        destinationName={destPos?.name || 'Destination'}
        distanceMeters={routeDistanceMeters}
        durationSeconds={routeDurationSeconds}
        mode={useJourneyStore.getState().mode || selectedMode}
        hadDeviation={hadDeviationRef.current}
        onClose={() => {
          setShowArrivalModal(false);
          handleClearRoute();
        }}
      />

      {/* Confirm-Before-Escalate 60s Route Corridor Deviation Modal */}
      <DeviationCountdownModal
        visible={Boolean(
          isDeviated && deviationCountdown !== null && deviationCountdown > 0,
        )}
        countdownSeconds={deviationCountdown ?? 60}
        totalSeconds={60}
        onDisarmSafe={handleDisarmDeviation}
        onEscalateSos={handleEscalateDeviation}
      />

      {/* TRK-10: 30s Cancelable Low-Battery Warning Modal */}
      <Modal
        visible={Boolean(batteryWarningPrompt)}
        transparent
        animationType="fade"
        onRequestClose={() => setBatteryWarningPrompt(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.72)',
            justifyContent: 'center',
            padding: 24,
          }}
        >
          <View
            style={{
              backgroundColor: colors.backgroundCard,
              borderRadius: 18,
              borderWidth: 1,
              borderColor: '#F59E0B',
              padding: 20,
              gap: 10,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Feather name="battery" size={18} color="#F59E0B" />
              <Text
                style={{
                  color: colors.textPrimary,
                  fontSize: 16,
                  fontWeight: '800',
                }}
              >
                Low Battery ({batteryWarningPrompt?.level}%)
              </Text>
            </View>
            <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
              Notifying your guardians with your last GPS location in{' '}
              {batteryWarningPrompt?.secondsLeft}s unless you cancel.
            </Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
              <TouchableOpacity
                style={{
                  flex: 1,
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                  borderWidth: 1,
                  paddingVertical: 11,
                  borderRadius: 12,
                  alignItems: 'center',
                }}
                onPress={() => {
                  const lvl = batteryWarningPrompt?.level ?? 0;
                  setBatteryWarningPrompt(null);
                  if (journeyIdRef.current) {
                    JourneyService.reportBatteryWarning(journeyIdRef.current, {
                      batteryLevel: lvl,
                      cancelled: true,
                    }).catch(() => {});
                  }
                }}
              >
                <Text
                  style={{
                    color: colors.textPrimary,
                    fontSize: 13,
                    fontWeight: '700',
                  }}
                >
                  Cancel Alert
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  flex: 1,
                  backgroundColor: '#F59E0B',
                  paddingVertical: 11,
                  borderRadius: 12,
                  alignItems: 'center',
                }}
                onPress={() => {
                  const lvl = batteryWarningPrompt?.level ?? 0;
                  setBatteryWarningPrompt(null);
                  if (journeyIdRef.current) {
                    const p = userPosRef.current;
                    JourneyService.reportBatteryWarning(journeyIdRef.current, {
                      batteryLevel: lvl,
                      cancelled: false,
                      latitude: p.latitude,
                      longitude: p.longitude,
                    }).catch(() => {});
                  }
                }}
              >
                <Text
                  style={{
                    color: '#0F172A',
                    fontSize: 13,
                    fontWeight: '800',
                  }}
                >
                  Notify Now
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 48,
    paddingBottom: 14,
    borderBottomWidth: 1,
    zIndex: 10,
  },
  headerTitle: { fontSize: 20, fontWeight: '900' },
  headerSubtitle: { fontSize: 11, marginTop: 2 },
  activePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    gap: 6,
  },
  activeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  activeText: {
    color: '#10B981',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.8,
  },

  // Floating Search Bar (Inside mapContainer)
  searchContainer: {
    position: 'absolute',
    top: 14,
    left: 16,
    right: 16,
    zIndex: 20,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1,
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    gap: 10,
  },
  searchIcon: { fontSize: 15 },
  searchInput: {
    flex: 1,
    fontSize: 13,
    padding: 0,
  },
  searchResultsBox: {
    marginTop: 6,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    elevation: 10,
    maxHeight: 220,
  },
  searchResultItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    gap: 10,
  },
  resultIcon: { fontSize: 16 },
  resultName: { fontSize: 13, fontWeight: '700' },
  resultSub: { fontSize: 11, marginTop: 1 },

  // Map
  mapContainer: { flex: 1, position: 'relative' },
  map: { ...(StyleSheet.absoluteFill as object) },
  routeBadge: {
    position: 'absolute',
    bottom: 16,
    left: 16,
    right: 76,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    elevation: 6,
    gap: 8,
  },
  routeBadgeIcon: { fontSize: 14 },
  routeBadgeText: { fontSize: 12, fontWeight: '700', flexShrink: 1 },
  routeBadgeClearBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
  },
  routeBadgeClearText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#EF4444',
  },

  // Idle Prompt Sheet when no route is previewed
  idlePromptSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    paddingTop: 16,
    paddingBottom: Platform.OS === 'ios' ? 34 : 20,
    paddingHorizontal: 20,
    ...Platform.select({
      ios: {
        shadowOffset: { width: 0, height: -4 },
        shadowOpacity: 0.15,
        shadowRadius: 8,
      },
      android: {
        elevation: 10,
      },
    }),
  },
  idlePromptContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  idlePromptIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  idlePromptIcon: {
    fontSize: 22,
  },
  idlePromptTextCol: {
    flex: 1,
  },
  idlePromptTitle: {
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 2,
  },
  idlePromptSub: {
    fontSize: 11,
    lineHeight: 15,
  },

  // Bottom Panel
  bottomPanel: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    paddingTop: 18,
    paddingHorizontal: 20,
    gap: 12,
    ...Platform.select({
      ios: {
        shadowOffset: { width: 0, height: -4 },
        shadowOpacity: 0.15,
        shadowRadius: 10,
      },
      android: {
        elevation: 12,
      },
    }),
  },
  destCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    gap: 12,
  },
  destPinIcon: { fontSize: 22 },
  destName: { fontSize: 14, fontWeight: '800' },
  destMeta: { fontSize: 11, marginTop: 2 },
  startWalkBtn: {
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
  },
  startWalkBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.5,
  },

  // Active Journey controls
  activeControls: { gap: 12 },
  countdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  countdownLabel: {
    color: '#94A3B8',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
    marginBottom: 2,
  },
  countdownText: {
    fontSize: 26,
    fontWeight: '900',
    letterSpacing: 1,
  },
  activeCockpitBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  activeSosTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 50,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: '#DC2626',
    borderWidth: 1,
    borderColor: '#EF4444',
    elevation: 4,
    shadowColor: '#EF4444',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 4,
  },
  activeSosTriggerBtnIcon: {
    fontSize: 14,
  },
  activeSosTriggerBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  cancelWalkBtnSmall: {
    height: 50,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelWalkBtnSmallText: {
    color: '#EF4444',
    fontSize: 13,
    fontWeight: '800',
  },
  activeNoticeRow: { alignItems: 'center' },
  activeNoticeText: { fontSize: 11, textAlign: 'center' },

  // Pre-Walk Modal Styles
  preWalkOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'flex-end',
  },
  preWalkCard: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 28,
    maxHeight: '80%',
  },
  preWalkDragHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(148, 163, 184, 0.4)',
    alignSelf: 'center',
    marginBottom: 14,
  },
  preWalkHeader: {
    marginBottom: 16,
  },
  preWalkTitle: {
    fontSize: 18,
    fontWeight: '900',
    marginBottom: 4,
  },
  preWalkSubtitle: {
    fontSize: 12,
    lineHeight: 16,
  },
  preWalkSectionHeader: {
    marginBottom: 10,
  },
  preWalkSectionTitle: {
    fontSize: 13,
    fontWeight: '800',
  },
  preWalkSectionSub: {
    fontSize: 11,
    marginTop: 2,
  },
  guardiansListScroll: {
    maxHeight: 220,
    marginBottom: 16,
  },
  noGuardiansBox: {
    padding: 14,
    borderRadius: 12,
  },
  noGuardiansText: {
    fontSize: 12,
    color: '#94A3B8',
    lineHeight: 16,
  },
  guardianCheckItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 8,
  },
  guardianNameText: {
    fontSize: 13,
    fontWeight: '700',
  },
  guardianPhoneText: {
    fontSize: 11,
    marginTop: 2,
  },
  checkboxCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxCircleActive: {
    backgroundColor: '#10B981',
    borderColor: '#10B981',
  },
  checkmarkIcon: {
    color: '#FFFFFF',
    fontWeight: '900',
    fontSize: 13,
  },
  preWalkFooter: {
    flexDirection: 'row',
    gap: 10,
  },
  preWalkCancelBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
  },
  preWalkCancelBtnText: {
    fontWeight: '700',
    fontSize: 13,
  },
  preWalkStartBtn: {
    flex: 2,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  preWalkStartBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },

  // Arrival Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  arrivalCard: {
    width: '100%',
    borderRadius: 24,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    elevation: 12,
  },
  arrivalCheckCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  arrivalCheckEmoji: { fontSize: 32 },
  arrivalTitle: {
    fontSize: 20,
    fontWeight: '900',
    marginBottom: 8,
  },
  arrivalSubtitle: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    marginBottom: 24,
  },
  arrivalBtnCol: { width: '100%', gap: 10 },
  whatsAppBtn: {
    backgroundColor: '#25D366',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  whatsAppBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },
  arrivalDismissBtn: {
    paddingVertical: 10,
    alignItems: 'center',
  },
  arrivalDismissText: {
    fontSize: 13,
    fontWeight: '600',
  },
  recenterFab: {
    position: 'absolute',
    bottom: 16,
    right: 16,
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    zIndex: 10,
  },
  recenterIcon: { fontSize: 20 },
  batteryWarningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    zIndex: 15,
  },
  batteryBannerIcon: {
    fontSize: 18,
    marginRight: 10,
  },
  batteryBannerTextContainer: {
    flex: 1,
    marginRight: 8,
  },
  batteryBannerTitle: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  batteryBannerDesc: {
    fontSize: 11,
    lineHeight: 14,
    marginTop: 2,
  },
  batteryFixButton: {
    backgroundColor: '#F59E0B',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    marginRight: 8,
  },
  batteryFixButtonText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '800',
  },
  batteryDismissButton: {
    padding: 4,
  },
  batteryDismissText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
