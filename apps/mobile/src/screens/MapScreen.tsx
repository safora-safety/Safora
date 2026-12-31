import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  StatusBar,
  ActivityIndicator,
  Alert,
  Modal,
  Image,
  BackHandler,
  ScrollView,
  Linking,
  Platform,
  Keyboard,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  OpenMapView,
  OpenMapViewRef,
  MapMarkerItem,
  SafePlaceMarkerItem,
} from '../components/map/OpenMapView';
import {
  ComputedRoute,
  HazardReport,
  RouteEtaFactors,
  RouteMode,
  RouteStep,
} from '@safora/shared-types';
import { EnvironmentService } from '../services/environmentService';
import { PlaceAuditModal } from '../components/safety/PlaceAuditModal';
import { FloatingSearchCapsule } from '../components/map/FloatingSearchCapsule';
import {
  HazardFilterChips,
  FilterCategory,
} from '../components/map/HazardFilterChips';
import { SafetyFabDrawer } from '../components/map/SafetyFabDrawer';
import { SirenService } from '../services/sirenService';
import { FakeCallModal } from '../components/decoy/FakeCallModal';
import { CalculatorDecoyModal } from '../components/decoy/CalculatorDecoyModal';
import { useTheme } from '../theme/ThemeContext';
import { useAuthStore } from '../store/authStore';
import {
  getCurrentCoordinates,
  hasLocationPermission,
  watchUserLocation,
  reverseGeocode,
  LocationCoordinates,
  CAMPUS_COORDINATES,
} from '../services/locationService';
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
import { Vibration } from 'react-native';
import { ReportService } from '../services/reportService';
import { notificationService } from '../services/notificationService';
import { ReportHazardModal } from '../components/hazards/ReportHazardModal';
import {
  searchPlaces,
  saveRecentSearch,
  getRecentSearches,
  clearRecentSearches,
  PlaceSearchResult,
  fetchMultiModalRoute,
  MultiModalTravelTimes,
  RouteCoord,
  calculateDistanceMeters,
} from '../services/routingService';
import { Feather, FontAwesome5 } from '../components/common/Icon';
import { formatDistance, formatDuration as formatDurationText } from '../utils';

export interface MapScreenProps {
  onNavigateTab?: (
    tab: 'Home' | 'Map' | 'SafeWalk' | 'Profile',
    params?: any,
  ) => void;
  route?: {
    params?: {
      showHeatmap?: boolean;
      openReport?: boolean;
      latitude?: number;
      longitude?: number;
      timestamp?: number;
    };
  };
  onConsumeMapParams?: () => void;
  isFocused?: boolean;
}

