import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  StatusBar,
  Linking,
  Alert,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  OpenMapView,
  OpenMapViewRef,
  MapMarkerItem,
} from '../components/map/OpenMapView';
import {
  ensureSocketConnected,
  onJourneyLocation,
  onJourneyEnded,
  joinJourneyRoom,
  leaveJourneyRoom,
} from '../services/socketService';
import { JourneyService } from '../services/journeyService';
import { Feather, FontAwesome5 } from '../components/common/Icon';
import { ChatThreadModal } from '../components/chat/ChatThreadModal';
import { useTheme } from '../theme/ThemeContext';
import { getJourneyLabel, getJourneyModeName } from '../utils/journeyMode';

interface GuardianLiveScreenProps {
  route?: {
    params?: {
      journeyId?: string | number;
      walkerName?: string;
      initialLocation?: { latitude: number; longitude: number };
    };
  };
  navigation: any;
}

function parseStrictCoord(
  value: unknown,
  min: number,
  max: number,
): number | null {
  if (typeof value === 'boolean' || value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string' && value.trim() === '') {
    return null;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) {
    return null;
  }
  return num;
}

export const GuardianLiveScreen: React.FC<GuardianLiveScreenProps> = ({
  route,
  navigation,
}) => {
  const mapRef = useRef<OpenMapViewRef | null>(null);
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();

  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 0,
  );
  const bottomInset = Math.max(insets.bottom, 16) + 12;

  const initialJourneyId = route?.params?.journeyId;
  const initialName = route?.params?.walkerName || 'Companion Walker';
  const rawInitLoc = route?.params?.initialLocation;
  const initLat = parseStrictCoord(rawInitLoc?.latitude, -90, 90);
  const initLng = parseStrictCoord(rawInitLoc?.longitude, -180, 180);
  const hasRealInitialCoords = initLat !== null && initLng !== null;
  const initialCoords = hasRealInitialCoords
    ? {
        latitude: initLat,
        longitude: initLng,
      }
    : {
        latitude: 30.3165,
        longitude: 78.0322,
      };
  const endedHandledRef = useRef(false);
  const sawActiveEscortRef = useRef(false);
  const autoCenteredOnceRef = useRef(false);

  const [walkerName, setWalkerName] = useState(initialName);
  const walkerNameRef = useRef(initialName);
  walkerNameRef.current = walkerName;
  const [journeyMode, setJourneyMode] = useState<string>('walk');
  const journeyModeRef = useRef<string>('walk');
  journeyModeRef.current = journeyMode;
  const [coords, setCoords] = useState(initialCoords);
  const [hasLiveSignal, setHasLiveSignal] = useState(hasRealInitialCoords);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [isDeviated, setIsDeviated] = useState(false);
  const [speed, setSpeed] = useState<number | null>(null);
  const [battery, setBattery] = useState<number | null>(null);
  const [showChat, setShowChat] = useState(false);
  const [plannedRoute, setPlannedRoute] = useState<
    Array<{ latitude: number; longitude: number }>
  >([]);
  const [originCoord, setOriginCoord] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [destCoord, setDestCoord] = useState<{
    latitude: number;
    longitude: number;
    name?: string;
  } | null>(null);

  // Fetch planned route and origin/destination on mount
  useEffect(() => {
    let mounted = true;
    JourneyService.getActiveEscort(initialJourneyId)
      .then(escort => {
        if (!mounted || !escort) return;
        if (
          initialJourneyId &&
          String(escort.id) !== String(initialJourneyId)
        ) {
          return;
        }
        if ((escort as any).mode) {
          setJourneyMode(String((escort as any).mode));
        }
        if (escort.plannedRoute && Array.isArray(escort.plannedRoute)) {
          const mapped = escort.plannedRoute
            .map((p: any) =>
              Array.isArray(p)
                ? { latitude: Number(p[0]), longitude: Number(p[1]) }
                : {
                    latitude: Number(p?.latitude),
                    longitude: Number(p?.longitude),
                  },
            )
            .filter(
              (pt: { latitude: number; longitude: number }) =>
                Number.isFinite(pt.latitude) && Number.isFinite(pt.longitude),
            );
          setPlannedRoute(mapped);
        }
        if (
          escort.origin &&
          Number.isFinite(Number(escort.origin.latitude)) &&
          Number.isFinite(Number(escort.origin.longitude))
        ) {
          setOriginCoord({
            latitude: Number(escort.origin.latitude),
            longitude: Number(escort.origin.longitude),
          });
        }
        if (
          escort.destination &&
          Number.isFinite(Number(escort.destination.latitude)) &&
          Number.isFinite(Number(escort.destination.longitude))
        ) {
          setDestCoord({
            latitude: Number(escort.destination.latitude),
            longitude: Number(escort.destination.longitude),
            name: escort.destination.name,
          });
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [initialJourneyId]);

  useEffect(() => {
    let mounted = true;
    // 1. Ensure socket connection is active and join the journey room
    ensureSocketConnected(4000)
      .then(() => {
        if (mounted && initialJourneyId) {
          joinJourneyRoom(initialJourneyId);
        }
      })
      .catch(() => {});

    const handleEscortEndedOnce = (status?: string) => {
      if (!mounted || endedHandledRef.current) return;
      endedHandledRef.current = true;
      const isCompleted = status === 'completed';
      const currentWalker = walkerNameRef.current;
      const tripLabel = getJourneyLabel(journeyModeRef.current);
      Alert.alert(
        isCompleted ? 'Safe Arrival!' : `${tripLabel} Ended`,
        isCompleted
          ? `${currentWalker} has reached their destination safely! ${tripLabel} escort session is complete.`
          : `${currentWalker} has ended their ${tripLabel} escort session.`,
        [{ text: 'Exit Live View', onPress: () => navigation.goBack() }],
      );
    };

    // 2. Heartbeat polling fallback to keep live tracking synced even on spotty networks
    const syncEscortLocation = () => {
      JourneyService.getActiveEscortStrict(initialJourneyId)
        .then(escort => {
          if (!mounted) return;
          if (!escort) {
            if (sawActiveEscortRef.current) {
              handleEscortEndedOnce('ended');
            }
            return;
          }
          const escortMatches =
            !initialJourneyId ||
            !escort.id ||
            String(escort.id) === String(initialJourneyId);
          if (!escortMatches) {
            if (sawActiveEscortRef.current) {
              handleEscortEndedOnce('ended');
            }
            return;
          }
          if (escort.status === 'completed' || escort.status === 'cancelled') {
            handleEscortEndedOnce(escort.status);
            return;
          }
          sawActiveEscortRef.current = true;
          const loc = escort.currentLocation || escort.lastLocation;
          if (loc && loc.latitude != null && loc.longitude != null) {
            const lat = Number(loc.latitude);
            const lng = Number(loc.longitude);
            if (Number.isFinite(lat) && Number.isFinite(lng)) {
              setCoords({ latitude: lat, longitude: lng });
              setHasLiveSignal(true);
              setLastUpdated(new Date());
              if (!autoCenteredOnceRef.current && mapRef.current) {
                autoCenteredOnceRef.current = true;
                mapRef.current.recenter(lat, lng, 16);
              }
            }
          }
          if (escort.status) {
            setIsDeviated(escort.status === 'deviated');
          }
          if ((escort as any).mode) {
            setJourneyMode(String((escort as any).mode));
          }
          const polledSpeed = (escort as any).speed ?? (loc as any)?.speed;
          if (polledSpeed !== undefined && polledSpeed !== null) {
            const spd = Number(polledSpeed);
            if (Number.isFinite(spd) && spd >= 0) {
              setSpeed(spd);
            }
          }
          const polledBattery =
            (escort as any).battery ??
            (escort as any).batteryPercentage ??
            (loc as any)?.battery;
          if (polledBattery !== undefined && polledBattery !== null) {
            const bat = Number(polledBattery);
            if (Number.isFinite(bat) && bat >= 0 && bat <= 100) {
              setBattery(Math.round(bat));
            }
          }
        })
        .catch(() => {});
    };

    syncEscortLocation();
    const pollInterval = setInterval(syncEscortLocation, 3500);

    const unsub = onJourneyLocation((payload: any) => {
      if (!mounted || !payload) return;
      if (
        initialJourneyId &&
        payload.journeyId &&
        String(payload.journeyId) !== String(initialJourneyId)
      ) {
        return;
      }

      sawActiveEscortRef.current = true;

      if (payload.walkerName) {
        setWalkerName(payload.walkerName);
      }
      if (payload.mode) {
        setJourneyMode(String(payload.mode));
      }

      if (payload.latitude != null && payload.longitude != null) {
        const lat = Number(payload.latitude);
        const lng = Number(payload.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          const nextCoords = { latitude: lat, longitude: lng };
          setCoords(nextCoords);
          setHasLiveSignal(true);
          setLastUpdated(new Date());

          if (!autoCenteredOnceRef.current && mapRef.current) {
            autoCenteredOnceRef.current = true;
            mapRef.current.recenter(
              nextCoords.latitude,
              nextCoords.longitude,
              16,
            );
          }
        }
      }

      if (payload.deviated !== undefined) {
        setIsDeviated(Boolean(payload.deviated));
      }
      if (payload.speed !== undefined) {
        const spd = Number(payload.speed);
        if (Number.isFinite(spd) && spd >= 0) {
          setSpeed(spd);
        }
      }
      if (payload.battery !== undefined) {
        const bat = Number(payload.battery);
        if (Number.isFinite(bat) && bat >= 0 && bat <= 100) {
          setBattery(Math.round(bat));
        }
      }
    });

    const unsubEnded = onJourneyEnded((payload: any) => {
      if (!mounted || !payload) return;
      if (
        !initialJourneyId ||
        String(payload.journeyId) === String(initialJourneyId)
      ) {
        handleEscortEndedOnce(payload.status);
      }
    });

    return () => {
      mounted = false;
      clearInterval(pollInterval);
      if (initialJourneyId) {
        leaveJourneyRoom(initialJourneyId);
      }
      unsub();
      unsubEnded();
    };
  }, [initialJourneyId, navigation]);

  const markers: MapMarkerItem[] = [
    {
      id: 'walker-marker',
      latitude: coords.latitude,
      longitude: coords.longitude,
      title: `${walkerName} (Live GPS)`,
      description: isDeviated
        ? 'Route Deviation Warning'
        : `${getJourneyLabel(journeyMode)} Active`,
      color: isDeviated ? '#EF4444' : '#10B981',
      icon:
        journeyMode === 'car'
          ? 'car'
          : journeyMode === 'bicycle'
            ? 'bicycle'
            : journeyMode === 'bike'
              ? 'bike'
              : journeyMode === 'scooter'
                ? 'scooter'
                : 'walk',
    },
    ...(originCoord
      ? [
          {
            id: 'origin-marker',
            latitude: originCoord.latitude,
            longitude: originCoord.longitude,
            title: 'Start Location',
            icon: 'pin',
            color: '#10B981',
          },
        ]
      : []),
    ...(destCoord
      ? [
          {
            id: 'dest-marker',
            latitude: destCoord.latitude,
            longitude: destCoord.longitude,
            title: destCoord.name || 'Destination',
            icon: 'pin',
            color: '#EF4444',
          },
        ]
      : []),
  ];

  const handleCallEmergency = () => {
    Alert.alert(
      'Dial Emergency 112',
      `Connect directly to national police and emergency response services for ${walkerName}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Call 112',
          style: 'destructive',
          onPress: () =>
            Linking.openURL('tel:112').catch(() => {
              Alert.alert('Call Failed', 'Unable to initiate dialer for 112.');
            }),
        },
      ],
    );
  };

  const handleCenter = () => {
    if (mapRef.current) {
      mapRef.current.recenter(coords.latitude, coords.longitude, 16);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {/* Modern High-Aesthetic Header */}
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
        <TouchableOpacity
          style={[
            styles.backButton,
            {
              backgroundColor: colors.backgroundInput,
              borderColor: colors.border,
            },
          ]}
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityLabel="Back to Safety Network"
        >
          <Text style={[styles.backButtonText, { color: colors.textPrimary }]}>
            ←
          </Text>
        </TouchableOpacity>

        <View style={styles.headerInfo}>
          <Text
            style={[styles.headerTitle, { color: colors.textPrimary }]}
            numberOfLines={1}
          >
            {walkerName}
          </Text>
          <View style={styles.statusRow}>
            <View
              style={[
                styles.statusDot,
                { backgroundColor: isDeviated ? '#EF4444' : '#10B981' },
              ]}
            />
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Feather
                name={isDeviated ? 'alert-triangle' : 'shield'}
                size={12}
                color={isDeviated ? '#EF4444' : '#10B981'}
                style={{ marginRight: 4 }}
              />
              <Text
                style={[
                  styles.headerSubtitle,
                  { color: isDeviated ? '#EF4444' : colors.textSecondary },
                ]}
              >
                {isDeviated
                  ? 'Off Route Corridor'
                  : `Live ${getJourneyLabel(journeyMode)} (${getJourneyModeName(journeyMode)})`}
              </Text>
            </View>
          </View>
        </View>

        <TouchableOpacity
          style={[
            styles.centerBtn,
            {
              backgroundColor: colors.backgroundInput,
              borderColor: colors.border,
            },
          ]}
          onPress={handleCenter}
          accessibilityLabel="Center on Walker"
        >
          <Feather name="crosshair" size={18} color={colors.textPrimary} />
        </TouchableOpacity>
      </View>

      {/* Warning banner if deviated */}
      {isDeviated && (
        <View
          style={[
            styles.deviationBanner,
            { flexDirection: 'row', alignItems: 'center' },
          ]}
        >
          <Feather
            name="alert-triangle"
            size={14}
            color="#FFFFFF"
            style={{ marginRight: 6 }}
          />
          <Text style={[styles.deviationBannerText, { flex: 1 }]}>
            ALERT: {walkerName} has deviated from their safe corridor route!
          </Text>
        </View>
      )}

      {/* Live Map with planned corridor polyline and markers */}
      <View style={styles.mapContainer}>
        <OpenMapView
          ref={mapRef}
          center={coords}
          zoom={16}
          isDark={isDark}
          markers={markers}
          polyline={plannedRoute.length >= 2 ? plannedRoute : undefined}
          polylineColor={isDeviated ? '#EF4444' : '#6366F1'}
          showLayerSwitcher={true}
          layerSwitcherTop={12}
        />
        {!hasLiveSignal && (
          <View
            style={{
              position: 'absolute',
              top: 12,
              left: 16,
              right: 120,
              backgroundColor: 'rgba(15, 23, 42, 0.9)',
              borderWidth: 1,
              borderColor: 'rgba(245, 158, 11, 0.5)',
              borderRadius: 12,
              paddingHorizontal: 12,
              paddingVertical: 8,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Feather name="radio" size={14} color="#F59E0B" />
            <Text style={{ color: '#FEF3C7', fontSize: 11.5, fontWeight: '700', flex: 1 }}>
              Waiting for first live GPS signal...
            </Text>
          </View>
        )}
      </View>

      {/* Telemetry HUD Bottom Card */}
      <View
        style={[
          styles.bottomCard,
          {
            backgroundColor: colors.backgroundCard,
            borderTopColor: colors.border,
            paddingBottom: bottomInset,
          },
        ]}
      >
        <View
          style={[
            styles.telemetryRow,
            {
              backgroundColor: isDark
                ? 'rgba(15, 23, 42, 0.7)'
                : colors.surfaceHover,
              borderColor: colors.border,
            },
          ]}
        >
          <View style={styles.telemetryItem}>
            <Text style={[styles.telemetryLabel, { color: colors.textMuted }]}>
              Last Signal
            </Text>
            <Text
              style={[styles.telemetryValue, { color: colors.textPrimary }]}
            >
              {lastUpdated
                ? lastUpdated.toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })
                : '--:--'}
            </Text>
          </View>

          <View style={styles.telemetryItem}>
            <Text style={[styles.telemetryLabel, { color: colors.textMuted }]}>
              Corridor
            </Text>
            <Text
              style={[
                styles.telemetryValue,
                { color: isDeviated ? '#EF4444' : '#10B981' },
              ]}
            >
              {isDeviated ? 'Off Corridor' : 'Protected'}
            </Text>
          </View>

          {battery !== null && (
            <View style={styles.telemetryItem}>
              <Text
                style={[styles.telemetryLabel, { color: colors.textMuted }]}
              >
                Battery
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Feather
                  name="battery"
                  size={12}
                  color={
                    battery <= 20
                      ? '#EF4444'
                      : battery <= 40
                        ? '#F59E0B'
                        : '#10B981'
                  }
                  style={{ marginRight: 4 }}
                />
                <Text
                  style={[
                    styles.telemetryValue,
                    {
                      color:
                        battery <= 20
                          ? '#EF4444'
                          : battery <= 40
                            ? '#F59E0B'
                            : '#10B981',
                    },
                  ]}
                >
                  {battery}%
                </Text>
              </View>
            </View>
          )}

          {speed !== null && Number.isFinite(Number(speed)) && (
            <View style={styles.telemetryItem}>
              <Text
                style={[styles.telemetryLabel, { color: colors.textMuted }]}
              >
                Speed
              </Text>
              <Text
                style={[styles.telemetryValue, { color: colors.textPrimary }]}
              >
                {(Number(speed) * 3.6).toFixed(1)} km/h
              </Text>
            </View>
          )}
        </View>

        {/* Action Buttons Row */}
        <View style={styles.actionRow}>
          <TouchableOpacity
            style={[
              styles.recenterButton,
              {
                backgroundColor: colors.backgroundInput,
                borderColor: colors.border,
              },
            ]}
            onPress={handleCenter}
            activeOpacity={0.85}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Feather
                name="crosshair"
                size={14}
                color={colors.textPrimary}
                style={{ marginRight: 6 }}
              />
              <Text
                style={[
                  styles.recenterButtonText,
                  { color: colors.textPrimary },
                ]}
              >
                Center
              </Text>
            </View>
          </TouchableOpacity>

          {initialJourneyId != null &&
            Number.isFinite(Number(initialJourneyId)) &&
            Number(initialJourneyId) > 0 && (
              <TouchableOpacity
                style={[
                  styles.recenterButton,
                  {
                    backgroundColor: 'rgba(99, 102, 241, 0.14)',
                    borderColor: 'rgba(99, 102, 241, 0.45)',
                  },
                ]}
                onPress={() => setShowChat(true)}
                activeOpacity={0.85}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Feather
                    name="message-circle"
                    size={14}
                    color="#818CF8"
                    style={{ marginRight: 6 }}
                  />
                  <Text style={[styles.recenterButtonText, { color: '#818CF8' }]}>
                    Chat
                  </Text>
                </View>
              </TouchableOpacity>
            )}

          <TouchableOpacity
            style={styles.emergencyButton}
            onPress={handleCallEmergency}
            activeOpacity={0.85}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Feather
                name="alert-octagon"
                size={14}
                color="#FFFFFF"
                style={{ marginRight: 6 }}
              />
              <Text style={styles.emergencyButtonText}>Call 112</Text>
            </View>
          </TouchableOpacity>
        </View>
      </View>

      {showChat &&
        initialJourneyId != null &&
        Number.isFinite(Number(initialJourneyId)) &&
        Number(initialJourneyId) > 0 && (
          <ChatThreadModal
            visible={showChat}
            kind="journey"
            refId={Number(initialJourneyId)}
            title={walkerName}
            onClose={() => setShowChat(false)}
          />
        )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  backButtonText: {
    fontSize: 22,
    fontWeight: '700',
  },
  headerInfo: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
    gap: 6,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  headerSubtitle: {
    fontSize: 12,
    fontWeight: '700',
  },
  centerBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  centerBtnText: {
    fontSize: 18,
  },
  deviationBanner: {
    backgroundColor: '#EF4444',
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  deviationBannerText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    textAlign: 'center',
  },
  mapContainer: {
    flex: 1,
  },
  bottomCard: {
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 14,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 10,
  },
  telemetryRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginBottom: 14,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  telemetryItem: {
    alignItems: 'center',
  },
  telemetryLabel: {
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 2,
  },
  telemetryValue: {
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  actionRow: {
    flexDirection: 'row',
    gap: 12,
  },
  recenterButton: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recenterButtonText: {
    fontSize: 13,
    fontWeight: '800',
  },
  emergencyButton: {
    flex: 1,
    backgroundColor: '#EF4444',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#EF4444',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 6,
  },
  emergencyButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
});

export default GuardianLiveScreen;