export const MapScreen: React.FC<MapScreenProps> = ({
  onNavigateTab,
  route,
  onConsumeMapParams,
  isFocused = true,
}) => {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? StatusBar.currentHeight || 28 : 0,
  );
  const navigation = useNavigation<any>();
  const { colors, isDark } = useTheme();
  const { t, language: appLanguage } = useLanguage();
  const { isGuest } = useAuthStore();
  const mapRef = useRef<OpenMapViewRef | null>(null);
  const searchSeqRef = useRef(0);
  const routeSeqRef = useRef(0);
  const pinGeocodeSeqRef = useRef(0);
  const suppressNextSearchRef = useRef(false);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusSearchAbortRef = useRef<AbortController | null>(null);
  const isScrollingDropdownRef = useRef(false);
  const hazardVoteInFlightRef = useRef<Set<string>>(new Set());
  const [votingHazardId, setVotingHazardId] = useState<string | null>(null);
  const [coords, setCoords] = useState<LocationCoordinates>(CAMPUS_COORDINATES);
  const [userLivePos, setUserLivePos] =
    useState<LocationCoordinates>(CAMPUS_COORDINATES);
  const [hazards, setHazards] = useState<HazardReport[]>([]);
  const [clusters, setClusters] = useState<any[]>([]);
  const [showHeatmap, setShowHeatmap] = useState(
    Boolean(route?.params?.showHeatmap),
  );
  const [selectedHazard, setSelectedHazard] = useState<HazardReport | null>(
    null,
  );
  const [droppedPin, setDroppedPin] = useState<{
    latitude: number;
    longitude: number;
    name: string;
    isResolving: boolean;
    category?: string;
    cuisine?: string;
    openingHours?: string;
    phone?: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [showGuestGuardModal, setShowGuestGuardModal] = useState(false);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [isSyncingPending, setIsSyncingPending] = useState(false);
  const [selectedCategoryFilter, setSelectedCategoryFilter] =
    useState<FilterCategory>('all');
  const [safetyScore, setSafetyScore] = useState<number | null>(null);
  const [isSirenActive, setIsSirenActive] = useState(false);
  const [showFakeCall, setShowFakeCall] = useState(false);
  const [showDecoyCalculator, setShowDecoyCalculator] = useState(false);
  const [hazardAlertsEnabled, setHazardAlertsEnabled] = useState(true);
  const [dismissedHazardBannerIds, setDismissedHazardBannerIds] = useState<
    Set<string>
  >(new Set());

  // Multi-Modal Path Routing State (Car, 2-Wheeler, Walk)
  const [activeRoute, setActiveRoute] = useState<{
    destinationName: string;
    destinationCoord: RouteCoord;
    coordinates: RouteCoord[];
    distanceMeters: number;
    travelTimes: MultiModalTravelTimes;
    steps?: RouteStep[];
    safetyScore?: number;
    etaFactors?: RouteEtaFactors;
    routes?: ComputedRoute[];
    selectedRouteIndex?: number;
    warning?: string | null;
  } | null>(null);
  const [travelMode, setTravelMode] = useState<RouteMode>('car');
  const [isCalculatingRoute, setIsCalculatingRoute] = useState(false);
  const [routeCardHeight, setRouteCardHeight] = useState(205);
  const [searchOverlayHeight, setSearchOverlayHeight] = useState(0);
  const [safePlaceMarkers, setSafePlaceMarkers] = useState<
    SafePlaceMarkerItem[]
  >([]);
  const [showSafePlaces, setShowSafePlaces] = useState(false);
  const [showPlaceAuditModal, setShowPlaceAuditModal] = useState(false);

  // Google Maps-style Location Search State
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PlaceSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [recentSearches, setRecentSearches] = useState<PlaceSearchResult[]>([]);
  const [voiceNavEnabled, setVoiceNavEnabled] = useState(false);
  const [navStepIndex, setNavStepIndex] = useState(0);
  const [navDistanceToTurnM, setNavDistanceToTurnM] = useState<number | null>(
    null,
  );
  const [navLanguage, setNavLanguage] = useState<AppLanguage>('en');
  const navAnnouncedKeysRef = useRef<Set<string>>(new Set());
  const navOffRouteSinceRef = useRef<number | null>(null);
  const hasCenteredOnLiveRef = useRef<boolean>(false);

  const applyLiveLocationFix = (nextPos: LocationCoordinates) => {
    setUserLivePos(nextPos);
    setCoords(nextPos);
    if (nextPos.isLive && !hasCenteredOnLiveRef.current) {
      hasCenteredOnLiveRef.current = true;
      mapRef.current?.recenter(nextPos.latitude, nextPos.longitude, 15);
    }
    if (nextPos.isLive && !isGuest) {
      notificationService
        .updateHazardGeohash(nextPos.latitude, nextPos.longitude)
        .catch(() => {});
    }
    ReportService.getSafetyScore(nextPos.latitude, nextPos.longitude)
      .then(scoreRes => setSafetyScore(scoreRes.safetyScore))
      .catch(() => {});
  };

  useEffect(() => {
    loadMapData();
    getRecentSearches()
      .then(setRecentSearches)
      .catch(() => {});
    return () => {
      if (blurTimerRef.current) {
        clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
      if (focusSearchAbortRef.current) {
        focusSearchAbortRef.current.abort();
        focusSearchAbortRef.current = null;
      }
    };
  }, []);

  // Retry live GPS whenever Map tab becomes focused if we are still stuck on the default/fallback location
  useEffect(() => {
    if (!isFocused || userLivePos.isLive) return;
    let cancelled = false;
    let stopWatch: (() => void) | null = null;

    getCurrentCoordinates().then(pos => {
      if (cancelled) return;
      if (pos.isLive) {
        applyLiveLocationFix(pos);
        EnvironmentService.getNearbySafePlaces(
          pos.latitude,
          pos.longitude,
          5000,
        )
          .then(({ places, safeStops }) => {
            if (cancelled) return;
            const combined: SafePlaceMarkerItem[] = [
              ...safeStops.map(s => ({
                id: `stop-${s.id}`,
                name: s.name,
                latitude: s.latitude,
                longitude: s.longitude,
                type: s.category || 'safe_stop',
                isVerifiedStop: true,
                phone: s.phone,
                openingHours: s.openingHours,
                distanceMeters: s.distanceMeters,
              })),
              ...places.map(p => ({
                id: `place-${p.id}`,
                name: p.name,
                latitude: p.latitude,
                longitude: p.longitude,
                type: p.type,
                isVerifiedStop: false,
                phone: p.phone,
                openingHours: p.openingHours,
                distanceMeters: p.distanceMeters,
              })),
            ];
            setSafePlaceMarkers(combined);
          })
          .catch(() => {});
        return;
      }

      // If permission is granted but cold-start GPS lock hasn't arrived yet, wait for first live fix
      hasLocationPermission().then(granted => {
        if (!granted || cancelled) return;
        stopWatch = watchUserLocation(livePos => {
          if (cancelled) return;
          applyLiveLocationFix(livePos);
          if (stopWatch) {
            stopWatch();
            stopWatch = null;
          }
        });
      });
    });

    return () => {
      cancelled = true;
      if (stopWatch) {
        stopWatch();
        stopWatch = null;
      }
    };
  }, [isFocused, userLivePos.isLive]);

  useEffect(() => {
    if (!isFocused) return;
    AsyncStorage.getItem('@safora_pref_hazard_alerts')
      .then(val => {
        setHazardAlertsEnabled(val !== 'false');
      })
      .catch(() => {});
  }, [isFocused]);

  useEffect(() => {
    setNavLanguage(appLanguage);
  }, [appLanguage]);

  // Load saved language preference for live TTS voice directions
  useEffect(() => {
    AsyncStorage.getItem('@safora_pref_language')
      .then(val => {
        if (val === 'hi' || val === 'en') setNavLanguage(val);
      })
      .catch(() => {});
  }, [isFocused]);

  // Reset voice navigation state whenever active route changes or clears
  useEffect(() => {
    navAnnouncedKeysRef.current = new Set();
    navOffRouteSinceRef.current = null;
    setNavStepIndex(0);
    setNavDistanceToTurnM(null);
    if (!activeRoute) {
      setVoiceNavEnabled(false);
      stopSpeaking().catch(() => {});
    }
  }, [activeRoute]);

  // Stop speech cleanly on unmount
  useEffect(() => {
    return () => {
      stopSpeaking().catch(() => {});
    };
  }, []);

  // Live GPS turn-by-turn voice direction engine (only subscribes while voice nav is active)
  useEffect(() => {
    if (!voiceNavEnabled || !activeRoute || !activeRoute.coordinates.length) {
      return;
    }
    const steps = activeRoute.steps || [];
    if (steps.length === 0) return;

    const unsubscribe = watchUserLocation(async pos => {
      setUserLivePos(pos);
      const headphones = await isHeadphonesConnected();
      const basePrefs = getDefaultNavPrefs(travelMode);
      // User explicitly tapped speaker ON -> honor voice toggle even without headphones
      const prefs = { ...basePrefs, voiceEnabled: true, earphoneOnly: false };
      const tick = evaluateNavigationTick({
        position: { latitude: pos.latitude, longitude: pos.longitude },
        polyline: activeRoute.coordinates,
        steps,
        mode: travelMode,
        nowMs: Date.now(),
        prevOffRouteSinceMs: navOffRouteSinceRef.current,
        announcedKeys: navAnnouncedKeysRef.current,
        prefs,
        headphonesConnected: headphones,
      });

      navAnnouncedKeysRef.current = tick.announcedKeys;
      navOffRouteSinceRef.current = tick.offRouteSinceMs;
      setNavStepIndex(tick.currentStepIndex);
      setNavDistanceToTurnM(tick.distanceToNextTurnM);

      const targetStep = tick.nextStep ?? tick.currentStep;
      if (tick.shouldAnnounce && targetStep) {
        const phrase = formatVoiceInstruction(
          targetStep,
          tick.distanceToNextTurnM,
          navLanguage,
        );
        if (phrase) {
          speakDirection(phrase, navLanguage).catch(() => {});
        }
      }
      if (tick.hapticPattern) {
        try {
          Vibration.vibrate(tick.hapticPattern, false);
        } catch {
          // Ignore devices without vibrator
        }
      }
    });

    return () => {
      unsubscribe();
    };
  }, [voiceNavEnabled, activeRoute, travelMode, navLanguage]);

  const handleToggleVoiceNav = async () => {
    if (!activeRoute) return;
    if (voiceNavEnabled) {
      setVoiceNavEnabled(false);
      await stopSpeaking();
      return;
    }
    setVoiceNavEnabled(true);
    const activeStep =
      activeRoute.steps?.[navStepIndex] ?? activeRoute.steps?.[0];
    const spoken = activeStep
      ? formatVoiceInstruction(
          activeStep,
          navDistanceToTurnM ?? activeStep.distanceM ?? 0,
          navLanguage,
        )
      : navLanguage === 'hi'
        ? `${activeRoute.destinationName} की ओर आगे बढ़ें।`
        : `Head toward ${activeRoute.destinationName}.`;
    if (spoken) {
      await speakDirection(spoken, navLanguage);
    }
  };

  // Debounced search for places with AbortController cancellation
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
            latitude: userLivePos.latitude,
            longitude: userLivePos.longitude,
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
  }, [searchQuery, userLivePos.latitude, userLivePos.longitude]);

  // Handle incoming deep navigation route params (e.g. Report Hazard from Home, Heatmap trigger, or hazard alert coordinates)
  useEffect(() => {
    const hasOpenReport = Boolean(route?.params?.openReport);
    const hasShowHeatmap = route?.params?.showHeatmap !== undefined;
    const lat = Number(route?.params?.latitude);
    const lng = Number(route?.params?.longitude);
    const hasCoords =
      route?.params?.latitude != null &&
      route?.params?.longitude != null &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      (lat !== 0 || lng !== 0);
    if (!hasOpenReport && !hasShowHeatmap && !hasCoords) return;
    if (hasOpenReport) {
      handlePinHazardPress();
    }
    if (hasShowHeatmap) {
      setShowHeatmap(Boolean(route?.params?.showHeatmap));
    }
    if (hasCoords) {
      hasCenteredOnLiveRef.current = true;
      setCoords(prev => ({
        ...prev,
        latitude: lat,
        longitude: lng,
        areaName: 'Alert Location',
      }));
      mapRef.current?.recenter(lat, lng, 16);
    }
    onConsumeMapParams?.();
  }, [
    route?.params?.openReport,
    route?.params?.showHeatmap,
    route?.params?.latitude,
    route?.params?.longitude,
    route?.params?.timestamp,
    onConsumeMapParams,
    isGuest,
  ]);

  // Handle hardware back press inside MapScreen (only when tab is focused)
  useEffect(() => {
    if (!isFocused) return;
    const onBackPress = () => {
      if (isSearchFocused || searchResults.length > 0 || searchQuery.length > 0) {
        searchSeqRef.current++;
        setIsSearching(false);
        setIsSearchFocused(false);
        setSearchResults([]);
        setSearchQuery('');
        return true;
      }
      if (selectedHazard !== null) {
        setSelectedHazard(null);
        return true;
      }
      if (droppedPin !== null) {
        pinGeocodeSeqRef.current++;
        setDroppedPin(null);
        return true;
      }
      if (activeRoute !== null) {
        clearRouteAndSearch();
        return true;
      }
      return false; // Bubble up to MainTabNavigator
    };

    const backSub = BackHandler.addEventListener(
      'hardwareBackPress',
      onBackPress,
    );
    return () => backSub.remove();
  }, [
    isFocused,
    isSearchFocused,
    searchResults,
    searchQuery,
    selectedHazard,
    droppedPin,
    activeRoute,
  ]);

  const loadMapData = async () => {
    setLoading(true);
    try {
      const userPos = await getCurrentCoordinates();
      setUserLivePos(userPos);
      setCoords(userPos);
      if (userPos.isLive) {
        hasCenteredOnLiveRef.current = true;
        mapRef.current?.recenter(userPos.latitude, userPos.longitude, 15);
      }

      // Load all active hazard reports across the city and map (no range cutoff)
      const data = await ReportService.getAll(500);
      setHazards(data);

      // Fetch DBSCAN density clusters for heatmap
      ReportService.getClusters(0.003, 2)
        .then(setClusters)
        .catch(() => {});

      // Calculate real-time safety score at current coordinates
      ReportService.getSafetyScore(userPos.latitude, userPos.longitude)
        .then(scoreRes => setSafetyScore(scoreRes.safetyScore))
        .catch(() => setSafetyScore(null));

      // MAP-7: Load nearby safe places & verified safe stops (5 km radius)
      EnvironmentService.getNearbySafePlaces(
        userPos.latitude,
        userPos.longitude,
        5000,
      )
        .then(({ places, safeStops }) => {
          const combined: SafePlaceMarkerItem[] = [
            ...safeStops.map(s => ({
              id: `stop-${s.id}`,
              name: s.name,
              latitude: s.latitude,
              longitude: s.longitude,
              type: s.category || 'safe_stop',
              isVerifiedStop: true,
              phone: s.phone,
              openingHours: s.openingHours,
              distanceMeters: s.distanceMeters,
            })),
            ...places.map(p => ({
              id: `place-${p.id}`,
              name: p.name,
              latitude: p.latitude,
              longitude: p.longitude,
              type: p.type,
              isVerifiedStop: false,
              phone: p.phone,
              openingHours: p.openingHours,
              distanceMeters: p.distanceMeters,
            })),
          ];
          setSafePlaceMarkers(combined);
        })
        .catch(() => {});

      // Check offline reports pending sync & auto-sync when online (Item 5.10)
      ReportService.getPendingCount()
        .then(async count => {
          setPendingSyncCount(count);
          if (count > 0) {
            const syncResult = await ReportService.syncPendingReports();
            setPendingSyncCount(syncResult.remaining);
            if (syncResult.synced > 0) {
              const refreshed = await ReportService.getAll(500);
              setHazards(refreshed);
            }
          }
        })
        .catch(() => {});
    } catch {
      // Fallback handled inside services
    } finally {
      setLoading(false);
    }
  };

  const handleSyncPending = async () => {
    setIsSyncingPending(true);
    try {
      const res = await ReportService.syncPendingReports();
      setPendingSyncCount(res.remaining);
      if (res.synced > 0) {
        Alert.alert(
          'Offline Reports Synced',
          `Successfully uploaded ${res.synced} offline hazard report${res.synced > 1 ? 's' : ''} to community safety map.`,
        );
        loadMapData();
      }
    } catch {
      Alert.alert(
        'Sync Incomplete',
        'Could not sync all reports. Please check your internet connection.',
      );
    } finally {
      setIsSyncingPending(false);
    }
  };

  const plotRouteTo = async (
    destination: {
      latitude: number;
      longitude: number;
      name: string;
    },
    modeOverride?: RouteMode,
  ) => {
    const prevMode = travelMode;
    const activeMode = modeOverride ?? travelMode;
    const mySeq = ++routeSeqRef.current;
    setIsCalculatingRoute(true);
    try {
      const start: RouteCoord = {
        latitude: userLivePos.latitude,
        longitude: userLivePos.longitude,
      };
      const end: RouteCoord = {
        latitude: destination.latitude,
        longitude: destination.longitude,
      };
      const result = await fetchMultiModalRoute(start, end, activeMode);
      if (mySeq !== routeSeqRef.current) return;
      if (modeOverride) {
        setTravelMode(activeMode);
      }
      setActiveRoute({
        destinationName: destination.name,
        destinationCoord: end,
        coordinates: result.coordinates,
        distanceMeters: result.distanceMeters,
        travelTimes: result.travelTimes,
        steps: result.steps || [],
        safetyScore: result.safetyScore,
        etaFactors: result.etaFactors,
        routes: result.alternativeRoutes,
        selectedRouteIndex: 0,
        warning: result.warning ?? null,
      });

      if (mapRef.current) {
        mapRef.current.recenter(
          (start.latitude + end.latitude) / 2,
          (start.longitude + end.longitude) / 2,
          14,
        );
      }
    } catch (err) {
      console.warn('[MapScreen] Failed to calculate multi-modal route:', err);
      if (mySeq === routeSeqRef.current) {
        setTravelMode(prevMode);
        Alert.alert(
          'Route Unavailable',
          'Could not calculate a route right now. Please check your internet connection.',
        );
      }
    } finally {
      if (mySeq === routeSeqRef.current) {
        setIsCalculatingRoute(false);
      }
    }
  };

  const handleSelectSearchResult = async (item: PlaceSearchResult) => {
    if (blurTimerRef.current) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
    searchSeqRef.current++;
    suppressNextSearchRef.current = true;
    Keyboard.dismiss();
    setIsSearching(false);
    setSearchResults([]);
    setIsSearchFocused(false);
    pinGeocodeSeqRef.current++;
    setDroppedPin(null);
    setSearchQuery(item.name);
    saveRecentSearch(item)
      .then(() => getRecentSearches())
      .then(setRecentSearches)
      .catch(() => {});
    setCoords(prev => ({
      ...prev,
      latitude: item.latitude,
      longitude: item.longitude,
      areaName: item.placeName,
    }));

    if (mapRef.current) {
      mapRef.current.recenter(item.latitude, item.longitude, 16);
    }

    // Automatically plot multi-modal route to the selected place
    plotRouteTo({
      latitude: item.latitude,
      longitude: item.longitude,
      name: item.name,
    });

    setLoading(true);
    try {
      // Refresh hazards to ensure destination area pins are loaded
      const data = await ReportService.getAll(500);
      setHazards(data);
    } catch {
      // Silently maintain existing hazards
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitSearch = async () => {
    if (searchResults.length > 0) {
      searchSeqRef.current++;
      setIsSearching(false);
      handleSelectSearchResult(searchResults[0]);
    } else if (searchQuery.trim().length >= 2) {
      const mySeq = ++searchSeqRef.current;
      setIsSearching(true);
      try {
        const results = await searchPlaces(searchQuery.trim(), {
          latitude: userLivePos.latitude,
          longitude: userLivePos.longitude,
        });
        if (mySeq === searchSeqRef.current && results.length > 0) {
          handleSelectSearchResult(results[0]);
        }
      } catch (err) {
        console.warn('[MapScreen] Search submit error:', err);
      } finally {
        if (mySeq === searchSeqRef.current) {
          setIsSearching(false);
        }
      }
    }
  };

  const handleClearRecentSearches = async () => {
    await clearRecentSearches();
    setRecentSearches([]);
  };

  const getManeuverIcon = (maneuver?: string) => {
    const m = (maneuver || '').toLowerCase();
    if (m.includes('left')) return 'corner-up-left';
    if (m.includes('right')) return 'corner-up-right';
    if (m.includes('arrive') || m.includes('destination')) return 'flag';
    if (m.includes('uturn') || m.includes('u-turn')) return 'rotate-ccw';
    return 'arrow-up';
  };

  const handleSelectAlternativeRoute = (idx: number) => {
    setActiveRoute(prev => {
      if (!prev || !prev.routes || !prev.routes[idx]) return prev;
      const chosen = prev.routes[idx];
      const nextTravelTimes = {
        ...prev.travelTimes,
        ...(travelMode === 'car' ? { carSeconds: chosen.durationS } : {}),
        ...(travelMode === 'bicycle' ? { bicycleSeconds: chosen.durationS } : {}),
        ...(travelMode === 'bike' ? { bikeSeconds: chosen.durationS } : {}),
        ...(travelMode === 'scooter' ? { scooterSeconds: chosen.durationS } : {}),
        ...(travelMode === 'walk' ? { walkSeconds: chosen.durationS } : {}),
      };
      navAnnouncedKeysRef.current = new Set();
      setNavStepIndex(0);
      return {
        ...prev,
        selectedRouteIndex: idx,
        coordinates: chosen.coordinates,
        distanceMeters: Math.round(chosen.distanceM),
        steps: Array.isArray(chosen.steps) ? chosen.steps : [],
        safetyScore: chosen.safety?.score,
        etaFactors: chosen.etaFactors,
        travelTimes: nextTravelTimes,
      };
    });
  };

  const getActiveRouteEtaSeconds = () => {
    if (!activeRoute) return 0;
    if (travelMode === 'walk') return activeRoute.travelTimes.walkSeconds;
    if (travelMode === 'bicycle') {
      return (
        activeRoute.travelTimes.bicycleSeconds ??
        Math.max(60, Math.round(activeRoute.travelTimes.walkSeconds * 0.42))
      );
    }
    if (travelMode === 'bike') return activeRoute.travelTimes.bikeSeconds;
    if (travelMode === 'scooter') {
      return (
        activeRoute.travelTimes.scooterSeconds ??
        activeRoute.travelTimes.bikeSeconds
      );
    }
    return activeRoute.travelTimes.carSeconds;
  };

  const handleMapPress = (coord: { latitude: number; longitude: number }) => {
    if (isSearchFocused) {
      setIsSearchFocused(false);
      return;
    }
    if (selectedHazard) {
      setSelectedHazard(null);
      return;
    }
    const coordLabel = `${coord.latitude.toFixed(4)}, ${coord.longitude.toFixed(4)}`;
    const mySeq = ++pinGeocodeSeqRef.current;
    setDroppedPin({
      latitude: coord.latitude,
      longitude: coord.longitude,
      name: 'Pinned Location',
      isResolving: true,
    });
    reverseGeocode(coord.latitude, coord.longitude)
      .then(resolved => {
        if (mySeq !== pinGeocodeSeqRef.current) return;
        const clean = typeof resolved === 'string' ? resolved.trim() : '';
        const isRawCoords =
          !clean ||
          clean === coordLabel ||
          /^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(clean);
        setDroppedPin(prev =>
          prev
            ? {
                ...prev,
                name: isRawCoords ? 'Pinned Location' : clean,
                isResolving: false,
              }
            : null,
        );
      })
      .catch(() => {
        if (mySeq !== pinGeocodeSeqRef.current) return;
        setDroppedPin(prev => (prev ? { ...prev, isResolving: false } : null));
      });
  };

  const recenterMap = () => {
    if (mapRef.current) {
      mapRef.current.recenter(userLivePos.latitude, userLivePos.longitude, 15);
    }
  };

  const handlePinHazardPress = () => {
    if (isGuest) {
      setShowGuestGuardModal(true);
      return;
    }
    setShowReportModal(true);
  };

  const handleConfirmHazard = async (reportId: string | number) => {
    if (isGuest) {
      setShowGuestGuardModal(true);
      return;
    }
    const key = String(reportId);
    if (hazardVoteInFlightRef.current.has(key)) return;
    hazardVoteInFlightRef.current.add(key);
    setVotingHazardId(key);
    try {
      const res = await ReportService.confirm(reportId);
      setHazards(prev =>
        prev.map(h =>
          h.id === reportId
            ? { ...h, confirmationsCount: res.confirmationsCount }
            : h,
        ),
      );
      if (selectedHazard?.id === reportId) {
        setSelectedHazard(prev =>
          prev ? { ...prev, confirmationsCount: res.confirmationsCount } : null,
        );
      }
      Alert.alert(
        res.alreadyConfirmed ? 'Already Confirmed' : 'Hazard Confirmed',
        res.alreadyConfirmed
          ? 'You have already recorded this vote for this hazard.'
          : 'Thank you! Your verification increases community safety confidence.',
      );
    } catch (err: any) {
      const msg =
        err instanceof Error &&
        err.message &&
        !err.message.startsWith('Request failed') &&
        !err.message.startsWith('Network Error')
          ? err.message
          : 'Could not verify this hazard right now. Please check your internet connection and try again.';
      Alert.alert('Verification Failed', msg);
    } finally {
      hazardVoteInFlightRef.current.delete(key);
      setVotingHazardId(prev => (prev === key ? null : prev));
    }
  };

  const handleResolveHazard = async (reportId: string | number) => {
    if (isGuest) {
      setShowGuestGuardModal(true);
      return;
    }
    const key = String(reportId);
    if (hazardVoteInFlightRef.current.has(key)) return;
    hazardVoteInFlightRef.current.add(key);
    setVotingHazardId(key);
    try {
      const res = await ReportService.confirm(reportId, 'cleared');
      if (res.autoResolved) {
        setHazards(prev => prev.filter(h => h.id !== reportId));
        if (selectedHazard?.id === reportId) {
          setSelectedHazard(null);
        }
        Alert.alert(
          'Hazard Cleared',
          'Community consensus reached! This hazard has been marked as resolved.',
        );
      } else {
        setHazards(prev =>
          prev.map(h =>
            h.id === reportId
              ? { ...h, confirmationsCount: res.confirmationsCount }
              : h,
          ),
        );
        if (selectedHazard?.id === reportId) {
          setSelectedHazard(prev =>
            prev
              ? { ...prev, confirmationsCount: res.confirmationsCount }
              : null,
          );
        }
        Alert.alert(
          res.alreadyConfirmed ? 'Already Voted Cleared' : 'Voted Cleared',
          res.alreadyConfirmed
            ? `Your cleared vote is already recorded (${res.clearedCount}/2 needed to auto-resolve).`
            : `Thanks! ${res.clearedCount}/2 unique cleared votes recorded to auto-resolve this hazard.`,
        );
      }
    } catch (err: any) {
      const msg =
        err instanceof Error &&
        err.message &&
        !err.message.startsWith('Request failed') &&
        !err.message.startsWith('Network Error')
          ? err.message
          : 'Could not submit cleared vote right now. Please check your internet connection and try again.';
      Alert.alert('Action Failed', msg);
    } finally {
      hazardVoteInFlightRef.current.delete(key);
      setVotingHazardId(prev => (prev === key ? null : prev));
    }
  };

  const getPinColor = (sev: number) => {
    if (sev >= 4) return '#EF4444';
    if (sev === 3) return '#F59E0B';
    return '#38BDF8';
  };

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case 'lighting':
        return 'lightbulb';
      case 'road_hazard':
        return 'road';
      case 'waterlogging':
        return 'droplet';
      case 'isolated_area':
        return 'eye-off';
      case 'traffic':
        return 'car';
      case 'harassment':
        return 'shield-off';
      case 'landslide':
        return 'alert-octagon';
      case 'damaged_bridge':
        return 'alert-triangle';
      case 'wildlife':
        return 'compass';
      case 'poor_coverage':
        return 'wifi-off';
      default:
        return 'alert-triangle';
    }
  };

  const nearbyHighSeverityHazard = React.useMemo(() => {
    if (!hazardAlertsEnabled || hazards.length === 0) return null;
    let closest: { hazard: HazardReport; distance: number } | null = null;
    for (const h of hazards) {
      if (h.severity < 4) continue;
      const dist = calculateDistanceMeters(
        { latitude: userLivePos.latitude, longitude: userLivePos.longitude },
        { latitude: h.latitude, longitude: h.longitude },
      );
      if (dist <= 500 && (!closest || dist < closest.distance)) {
        closest = { hazard: h, distance: dist };
      }
    }
    return closest;
  }, [
    hazardAlertsEnabled,
    hazards,
    userLivePos.latitude,
    userLivePos.longitude,
  ]);

  const mapMarkers: MapMarkerItem[] = [
    {
      id: 'user-loc',
      latitude: userLivePos.latitude,
      longitude: userLivePos.longitude,
      title: 'Your Location',
      description: userLivePos.areaName,
      isUser: true,
    },
    ...(activeRoute
      ? [
          {
            id: 'route-dest',
            latitude: activeRoute.destinationCoord.latitude,
            longitude: activeRoute.destinationCoord.longitude,
            title: activeRoute.destinationName,
            icon: 'pin',
            color: '#EF4444',
          },
        ]
      : droppedPin
        ? [
            {
              id: 'dropped-pin',
              latitude: droppedPin.latitude,
              longitude: droppedPin.longitude,
              title: droppedPin.name,
              description: `${droppedPin.latitude.toFixed(4)}, ${droppedPin.longitude.toFixed(4)}`,
              icon: 'pin',
              color: '#EF4444',
            },
          ]
        : []),
    ...(selectedCategoryFilter === 'all'
      ? hazards
      : selectedCategoryFilter === 'lighting'
        ? hazards.filter(h => h.category === 'lighting')
        : selectedCategoryFilter === 'crowd'
          ? hazards.filter(
              h =>
                h.category === 'isolated_area' ||
                (h.category as string) === 'crowd',
            )
          : selectedCategoryFilter === 'police'
            ? hazards.filter(
                h =>
                  (h as any).source === 'police_liaison' ||
                  (h.category as string) === 'police',
              )
            : selectedCategoryFilter === 'high_risk'
              ? hazards.filter(h => h.severity >= 3)
              : hazards.filter(
                  h =>
                    h.category === 'road_hazard' ||
                    h.category === 'waterlogging' ||
                    h.category === 'traffic' ||
                    h.category === 'harassment' ||
                    h.category === 'damaged_bridge' ||
                    h.category === 'landslide' ||
                    h.category === 'wildlife' ||
                    h.category === 'poor_coverage' ||
                    h.category === 'other',
                )
    ).map(item => ({
      id: item.id,
      latitude: item.latitude,
      longitude: item.longitude,
      title: item.title,
      description: `Severity: ${item.severity}/5`,
      icon: getCategoryIcon(item.category),
      color: getPinColor(item.severity),
    })),
  ];

  const categoryCounts: Partial<Record<FilterCategory, number>> = {
    all: hazards.length,
    lighting: hazards.filter(h => h.category === 'lighting').length,
    crowd: hazards.filter(
      h => h.category === 'isolated_area' || (h.category as string) === 'crowd',
    ).length,
    police: hazards.filter(
      h =>
        (h as any).source === 'police_liaison' ||
        (h.category as string) === 'police',
    ).length,
    hazard: hazards.filter(
      h =>
        h.category === 'road_hazard' ||
        h.category === 'waterlogging' ||
        h.category === 'traffic' ||
        h.category === 'harassment' ||
        h.category === 'damaged_bridge' ||
        h.category === 'landslide' ||
        h.category === 'wildlife' ||
        h.category === 'poor_coverage' ||
        h.category === 'other',
    ).length,
    high_risk: hazards.filter(h => h.severity >= 3).length,
  };

  const handleToggleSiren = async () => {
    if (isSirenActive) {
      await SirenService.stopSiren();
      setIsSirenActive(false);
    } else {
      await SirenService.startSiren();
      setIsSirenActive(true);
    }
  };

  const clearRouteAndSearch = () => {
    routeSeqRef.current++;
    searchSeqRef.current++;
    pinGeocodeSeqRef.current++;
    setIsCalculatingRoute(false);
    setIsSearching(false);
    setIsSearchFocused(false);
    setActiveRoute(null);
    setSelectedHazard(null);
    setDroppedPin(null);
    setSearchQuery('');
    setSearchResults([]);
    setVoiceNavEnabled(false);
    stopSpeaking().catch(() => {});
  };

  const handleStartSafeWalk = () => {
    if (activeRoute) {
      const dest = {
        latitude: activeRoute.destinationCoord.latitude,
        longitude: activeRoute.destinationCoord.longitude,
        name: activeRoute.destinationName,
      };
      const mode = travelMode;
      clearRouteAndSearch();
      onNavigateTab?.('SafeWalk', { destination: dest, mode });
    } else {
      const mode = travelMode;
      clearRouteAndSearch();
      onNavigateTab?.('SafeWalk', { mode });
    }
  };

  const handleCall112 = () => {
    Alert.alert(
      'Dial Emergency 112',
      'Connect directly to national police and emergency response services?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Call 112',
          style: 'destructive',
          onPress: () => Linking.openURL('tel:112').catch(() => {}),
        },
      ],
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {/* Real Full-Screen MapView with Multi-Modal Polyline */}
      <View style={styles.mapWrapper}>
        <OpenMapView
          ref={mapRef}
          center={{ latitude: coords.latitude, longitude: coords.longitude }}
          zoom={15}
          isDark={isDark}
          markers={mapMarkers}
          clusters={showHeatmap ? clusters : []}
          safePlaces={showSafePlaces ? safePlaceMarkers : []}
          polyline={activeRoute ? activeRoute.coordinates : undefined}
          alternatePolylines={
            activeRoute?.routes && activeRoute.routes.length > 1
              ? activeRoute.routes
                  .filter((_, idx) => idx !== (activeRoute.selectedRouteIndex ?? 0))
                  .map(r => ({
                    coordinates: r.coordinates,
                    color: r.label === 'safest' ? '#10B981' : '#94A3B8',
                  }))
              : undefined
          }
          polylineColor={
            travelMode === 'car'
              ? '#3B82F6'
              : travelMode === 'bicycle'
                ? '#14B8A6'
                : travelMode === 'bike'
                  ? '#10B981'
                  : travelMode === 'scooter'
                    ? '#F59E0B'
                    : '#6366F1'
          }
          polylineDash={false}
          layerSwitcherTop={
            searchOverlayHeight > 0
              ? topInset + Math.min(searchOverlayHeight, activeRoute ? 210 : 156) + 14
              : topInset + (activeRoute ? 210 : 152)
          }
          onMapPress={handleMapPress}
          onPoiPress={poi => {
            if (!poi || !Number.isFinite(poi.latitude) || !Number.isFinite(poi.longitude)) {
              return;
            }
            pinGeocodeSeqRef.current++;
            setIsSearchFocused(false);
            setSelectedHazard(null);
            setDroppedPin({
              latitude: poi.latitude,
              longitude: poi.longitude,
              name: poi.name || 'Pinned Location',
              isResolving: false,
              category: poi.category,
              cuisine: poi.cuisine,
              openingHours: poi.openingHours,
              phone: poi.phone,
            });
          }}
          onMarkerPress={markerId => {
            if (String(markerId) === 'dropped-pin') return;
            const found = hazards.find(h => String(h.id) === String(markerId));
            if (found) {
              pinGeocodeSeqRef.current++;
              setDroppedPin(null);
              setSelectedHazard(found);
            }
          }}
          style={styles.map}
        />

        {/* Floating Google Maps-Style Capsule & Quick Filter Chips */}
        <View
          style={[styles.searchOverlay, { top: topInset + 8 }]}
          pointerEvents="box-none"
          onLayout={e => {
            const isDropdownOpen =
              isSearchFocused &&
              (searchResults.length > 0 ||
                (searchQuery.trim().length < 2 && recentSearches.length > 0));
            if (isDropdownOpen) return;
            const h = Math.round(e.nativeEvent.layout.height);
            if (Math.abs(h - searchOverlayHeight) > 2) {
              setSearchOverlayHeight(h);
            }
          }}
        >
          <FloatingSearchCapsule
            placeholder={t('map_search_placeholder')}
            safetyScore={safetyScore}
            onScorePress={() => {
              if (safetyScore !== null) {
                Alert.alert(
                  `Area Safety Score: ${safetyScore}/100`,
                  `Real-time rating for ${coords.areaName || 'current location'} based on active street lighting, police presence, and community reports.`,
                  [{ text: 'Got It' }],
                );
              }
            }}
            searchQuery={searchQuery}
            onSearchChange={text => {
              suppressNextSearchRef.current = false;
              setIsSearchFocused(true);
              setSearchQuery(text);
            }}
            onFocus={() => {
              if (blurTimerRef.current) {
                clearTimeout(blurTimerRef.current);
                blurTimerRef.current = null;
              }
              setIsSearchFocused(true);
              getRecentSearches()
                .then(setRecentSearches)
                .catch(() => {});
              // Re-query immediately when refocusing an existing search term so suggestions never stay blank
              if (searchQuery.trim().length >= 2 && searchResults.length === 0) {
                if (focusSearchAbortRef.current) {
                  focusSearchAbortRef.current.abort();
                }
                const controller = new AbortController();
                focusSearchAbortRef.current = controller;
                const mySeq = ++searchSeqRef.current;
                setIsSearching(true);
                searchPlaces(
                  searchQuery.trim(),
                  {
                    latitude: userLivePos.latitude,
                    longitude: userLivePos.longitude,
                  },
                  controller.signal,
                )
                  .then(results => {
                    if (
                      mySeq === searchSeqRef.current &&
                      !controller.signal.aborted
                    ) {
                      setSearchResults(results);
                    }
                  })
                  .catch(() => {})
                  .finally(() => {
                    if (focusSearchAbortRef.current === controller) {
                      focusSearchAbortRef.current = null;
                    }
                    if (
                      mySeq === searchSeqRef.current &&
                      !controller.signal.aborted
                    ) {
                      setIsSearching(false);
                    }
                  });
              }
            }}
            onBlur={() => {
              // Slight delay so taps and scroll gestures on dropdown rows keep it open
              if (blurTimerRef.current) {
                clearTimeout(blurTimerRef.current);
              }
              blurTimerRef.current = setTimeout(() => {
                if (!isScrollingDropdownRef.current) {
                  setIsSearchFocused(false);
                }
                blurTimerRef.current = null;
              }, 220);
            }}
            onClear={() => {
              searchSeqRef.current++;
              routeSeqRef.current++;
              setIsSearching(false);
              setIsCalculatingRoute(false);
              setIsSearchFocused(false);
              setSearchQuery('');
              setSearchResults([]);
              setActiveRoute(null);
            }}
            onSubmitEditing={handleSubmitSearch}
            hasActiveDestination={activeRoute !== null}
            isLoading={isSearching}
          />

          {/* Recent Searches Dropdown (when focused & query empty) */}
          {isSearchFocused &&
            searchQuery.trim().length < 2 &&
            searchResults.length === 0 &&
            recentSearches.length > 0 && (
              <View
                style={[
                  styles.searchResultsBox,
                  {
                    backgroundColor: colors.backgroundCard,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View
                  style={[
                    styles.recentHeaderRow,
                    { borderBottomColor: colors.border },
                  ]}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <Feather name="clock" size={12} color={colors.textMuted} />
                    <Text
                      style={[
                        styles.recentHeaderTitle,
                        { color: colors.textSecondary },
                      ]}
                    >
                      {t('map_recent_searches')}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={handleClearRecentSearches}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessibilityRole="button"
                    accessibilityLabel="Clear recent searches"
                  >
                    <Text
                      style={[
                        styles.recentClearText,
                        { color: colors.primary },
                      ]}
                    >
                      {t('map_clear')}
                    </Text>
                  </TouchableOpacity>
                </View>
                <ScrollView
                  nestedScrollEnabled
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={false}
                  style={{ maxHeight: 210 }}
                  onTouchStart={() => {
                    isScrollingDropdownRef.current = true;
                    if (blurTimerRef.current) {
                      clearTimeout(blurTimerRef.current);
                      blurTimerRef.current = null;
                    }
                  }}
                  onScrollBeginDrag={() => {
                    isScrollingDropdownRef.current = true;
                  }}
                  onScrollEndDrag={() => {
                    isScrollingDropdownRef.current = false;
                  }}
                  onMomentumScrollEnd={() => {
                    isScrollingDropdownRef.current = false;
                  }}
                  onTouchEnd={() => {
                    isScrollingDropdownRef.current = false;
                  }}
                  onTouchCancel={() => {
                    isScrollingDropdownRef.current = false;
                  }}
                >
                  {recentSearches.map(item => (
                    <TouchableOpacity
                      key={`recent-${item.id}`}
                      style={[
                        styles.searchResultItem,
                        { borderBottomColor: colors.border },
                      ]}
                      onPress={() => handleSelectSearchResult(item)}
                    >
                      <Feather
                        name="clock"
                        size={14}
                        color={colors.textMuted}
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          style={[
                            styles.resultName,
                            { color: colors.textPrimary },
                          ]}
                          numberOfLines={1}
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
                      <Feather
                        name="arrow-up-left"
                        size={14}
                        color={colors.textMuted}
                      />
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            )}

          {/* Search Results Dropdown (Floating below Capsule) */}
          {isSearchFocused && searchResults.length > 0 && (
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
                style={{ maxHeight: 220 }}
                onTouchStart={() => {
                  isScrollingDropdownRef.current = true;
                  if (blurTimerRef.current) {
                    clearTimeout(blurTimerRef.current);
                    blurTimerRef.current = null;
                  }
                }}
                onScrollBeginDrag={() => {
                  isScrollingDropdownRef.current = true;
                }}
                onScrollEndDrag={() => {
                  isScrollingDropdownRef.current = false;
                }}
                onMomentumScrollEnd={() => {
                  isScrollingDropdownRef.current = false;
                }}
                onTouchEnd={() => {
                  isScrollingDropdownRef.current = false;
                }}
                onTouchCancel={() => {
                  isScrollingDropdownRef.current = false;
                }}
              >
                {searchResults.map(item => (
                  <TouchableOpacity
                    key={item.id}
                    style={[
                      styles.searchResultItem,
                      { borderBottomColor: colors.border },
                    ]}
                    onPress={() => handleSelectSearchResult(item)}
                  >
                    <Feather
                      name="map-pin"
                      size={15}
                      color="#EF4444"
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        style={[
                          styles.resultName,
                          { color: colors.textPrimary },
                        ]}
                        numberOfLines={1}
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

          {/* Hazard Quick Filter Chips Bar */}
          <HazardFilterChips
            selectedCategory={selectedCategoryFilter}
            onSelectCategory={setSelectedCategoryFilter}
            categoryCounts={categoryCounts}
          />

          {/* Safe Stops & Rate Area Utility Pills (weather & advisories moved to Home) */}
          {!activeRoute && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ marginTop: 6 }}
              contentContainerStyle={{
                paddingHorizontal: 16,
                gap: 6,
                alignItems: 'center',
              }}
            >
              <TouchableOpacity
                style={[
                  styles.mapUtilityPill,
                  {
                    backgroundColor: showSafePlaces
                      ? '#10B981'
                      : 'rgba(15, 23, 42, 0.88)',
                    borderColor: showSafePlaces
                      ? '#34D399'
                      : 'rgba(255,255,255,0.16)',
                  },
                ]}
                onPress={() => setShowSafePlaces(prev => !prev)}
                activeOpacity={0.85}
              >
                <Feather
                  name="shield"
                  size={12}
                  color={showSafePlaces ? '#FFFFFF' : '#10B981'}
                />
                <Text style={styles.mapUtilityPillText} numberOfLines={1}>
                  {showSafePlaces
                    ? `${t('map_safe_stops')} (${safePlaceMarkers.length})`
                    : t('map_safe_stops')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.mapUtilityPill,
                  {
                    backgroundColor: 'rgba(15, 23, 42, 0.88)',
                    borderColor: 'rgba(255,255,255,0.16)',
                  },
                ]}
                onPress={() => {
                  if (isGuest) {
                    setShowGuestGuardModal(true);
                    return;
                  }
                  setShowPlaceAuditModal(true);
                }}
                activeOpacity={0.85}
              >
                <Feather name="star" size={12} color="#F59E0B" />
                <Text style={styles.mapUtilityPillText} numberOfLines={1}>
                  {t('map_rate_area')}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          )}

          {/* Turn-by-Turn Next Direction Banner (Google Maps obsidian/emerald style) */}
          {activeRoute && !selectedHazard && searchResults.length === 0 && !isSearchFocused && (() => {
            const shownStep =
              activeRoute.steps?.[navStepIndex] ?? activeRoute.steps?.[0];
            const shownDist =
              navDistanceToTurnM ?? shownStep?.distanceM ?? 0;
            return (
              <View style={styles.nextStepBanner}>
                <View style={styles.nextStepIconBox}>
                  <Feather
                    name={getManeuverIcon(shownStep?.maneuver)}
                    size={20}
                    color="#34D399"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.nextStepInstruction} numberOfLines={2}>
                    {shownStep?.instruction ||
                      `Head toward ${activeRoute.destinationName}`}
                  </Text>
                  <Text style={styles.nextStepMeta} numberOfLines={1}>
                    {shownDist > 0 ? `In ${formatDistance(shownDist)} • ` : ''}
                    {formatDistance(activeRoute.distanceMeters)} •{' '}
                    {formatDurationText(getActiveRouteEtaSeconds())}
                    {voiceNavEnabled ? ` • ${t('map_voice_on')}` : ''}
                  </Text>
                </View>
                <TouchableOpacity
                  style={[
                    styles.nextStepVoiceBtn,
                    voiceNavEnabled && styles.nextStepVoiceBtnActive,
                  ]}
                  onPress={handleToggleVoiceNav}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel={
                    voiceNavEnabled
                      ? 'Mute voice directions'
                      : 'Start live voice directions'
                  }
                >
                  <Feather
                    name={voiceNavEnabled ? 'volume-2' : 'volume-x'}
                    size={16}
                    color={voiceNavEnabled ? '#FFFFFF' : '#E2E8F0'}
                  />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.nextStepCloseBtn}
                  onPress={clearRouteAndSearch}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel="Close route directions"
                >
                  <Feather name="x" size={16} color="#E2E8F0" />
                </TouchableOpacity>
              </View>
            );
          })()}
        {/* Offline Queued Hazard Reports Sync Banner */}
        {pendingSyncCount > 0 && (
          <View style={styles.offlineSyncBanner}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                flex: 1,
              }}
            >
              <Feather name="alert-triangle" size={14} color="#F59E0B" />
              <Text style={styles.offlineSyncText} numberOfLines={1}>
                {pendingSyncCount} hazard report
                {pendingSyncCount > 1 ? 's' : ''} queued offline
              </Text>
            </View>
            <TouchableOpacity
              style={styles.offlineSyncBtn}
              onPress={handleSyncPending}
              disabled={isSyncingPending}
              activeOpacity={0.8}
            >
              {isSyncingPending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.offlineSyncBtnText}>Sync Now</Text>
              )}
            </TouchableOpacity>
          </View>
        )}

        {/* Nearby High-Severity Hazard Alert Banner (controlled by Settings toggle) */}
        {hazardAlertsEnabled &&
          nearbyHighSeverityHazard &&
          !dismissedHazardBannerIds.has(
            String(nearbyHighSeverityHazard.hazard.id),
          ) &&
          !selectedHazard &&
          !activeRoute && (
            <TouchableOpacity
              style={[
                styles.offlineSyncBanner,
                {
                  backgroundColor: '#7F1D1D',
                  borderColor: '#EF4444',
                },
              ]}
              activeOpacity={0.85}
              onPress={() => setSelectedHazard(nearbyHighSeverityHazard.hazard)}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  flex: 1,
                  paddingRight: 8,
                }}
              >
                <Feather name="alert-octagon" size={14} color="#FCA5A5" />
                <Text
                  style={[styles.offlineSyncText, { color: '#FEE2E2' }]}
                  numberOfLines={1}
                >
                  High-risk nearby (
                  {formatDistance(nearbyHighSeverityHazard.distance)}):{' '}
                  {nearbyHighSeverityHazard.hazard.title}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() =>
                  setDismissedHazardBannerIds(prev => {
                    const next = new Set(prev);
                    next.add(String(nearbyHighSeverityHazard.hazard.id));
                    return next;
                  })
                }
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Feather name="x" size={14} color="#FCA5A5" />
              </TouchableOpacity>
            </TouchableOpacity>
          )}

        {/* Loading Pill */}
        {loading && (
          <View
            style={[
              styles.loadingPill,
              {
                backgroundColor: colors.backgroundCard,
                borderColor: colors.border,
              },
            ]}
          >
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={[styles.loadingText, { color: colors.textPrimary }]}>
              Scanning safety radar...
            </Text>
          </View>
        )}
        </View>

        {/* Heatmap Toggle & Recenter GPS Floating Buttons (hidden while viewing a hazard card) */}
        {!selectedHazard && (
          <>
            {!activeRoute && (
              <TouchableOpacity
                style={[
                  styles.heatmapFab,
                  {
                    backgroundColor: showHeatmap ? '#EF4444' : colors.backgroundCard,
                    borderColor: showHeatmap ? '#DC2626' : colors.border,
                    bottom: 24,
                  },
                ]}
                onPress={() => setShowHeatmap(prev => !prev)}
                activeOpacity={0.85}
              >
                <Feather
                  name="activity"
                  size={16}
                  color={showHeatmap ? '#FFFFFF' : '#EF4444'}
                />
                <Text
                  style={[
                    styles.heatmapFabText,
                    { color: showHeatmap ? '#FFFFFF' : colors.textPrimary },
                  ]}
                >
                  {showHeatmap ? 'Heatmap: ON' : 'Heatmap'}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[
                styles.recenterFab,
                {
                  backgroundColor: colors.backgroundCard,
                  borderColor: colors.border,
                  bottom: activeRoute
                    ? routeCardHeight + 28
                    : droppedPin && !selectedHazard
                      ? 168
                      : 96,
                },
              ]}
              onPress={recenterMap}
              activeOpacity={0.85}
            >
              <Feather name="crosshair" size={18} color={colors.primary} />
            </TouchableOpacity>
          </>
        )}
      </View>

      {/* Selected Hazard Card Sheet */}
      {selectedHazard && (
        <View
          style={[
            styles.bottomCard,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          <View style={styles.bottomCardHeader}>
            <View style={styles.badgeRow}>
              <View
                style={[
                  styles.sevBadge,
                  {
                    backgroundColor:
                      getPinColor(selectedHazard.severity) + '20',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.sevBadgeText,
                    { color: getPinColor(selectedHazard.severity) },
                  ]}
                >
                  SEVERITY {selectedHazard.severity}/5
                </Text>
              </View>
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
              >
                <Feather name="check" size={12} color={colors.textSecondary} />
                <Text
                  style={[
                    styles.confirmationsText,
                    { color: colors.textSecondary },
                  ]}
                >
                  {selectedHazard.confirmationsCount || 0} verifications
                </Text>
              </View>
            </View>

            <TouchableOpacity
              onPress={() => setSelectedHazard(null)}
              style={styles.cardCloseBtn}
              hitSlop={10}
            >
              <Feather name="x" size={18} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
            {selectedHazard.title}
          </Text>
          {selectedHazard.description ? (
            <Text
              style={[styles.cardDesc, { color: colors.textSecondary }]}
              numberOfLines={2}
            >
              {selectedHazard.description}
            </Text>
          ) : null}

          {/* Photo Proof Evidence */}
          {selectedHazard.photoUrl || (selectedHazard as any).photo_url ? (
            <View style={styles.hazardPhotoWrapper}>
              <Image
                source={{
                  uri:
                    selectedHazard.photoUrl ||
                    (selectedHazard as any).photo_url,
                }}
                style={styles.hazardPhoto}
                resizeMode="cover"
              />
              <View
                style={[
                  styles.hazardPhotoBadge,
                  { flexDirection: 'row', alignItems: 'center', gap: 4 },
                ]}
              >
                <Feather name="camera" size={11} color="#FFFFFF" />
                <Text style={styles.hazardPhotoBadgeText}>
                  Photo Evidence
                </Text>
              </View>
            </View>
          ) : null}

          {/* Voting Action Row: Still Present vs Resolved + Show Route */}
          <View style={styles.cardActionRow}>
            <TouchableOpacity
              style={[
                styles.confirmBtn,
                {
                  backgroundColor: colors.primary,
                  flexDirection: 'row',
                  justifyContent: 'center',
                  alignItems: 'center',
                  gap: 5,
                  opacity: votingHazardId === String(selectedHazard.id) ? 0.6 : 1,
                },
              ]}
              disabled={votingHazardId === String(selectedHazard.id)}
              onPress={() => handleConfirmHazard(selectedHazard.id)}
            >
              <Feather name="alert-triangle" size={12} color="#FFFFFF" />
              <Text style={styles.confirmBtnText}>Still Present (+1)</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.resolveBtn,
                {
                  borderColor: '#10B981',
                  flexDirection: 'row',
                  justifyContent: 'center',
                  alignItems: 'center',
                  gap: 5,
                  opacity: votingHazardId === String(selectedHazard.id) ? 0.6 : 1,
                },
              ]}
              disabled={votingHazardId === String(selectedHazard.id)}
              onPress={() => handleResolveHazard(selectedHazard.id)}
            >
              <Feather name="check-circle" size={12} color="#10B981" />
              <Text style={styles.resolveBtnText}>Resolved</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.routeHazardBtn,
                {
                  borderColor: colors.primary,
                  flexDirection: 'row',
                  justifyContent: 'center',
                  alignItems: 'center',
                  gap: 5,
                },
              ]}
              onPress={() => {
                plotRouteTo({
                  latitude: selectedHazard.latitude,
                  longitude: selectedHazard.longitude,
                  name: selectedHazard.title,
                });
                setSelectedHazard(null);
              }}
            >
              <Feather name="navigation" size={12} color={colors.primary} />
              <Text
                style={[styles.routeHazardBtnText, { color: colors.primary }]}
              >
                Route
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Multi-Modal Path Routing Card (Car, 2-Wheeler, Walk) */}
      {activeRoute && !selectedHazard && (
        <View
          onLayout={e => {
            const h = Math.round(e.nativeEvent.layout.height);
            if (h > 0 && Math.abs(h - routeCardHeight) > 2) {
              setRouteCardHeight(h);
            }
          }}
          style={[
            styles.routeCard,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          <View style={styles.routeHeader}>
            <View style={{ flex: 1 }}>
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
              >
                <Feather name="map-pin" size={15} color="#EF4444" />
                <Text
                  style={[
                    styles.routeDestTitle,
                    { color: colors.textPrimary, flex: 1 },
                  ]}
                  numberOfLines={1}
                >
                  {activeRoute.destinationName}
                </Text>
              </View>
              <Text
                style={[
                  styles.routeDistanceSub,
                  { color: colors.textSecondary },
                ]}
              >
                Distance: {formatDistance(activeRoute.distanceMeters)}
                {isCalculatingRoute ? ' • Calculating...' : ''}
              </Text>
              {(activeRoute.safetyScore != null ||
                activeRoute.etaFactors?.weatherLabel ||
                (activeRoute.etaFactors?.trafficLabel &&
                  activeRoute.etaFactors.trafficLabel !== 'Normal')) && (
                <View style={styles.etaBadgesRow}>
                  {activeRoute.safetyScore != null && (
                    <View
                      style={[
                        styles.etaChip,
                        {
                          backgroundColor:
                            activeRoute.safetyScore >= 75
                              ? 'rgba(16, 185, 129, 0.16)'
                              : activeRoute.safetyScore >= 50
                                ? 'rgba(245, 158, 11, 0.16)'
                                : 'rgba(239, 68, 68, 0.16)',
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.etaChipText,
                          {
                            color:
                              activeRoute.safetyScore >= 75
                                ? isDark
                                  ? '#10B981'
                                  : '#047857'
                                : activeRoute.safetyScore >= 50
                                  ? isDark
                                    ? '#F59E0B'
                                    : '#B45309'
                                  : isDark
                                    ? '#EF4444'
                                    : '#B91C1C',
                          },
                        ]}
                      >
                        Path Safety {activeRoute.safetyScore}/100
                      </Text>
                    </View>
                  )}
                  {activeRoute.etaFactors?.trafficLabel &&
                    activeRoute.etaFactors.trafficLabel !== 'Normal' && (
                      <View
                        style={[
                          styles.etaChip,
                          {
                            backgroundColor:
                              activeRoute.etaFactors.trafficLabel === 'Free-flow'
                                ? 'rgba(56, 189, 248, 0.16)'
                                : activeRoute.etaFactors.trafficLabel === 'Heavy rush'
                                  ? 'rgba(239, 68, 68, 0.16)'
                                  : 'rgba(245, 158, 11, 0.16)',
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.etaChipText,
                            {
                              color:
                                activeRoute.etaFactors.trafficLabel === 'Free-flow'
                                  ? isDark
                                    ? '#38BDF8'
                                    : '#0369A1'
                                  : activeRoute.etaFactors.trafficLabel === 'Heavy rush'
                                    ? isDark
                                      ? '#F87171'
                                      : '#B91C1C'
                                    : isDark
                                      ? '#FBBF24'
                                      : '#B45309',
                            },
                          ]}
                        >
                          {activeRoute.etaFactors.trafficLabel}
                        </Text>
                      </View>
                    )}
                  {activeRoute.etaFactors?.weatherLabel && (
                    <View
                      style={[
                        styles.etaChip,
                        { backgroundColor: 'rgba(59, 130, 246, 0.16)' },
                      ]}
                    >
                      <Text
                        style={[
                          styles.etaChipText,
                          { color: isDark ? '#60A5FA' : '#1D4ED8' },
                        ]}
                      >
                        {activeRoute.etaFactors.weatherLabel}
                      </Text>
                    </View>
                  )}
                </View>
              )}
              {activeRoute.warning ? (
                <View
                  style={[
                    styles.routeWarningStrip,
                    {
                      backgroundColor: isDark
                        ? 'rgba(245, 158, 11, 0.14)'
                        : '#FFFBEB',
                      borderColor: isDark
                        ? 'rgba(245, 158, 11, 0.35)'
                        : '#FDE68A',
                    },
                  ]}
                >
                  <Feather
                    name="alert-triangle"
                    size={12}
                    color={isDark ? '#FBBF24' : '#B45309'}
                  />
                  <Text
                    style={[
                      styles.routeWarningText,
                      { color: isDark ? '#FDE68A' : '#92400E' },
                    ]}
                    numberOfLines={2}
                  >
                    {activeRoute.warning}
                  </Text>
                </View>
              ) : null}
            </View>
            <TouchableOpacity
              style={[
                styles.closeRouteBtn,
                {
                  backgroundColor: colors.backgroundInput,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                },
              ]}
              onPress={() => {
                clearRouteAndSearch();
              }}
            >
              <Feather name="x" size={12} color={colors.textSecondary} />
              <Text
                style={[
                  styles.closeRouteBtnText,
                  { color: colors.textSecondary },
                ]}
              >
                Clear
              </Text>
            </TouchableOpacity>
          </View>

          {/* Selectable Alternative Path Options (Safest · Fastest · Alt) */}
          {activeRoute.routes && activeRoute.routes.length > 1 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.altRoutesRow}
              style={{ marginBottom: 10 }}
            >
              {activeRoute.routes.map((opt, idx) => {
                const isSelected = (activeRoute.selectedRouteIndex ?? 0) === idx;
                const badgeLabel =
                  opt.label === 'safest'
                    ? 'Safest'
                    : opt.label === 'fastest'
                      ? 'Fastest'
                      : `Path ${idx + 1}`;
                const badgeColor =
                  opt.label === 'safest'
                    ? '#10B981'
                    : opt.label === 'fastest'
                      ? '#3B82F6'
                      : '#94A3B8';
                return (
                  <TouchableOpacity
                    key={`${opt.label || 'alt'}-${idx}-${opt.distanceM}`}
                    activeOpacity={0.82}
                    onPress={() => handleSelectAlternativeRoute(idx)}
                    style={[
                      styles.altRoutePill,
                      {
                        backgroundColor: isSelected
                          ? isDark
                            ? 'rgba(79, 70, 229, 0.24)'
                            : 'rgba(79, 70, 229, 0.1)'
                          : colors.backgroundInput,
                        borderColor: isSelected ? badgeColor : colors.border,
                      },
                    ]}
                  >
                    <View style={styles.altRouteTop}>
                      <Text
                        style={[styles.altRouteLabel, { color: badgeColor }]}
                      >
                        {badgeLabel}
                      </Text>
                      <Text
                        style={[
                          styles.altRouteScore,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {opt.safety?.score ?? 100}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.altRouteMeta,
                        { color: colors.textSecondary },
                      ]}
                    >
                      {formatDurationText(opt.durationS)} •{' '}
                      {formatDistance(Math.round(opt.distanceM))}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}

          {/* Transport Mode Options: Walk, Bicycle, Bike, Car */}
          <View style={styles.modeTabsRow}>
            {/* Walk Mode */}
            <TouchableOpacity
              style={[
                styles.modeTab,
                {
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                },
                travelMode === 'walk' && styles.modeTabActiveWalk,
              ]}
              onPress={() => {
                if (activeRoute) {
                  plotRouteTo(
                    {
                      latitude: activeRoute.destinationCoord.latitude,
                      longitude: activeRoute.destinationCoord.longitude,
                      name: activeRoute.destinationName,
                    },
                    'walk',
                  );
                }
              }}
              activeOpacity={0.8}
            >
              <FontAwesome5
                name="walking"
                size={16}
                color={travelMode === 'walk' ? '#FFFFFF' : colors.textSecondary}
              />
              <Text
                style={[
                  styles.modeTabTitle,
                  { color: colors.textSecondary },
                  travelMode === 'walk' && styles.modeTabTitleActive,
                ]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.15}
              >
                Walk
              </Text>
              <Text
                style={[
                  styles.modeTabEta,
                  { color: colors.textPrimary },
                  travelMode === 'walk' && styles.modeTabEtaActive,
                ]}
              >
                {formatDurationText(activeRoute.travelTimes.walkSeconds)}
              </Text>
            </TouchableOpacity>

            {/* Bicycle Mode */}
            <TouchableOpacity
              style={[
                styles.modeTab,
                {
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                },
                travelMode === 'bicycle' && styles.modeTabActiveBicycle,
              ]}
              onPress={() => {
                if (activeRoute) {
                  plotRouteTo(
                    {
                      latitude: activeRoute.destinationCoord.latitude,
                      longitude: activeRoute.destinationCoord.longitude,
                      name: activeRoute.destinationName,
                    },
                    'bicycle',
                  );
                }
              }}
              activeOpacity={0.8}
            >
              <FontAwesome5
                name="bicycle"
                size={16}
                color={
                  travelMode === 'bicycle' ? '#FFFFFF' : colors.textSecondary
                }
              />
              <Text
                style={[
                  styles.modeTabTitle,
                  { color: colors.textSecondary },
                  travelMode === 'bicycle' && styles.modeTabTitleActive,
                ]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.15}
              >
                Bicycle
              </Text>
              <Text
                style={[
                  styles.modeTabEta,
                  { color: colors.textPrimary },
                  travelMode === 'bicycle' && styles.modeTabEtaActive,
                ]}
              >
                {formatDurationText(
                  activeRoute.travelTimes.bicycleSeconds ??
                    Math.max(
                      60,
                      Math.round(activeRoute.travelTimes.walkSeconds * 0.42),
                    ),
                )}
              </Text>
            </TouchableOpacity>

            {/* 2-Wheeler / Bike (Motorcycle) Mode */}
            <TouchableOpacity
              style={[
                styles.modeTab,
                {
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                },
                travelMode === 'bike' && styles.modeTabActiveBike,
              ]}
              onPress={() => {
                if (activeRoute) {
                  plotRouteTo(
                    {
                      latitude: activeRoute.destinationCoord.latitude,
                      longitude: activeRoute.destinationCoord.longitude,
                      name: activeRoute.destinationName,
                    },
                    'bike',
                  );
                }
              }}
              activeOpacity={0.8}
            >
              <FontAwesome5
                name="motorcycle"
                size={16}
                color={travelMode === 'bike' ? '#FFFFFF' : colors.textSecondary}
              />
              <Text
                style={[
                  styles.modeTabTitle,
                  { color: colors.textSecondary },
                  travelMode === 'bike' && styles.modeTabTitleActive,
                ]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.15}
              >
                Bike
              </Text>
              <Text
                style={[
                  styles.modeTabEta,
                  { color: colors.textPrimary },
                  travelMode === 'bike' && styles.modeTabEtaActive,
                ]}
              >
                {formatDurationText(activeRoute.travelTimes.bikeSeconds)}
              </Text>
            </TouchableOpacity>

            {/* Car Mode */}
            <TouchableOpacity
              style={[
                styles.modeTab,
                {
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                },
                travelMode === 'car' && styles.modeTabActiveCar,
              ]}
              onPress={() => {
                if (activeRoute) {
                  plotRouteTo(
                    {
                      latitude: activeRoute.destinationCoord.latitude,
                      longitude: activeRoute.destinationCoord.longitude,
                      name: activeRoute.destinationName,
                    },
                    'car',
                  );
                }
              }}
              activeOpacity={0.8}
            >
              <FontAwesome5
                name="car"
                size={16}
                color={travelMode === 'car' ? '#FFFFFF' : colors.textSecondary}
              />
              <Text
                style={[
                  styles.modeTabTitle,
                  { color: colors.textSecondary },
                  travelMode === 'car' && styles.modeTabTitleActive,
                ]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.15}
              >
                Car
              </Text>
              <Text
                style={[
                  styles.modeTabEta,
                  { color: colors.textPrimary },
                  travelMode === 'car' && styles.modeTabEtaActive,
                ]}
              >
                {formatDurationText(activeRoute.travelTimes.carSeconds)}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Action below modes: Live escorted journey CTA for ALL 4 modes */}
          <View style={styles.trafficNoteRow}>
            <Text
              style={[
                styles.trafficNoteText,
                { color: colors.textSecondary, marginBottom: 8 },
              ]}
            >
              Live GPS escort, voice turns & instant SOS ready when you start.
            </Text>
          </View>
          <TouchableOpacity
            disabled={isCalculatingRoute}
            style={[
              styles.startSafeWalkBtn,
              {
                opacity: isCalculatingRoute ? 0.65 : 1,
                backgroundColor:
                  travelMode === 'car'
                    ? '#2563EB'
                    : travelMode === 'bicycle'
                      ? '#0D9488'
                      : travelMode === 'bike'
                        ? '#059669'
                        : colors.primary,
                flexDirection: 'row',
                justifyContent: 'center',
                alignItems: 'center',
                gap: 8,
              },
            ]}
            onPress={() => {
              if (isCalculatingRoute) return;
              const dest = {
                latitude: activeRoute.destinationCoord.latitude,
                longitude: activeRoute.destinationCoord.longitude,
                name: activeRoute.destinationName,
              };
              const mode = travelMode;
              clearRouteAndSearch();
              onNavigateTab?.('SafeWalk', { destination: dest, mode });
            }}
            activeOpacity={0.85}
          >
            {isCalculatingRoute ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Feather name="shield" size={16} color="#FFFFFF" />
            )}
            <Text style={styles.startSafeWalkBtnText}>
              {isCalculatingRoute
                ? 'Updating route...'
                : travelMode === 'car'
                  ? 'Start Safe Drive'
                  : travelMode === 'walk'
                    ? 'Start Safe Walk'
                    : 'Start Safe Ride'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Report Hazard Modal (Authenticated Users) */}
      <ReportHazardModal
        visible={showReportModal}
        onClose={() => setShowReportModal(false)}
        coordinates={{
          latitude: userLivePos.latitude,
          longitude: userLivePos.longitude,
        }}
        onReportCreated={newRep => {
          setHazards(prev => [newRep, ...prev.filter(h => h.id !== newRep.id)]);
          setSelectedHazard(newRep);
        }}
      />

      {/* LOC-4: SafetiPin 9-Factor Place Audit Modal */}
      <PlaceAuditModal
        visible={showPlaceAuditModal}
        coordinates={{
          latitude: userLivePos.latitude,
          longitude: userLivePos.longitude,
        }}
        onClose={() => setShowPlaceAuditModal(false)}
      />

      {/* Guest Mode Guard Modal */}
      <Modal
        visible={showGuestGuardModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowGuestGuardModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.guestModalCard,
              {
                backgroundColor: colors.backgroundCard,
                borderColor: colors.border,
              },
            ]}
          >
            <View style={styles.guestIconCircle}>
              <Feather name="shield" size={24} color="#10B981" />
            </View>

            <Text
              style={[styles.guestModalTitle, { color: colors.textPrimary }]}
            >
              Citizen Account Required
            </Text>

            <Text
              style={[
                styles.guestModalSubtitle,
                { color: colors.textSecondary },
              ]}
            >
              In Guest Mode you can view all live safety reports and radars. To
              pin new hazards or verify reports, please sign in or create a
              verified account to protect the community from false reports.
            </Text>

            <View style={styles.guestModalBtnGroup}>
              <TouchableOpacity
                style={[
                  styles.guestAuthBtn,
                  { backgroundColor: colors.primary },
                ]}
                onPress={() => {
                  setShowGuestGuardModal(false);
                  navigation.navigate('AccountSelect');
                }}
              >
                <Text style={styles.guestAuthBtnText}>
                  Sign In / Create Account
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.guestCancelBtn}
                onPress={() => setShowGuestGuardModal(false)}
              >
                <Text
                  style={[
                    styles.guestCancelBtnText,
                    { color: colors.textMuted },
                  ]}
                >
                  Continue Browsing
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Dropped Pin Card Sheet */}
      {droppedPin && !selectedHazard && !activeRoute && (
        <View
          style={[
            styles.bottomCard,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          <View style={styles.bottomCardHeader}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                flex: 1,
                paddingRight: 8,
              }}
            >
              <Feather name="map-pin" size={16} color="#EF4444" />
              <View style={{ flex: 1 }}>
                <Text
                  style={[styles.cardTitle, { color: colors.textPrimary, marginBottom: 2 }]}
                  numberOfLines={1}
                >
                  {droppedPin.name}
                </Text>
                <Text
                  style={[
                    styles.confirmationsText,
                    { color: colors.textSecondary, textTransform: droppedPin.category ? 'capitalize' : 'none' },
                  ]}
                  numberOfLines={1}
                >
                  {droppedPin.isResolving
                    ? 'Finding place name...'
                    : droppedPin.category
                      ? [
                          droppedPin.category,
                          droppedPin.cuisine,
                          droppedPin.openingHours,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : `${droppedPin.latitude.toFixed(5)}, ${droppedPin.longitude.toFixed(5)}`}
                </Text>
              </View>
            </View>
            <TouchableOpacity
              style={styles.cardCloseBtn}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityLabel="Remove pinned location"
              onPress={() => {
                pinGeocodeSeqRef.current++;
                setDroppedPin(null);
              }}
            >
              <Feather name="x" size={18} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <View style={styles.cardActionRow}>
            {Boolean(droppedPin.phone) && (
              <TouchableOpacity
                style={[
                  styles.resolveBtn,
                  {
                    flex: 0.9,
                    borderColor: '#38BDF8',
                    backgroundColor: 'rgba(56, 189, 248, 0.12)',
                    flexDirection: 'row',
                    justifyContent: 'center',
                    alignItems: 'center',
                    gap: 5,
                  },
                ]}
                onPress={() => {
                  const tel = String(droppedPin.phone || '').replace(/[^+\d]/g, '');
                  if (tel.length >= 3) {
                    Linking.openURL(`tel:${tel}`).catch(() => {});
                  }
                }}
              >
                <Feather name="phone" size={13} color="#38BDF8" />
                <Text style={[styles.resolveBtnText, { color: '#38BDF8' }]}>
                  Call
                </Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[
                styles.confirmBtn,
                {
                  backgroundColor: colors.primary,
                  flexDirection: 'row',
                  justifyContent: 'center',
                  alignItems: 'center',
                  gap: 6,
                },
              ]}
              onPress={() => {
                const target = {
                  latitude: droppedPin.latitude,
                  longitude: droppedPin.longitude,
                  name:
                    droppedPin.name === 'Pinned Location'
                      ? `Pin (${droppedPin.latitude.toFixed(4)}, ${droppedPin.longitude.toFixed(4)})`
                      : droppedPin.name,
                };
                pinGeocodeSeqRef.current++;
                setDroppedPin(null);
                plotRouteTo(target);
              }}
            >
              <Feather name="navigation" size={13} color="#FFFFFF" />
              <Text style={styles.confirmBtnText}>Route</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.resolveBtn,
                {
                  flex: 1.5,
                  borderColor: '#10B981',
                  flexDirection: 'row',
                  justifyContent: 'center',
                  alignItems: 'center',
                  gap: 6,
                },
              ]}
              onPress={() => {
                const dest = {
                  latitude: droppedPin.latitude,
                  longitude: droppedPin.longitude,
                  name:
                    droppedPin.name === 'Pinned Location'
                      ? `Pin (${droppedPin.latitude.toFixed(4)}, ${droppedPin.longitude.toFixed(4)})`
                      : droppedPin.name,
                };
                const mode = travelMode;
                clearRouteAndSearch();
                onNavigateTab?.('SafeWalk', { destination: dest, mode });
              }}
            >
              <Feather name="shield" size={13} color="#10B981" />
              <Text style={styles.resolveBtnText}>Safe Walk / Ride</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Persistent Safety FAB & Sliding Quick Action Drawer (hidden while viewing a hazard card, dropped pin, or route options card) */}
      {!selectedHazard && !droppedPin && !activeRoute && (
        <SafetyFabDrawer
          onTriggerFakeCall={() => setShowFakeCall(true)}
          onToggleSiren={handleToggleSiren}
          isSirenActive={isSirenActive}
          onStartSafeWalk={handleStartSafeWalk}
          onPinHazard={handlePinHazardPress}
          onOpenCalculatorDecoy={() => setShowDecoyCalculator(true)}
          onCall112={handleCall112}
          bottomOffset={24}
        />
      )}

      {/* Discrete Decoy Modals */}
      <FakeCallModal
        visible={showFakeCall}
        onClose={() => setShowFakeCall(false)}
      />
      <CalculatorDecoyModal
        visible={showDecoyCalculator}
        onClose={() => setShowDecoyCalculator(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  topHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 48,
    paddingBottom: 14,
    borderBottomWidth: 1,
    zIndex: 10,
  },
  headerInfo: { flex: 1, marginRight: 10 },
  headerTitle: { fontSize: 20, fontWeight: '900' },
  headerSubtitle: { fontSize: 11, marginTop: 2 },
  pinBtn: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 12 },
  pinBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 12 },
  mapWrapper: { flex: 1, position: 'relative' },
  map: { ...(StyleSheet.absoluteFill as object) },

  // Floating Google Maps Location Search Bar
  searchOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 30,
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
    marginHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    elevation: 12,
    zIndex: 50,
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
  recentHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: 1,
  },
  recentHeaderTitle: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  recentClearText: {
    fontSize: 12,
    fontWeight: '800',
  },
  mapUtilityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderWidth: 1,
    minHeight: 30,
  },
  mapUtilityPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  nextStepBanner: {
    marginHorizontal: 16,
    marginTop: 8,
    backgroundColor: '#064E3B',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#10B981',
    paddingHorizontal: 12,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    elevation: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.32,
    shadowRadius: 8,
  },
  nextStepIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(16, 185, 129, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextStepInstruction: {
    color: '#F8FAFC',
    fontSize: 13.5,
    fontWeight: '800',
    lineHeight: 18,
  },
  nextStepMeta: {
    color: '#A7F3D0',
    fontSize: 11.5,
    fontWeight: '700',
    marginTop: 2,
  },
  nextStepVoiceBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  nextStepVoiceBtnActive: {
    backgroundColor: '#10B981',
  },
  nextStepCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Category Filter Chips styles
  categoryFilterRow: {
    marginTop: 8,
  },
  categoryFilterContent: {
    gap: 8,
    paddingRight: 12,
  },
  categoryFilterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
  },
  categoryFilterChipIcon: {
    fontSize: 13,
    marginRight: 5,
  },
  categoryFilterChipText: {
    fontSize: 12,
  },

  heatmapFab: {
    position: 'absolute',
    left: 20,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    gap: 6,
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
  },
  heatmapFabIcon: { fontSize: 16 },
  heatmapFabText: { fontSize: 12, fontWeight: '800' },
  recenterFab: {
    position: 'absolute',
    bottom: 24,
    right: 20,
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
  },
  recenterIcon: { fontSize: 20 },
  loadingPill: {
    alignSelf: 'center',
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    elevation: 4,
    zIndex: 20,
  },
  loadingText: { fontSize: 12, fontWeight: '600' },
  bottomCard: {
    position: 'absolute',
    bottom: 20,
    left: 20,
    right: 20,
    borderRadius: 18,
    borderWidth: 1,
    padding: 18,
    elevation: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
  },
  bottomCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sevBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  sevBadgeText: { fontSize: 10, fontWeight: '800' },
  confirmationsText: { fontSize: 11, fontWeight: '600' },
  cardCloseBtn: { padding: 4 },
  cardCloseText: { fontSize: 16, fontWeight: '700' },
  cardTitle: { fontSize: 16, fontWeight: '800', marginBottom: 4 },
  cardDesc: { fontSize: 12, lineHeight: 16, marginBottom: 12 },
  cardActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  confirmBtn: {
    flex: 2,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  confirmBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 12 },
  resolveBtn: {
    flex: 1,
    borderWidth: 1,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
  },
  resolveBtnText: { color: '#10B981', fontWeight: '800', fontSize: 12 },

  // Guest Guard Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  guestModalCard: {
    width: '100%',
    borderRadius: 24,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    elevation: 12,
  },
  guestIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(56, 189, 248, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  guestIconEmoji: { fontSize: 32 },
  guestModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 8,
  },
  guestModalSubtitle: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    marginBottom: 24,
  },
  guestModalBtnGroup: { width: '100%', gap: 10 },
  guestAuthBtn: {
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  guestAuthBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 14,
  },
  guestCancelBtn: {
    paddingVertical: 10,
    alignItems: 'center',
  },
  guestCancelBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  hazardPhotoWrapper: {
    marginVertical: 10,
    borderRadius: 12,
    overflow: 'hidden',
    position: 'relative',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  hazardPhoto: {
    width: '100%',
    height: 120,
    borderRadius: 12,
  },
  hazardPhotoBadge: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  hazardPhotoBadgeText: {
    color: '#38BDF8',
    fontSize: 10,
    fontWeight: '800',
  },
  routeHazardBtn: {
    flex: 1,
    borderWidth: 1,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
    backgroundColor: 'rgba(79, 70, 229, 0.12)',
  },
  routeHazardBtnText: {
    fontWeight: '800',
    fontSize: 12,
  },

  // Multi-Modal Path Routing Bottom Card
  routeCard: {
    position: 'absolute',
    bottom: 20,
    left: 16,
    right: 16,
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    elevation: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.4,
    shadowRadius: 10,
    zIndex: 40,
  },
  routeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  routeDestTitle: {
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 2,
  },
  routeDistanceSub: {
    fontSize: 12,
    fontWeight: '600',
  },
  etaBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 5,
  },
  etaChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  etaChipText: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  routeWarningStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  routeWarningText: {
    flex: 1,
    fontSize: 10.5,
    fontWeight: '600',
    lineHeight: 14,
  },
  altRoutesRow: {
    flexDirection: 'row',
    gap: 8,
    paddingRight: 4,
  },
  altRoutePill: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: 1.5,
    minWidth: 106,
  },
  altRouteTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 2,
  },
  altRouteLabel: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  altRouteScore: {
    fontSize: 10,
    fontWeight: '700',
    color: '#CBD5E1',
  },
  altRouteMeta: {
    fontSize: 10,
    fontWeight: '600',
    color: '#94A3B8',
  },
  closeRouteBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  closeRouteBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#94A3B8',
  },
  modeTabsRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 12,
  },
  modeTab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    paddingHorizontal: 3,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
  },
  modeTabActiveCar: {
    backgroundColor: '#2563EB',
    borderColor: '#3B82F6',
    elevation: 4,
  },
  modeTabActiveBike: {
    backgroundColor: '#059669',
    borderColor: '#10B981',
    elevation: 4,
  },
  modeTabActiveBicycle: {
    backgroundColor: '#0D9488',
    borderColor: '#14B8A6',
    elevation: 4,
  },
  modeTabActiveWalk: {
    backgroundColor: '#4F46E5',
    borderColor: '#6366F1',
    elevation: 4,
  },
  modeTabEmoji: {
    fontSize: 20,
    marginBottom: 2,
  },
  modeTabTitle: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#94A3B8',
    marginBottom: 1,
  },
  modeTabTitleActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  modeTabEta: {
    fontSize: 12,
    fontWeight: '800',
    color: '#E2E8F0',
  },
  modeTabEtaActive: {
    color: '#FFFFFF',
    fontWeight: '900',
  },
  startSafeWalkBtn: {
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#4F46E5',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 6,
  },
  startSafeWalkBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
    letterSpacing: 0.3,
  },
  trafficNoteRow: {
    paddingVertical: 4,
    alignItems: 'center',
  },
  trafficNoteText: {
    fontSize: 11,
    fontWeight: '500',
    textAlign: 'center',
    lineHeight: 15,
  },
  offlineSyncBanner: {
    marginTop: 8,
    marginHorizontal: 16,
    backgroundColor: '#78350F',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.3,
    shadowRadius: 5,
    zIndex: 99,
  },
  offlineSyncIcon: { fontSize: 15 },
  offlineSyncText: {
    color: '#FEF3C7',
    fontSize: 12,
    fontWeight: '700',
  },
  offlineSyncBtn: {
    backgroundColor: '#D97706',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  offlineSyncBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
});
