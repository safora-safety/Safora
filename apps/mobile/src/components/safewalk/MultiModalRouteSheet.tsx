import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Platform,
} from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { MultiModalTravelTimes } from '../../services/routingService';
import { Feather, FontAwesome5 } from '../common/Icon';

import { RouteMode } from '@safora/shared-types';
import {
  getJourneyLabel,
  getJourneyModeBadge,
  getJourneyModeIcon,
} from '../../utils/journeyMode';

export type TransportMode = RouteMode;
export type RouteStrategy = 'safest' | 'fastest';

export interface MultiModalRouteSheetProps {
  destinationName: string;
  distanceMeters?: number;
  travelTimes?: MultiModalTravelTimes | any;
  selectedMode?: TransportMode;
  onSelectMode?: (mode: TransportMode) => void;
  selectedStrategy: RouteStrategy;
  onSelectStrategy: (strategy: RouteStrategy) => void;
  onStartWalk?: () => void;
  onStartSafeWalk?: () => void;
  onClearRoute?: () => void;
  onClose?: () => void;
  isStarting?: boolean;
  visible?: boolean;
  // Specific path details for the 2 walking routes
  safestDistanceMeters?: number;
  safestDurationSeconds?: number;
  shortcutDistanceMeters?: number;
  shortcutDurationSeconds?: number;
}

export const MultiModalRouteSheet: React.FC<MultiModalRouteSheetProps> = ({
  destinationName,
  distanceMeters = 800,
  travelTimes,
  selectedMode = 'walk',
  onSelectMode,
  selectedStrategy,
  onSelectStrategy,
  onStartWalk,
  onStartSafeWalk,
  onClearRoute,
  onClose,
  isStarting = false,
  visible = true,
  safestDistanceMeters,
  safestDurationSeconds,
  shortcutDistanceMeters,
  shortcutDurationSeconds,
}) => {
  const { colors, isDark } = useTheme();

  if (visible === false) return null;

  const handleStart = onStartWalk || onStartSafeWalk || (() => {});
  const handleClear = onClearRoute || onClose;

  const getBaseWalkSeconds = (): number => {
    if (safestDurationSeconds !== undefined && safestDurationSeconds > 0)
      return safestDurationSeconds;
    if (selectedMode === 'car' && travelTimes?.carSeconds)
      return travelTimes.carSeconds;
    if (selectedMode === 'bicycle' && travelTimes?.bicycleSeconds)
      return travelTimes.bicycleSeconds;
    if (selectedMode === 'bike' && travelTimes?.bikeSeconds)
      return travelTimes.bikeSeconds;
    if (selectedMode === 'scooter' && travelTimes?.scooterSeconds)
      return travelTimes.scooterSeconds;
    if (travelTimes?.walkSeconds !== undefined) return travelTimes.walkSeconds;
    if (travelTimes?.walk?.durationSec !== undefined)
      return travelTimes.walk.durationSec;
    return 600;
  };

  const getBaseDistanceMeters = (): number => {
    if (safestDistanceMeters !== undefined && safestDistanceMeters > 0)
      return safestDistanceMeters;
    if (distanceMeters !== undefined && distanceMeters > 0)
      return distanceMeters;
    if (travelTimes?.walk?.distanceMeters !== undefined)
      return travelTimes.walk.distanceMeters;
    return 800;
  };

  const formatDistance = (meters: number) => {
    if (meters >= 1000) {
      return `${(meters / 1000).toFixed(1)} km`;
    }
    return `${meters} m`;
  };

  const journeyLabel = getJourneyLabel(selectedMode);
  const modeIcon = getJourneyModeIcon(selectedMode);
  const modeBadgeText = getJourneyModeBadge(selectedMode);
  const isWalk = selectedMode === 'walk';

  const formatDuration = (seconds: number) => {
    const mins = Math.max(1, Math.ceil(seconds / 60));
    return isWalk ? `${mins} min walk` : `${mins} min`;
  };

  const mainRoadSecs = getBaseWalkSeconds();
  const mainRoadMeters = getBaseDistanceMeters();

  const hasDistinctAlternative =
    shortcutDurationSeconds !== undefined &&
    shortcutDurationSeconds > 0 &&
    shortcutDistanceMeters !== undefined &&
    shortcutDistanceMeters > 0 &&
    (Math.abs(shortcutDistanceMeters - mainRoadMeters) > 20 ||
      Math.abs(shortcutDurationSeconds - mainRoadSecs) > 15);

  const altSecs = hasDistinctAlternative
    ? shortcutDurationSeconds!
    : mainRoadSecs;
  const altMeters = hasDistinctAlternative
    ? shortcutDistanceMeters!
    : mainRoadMeters;
  const savedMins = hasDistinctAlternative
    ? Math.max(0, Math.round((mainRoadSecs - altSecs) / 60))
    : 0;
  const effectiveStrategy: RouteStrategy = hasDistinctAlternative
    ? selectedStrategy
    : 'safest';
  const activeSecs = effectiveStrategy === 'safest' ? mainRoadSecs : altSecs;

  return (
    <View
      style={[
        styles.sheetContainer,
        {
          backgroundColor: isDark ? colors.surfaceElevated : '#FFFFFF',
          borderTopColor: isDark ? 'rgba(255, 255, 255, 0.08)' : colors.border,
          shadowColor: colors.cardShadowColor,
        },
      ]}
    >
      {/* Destination Header Row with Clear Route Option */}
      <View
        style={[
          styles.sheetHeaderRow,
          {
            borderBottomColor: isDark
              ? 'rgba(255, 255, 255, 0.08)'
              : 'rgba(0, 0, 0, 0.06)',
          },
        ]}
      >
        <View style={styles.sheetHeaderLeft}>
          <Text
            style={[styles.sheetHeaderSub, { color: colors.textSecondary }]}
          >
            SELECTED DESTINATION
          </Text>
          <View
            style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}
          >
            <Feather
              name="map-pin"
              size={14}
              color="#EF4444"
              style={{ marginRight: 6 }}
            />
            <Text
              style={[
                styles.sheetHeaderDest,
                { color: colors.textPrimary, flex: 1 },
              ]}
              numberOfLines={1}
            >
              {destinationName}
            </Text>
          </View>
        </View>
        {handleClear && (
          <TouchableOpacity
            style={[
              styles.clearRouteBtn,
              {
                backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#FEE2E2',
                borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : '#FCA5A5',
              },
            ]}
            onPress={handleClear}
            activeOpacity={0.8}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Clear Route"
          >
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Feather
                name="x"
                size={12}
                color="#EF4444"
                style={{ marginRight: 4 }}
              />
              <Text style={styles.clearRouteText}>Clear Route</Text>
            </View>
          </TouchableOpacity>
        )}
      </View>

      {/* Transport Mode Selector: Walk · Bicycle · Bike · Car */}
      {onSelectMode && (
        <View style={styles.modeChipsRow}>
          {(
            [
              { id: 'walk', label: 'Walk', icon: 'walking' },
              { id: 'bicycle', label: 'Bicycle', icon: 'bicycle' },
              { id: 'bike', label: 'Bike', icon: 'motorcycle' },
              { id: 'car', label: 'Car', icon: 'car' },
            ] as Array<{ id: TransportMode; label: string; icon: string }>
          ).map(m => {
            const active = selectedMode === m.id;
            return (
              <TouchableOpacity
                key={m.id}
                onPress={() => onSelectMode(m.id)}
                activeOpacity={0.8}
                style={[
                  styles.modeChip,
                  {
                    backgroundColor: active
                      ? 'rgba(99, 102, 241, 0.16)'
                      : isDark
                        ? '#1E293B'
                        : '#F8FAFC',
                    borderColor: active
                      ? colors.primary
                      : isDark
                        ? 'rgba(255, 255, 255, 0.1)'
                        : colors.border,
                  },
                ]}
                accessibilityRole="button"
                accessibilityLabel={`${m.label} mode`}
              >
                <FontAwesome5
                  name={m.icon}
                  size={12}
                  color={active ? colors.primaryLight : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.modeChipText,
                    { color: active ? colors.primaryLight : colors.textSecondary },
                  ]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.15}
                >
                  {m.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {/* Mode-Aware Route Header */}
      <View style={styles.walkHeaderBadgeRow}>
        <Text style={[styles.walkHeaderTitle, { color: colors.textSecondary }]}>
          {isWalk ? 'SELECT WALKING ROUTE' : `SELECT ${selectedMode.toUpperCase()} ROUTE`}
        </Text>
        <View
          style={[
            styles.walkDedicatedPill,
            { flexDirection: 'row', alignItems: 'center' },
          ]}
        >
          <FontAwesome5
            name={modeIcon}
            size={11}
            color="#3B82F6"
            style={{ marginRight: 5 }}
          />
          <Text style={styles.walkDedicatedText}>{modeBadgeText}</Text>
        </View>
      </View>

      {/* Walking Route Option(s): Show alternative only when a distinct real route exists */}
      <View style={styles.strategyRow}>
        {/* Primary Walking Route */}
        <TouchableOpacity
          onPress={() => onSelectStrategy('safest')}
          activeOpacity={0.8}
          style={[
            styles.strategyCard,
            {
              backgroundColor:
                effectiveStrategy === 'safest'
                  ? 'rgba(16, 185, 129, 0.14)'
                  : isDark
                    ? '#1E293B'
                    : '#F8FAFC',
              borderColor:
                effectiveStrategy === 'safest'
                  ? colors.brandEmerald
                  : isDark
                    ? 'rgba(255, 255, 255, 0.1)'
                    : colors.border,
            },
          ]}
          accessibilityRole="button"
          accessibilityLabel={`Primary ${selectedMode} route`}
        >
          <View style={styles.strategyCardHeader}>
            <Feather name="shield" size={18} color="#10B981" />
            <View style={styles.recommendedBadge}>
              <Text style={styles.recommendedText}>PRIMARY ROUTE</Text>
            </View>
          </View>
          <Text style={[styles.strategyTitle, { color: colors.textPrimary }]}>
            Suggested Path
          </Text>
          <Text
            style={[
              styles.strategyDetail,
              typography.tabularNums,
              { color: colors.brandEmerald },
            ]}
          >
            {formatDuration(mainRoadSecs)} • {formatDistance(mainRoadMeters)}
          </Text>
          <Text
            style={[styles.strategyFootnote, { color: colors.textSecondary }]}
          >
            {isWalk
              ? 'Standard pedestrian route via mapped roads'
              : `Mapped ${selectedMode} route with wider corridor tolerance`}
          </Text>
        </TouchableOpacity>

        {/* Alternative Route (only shown when OSRM returned a distinct route) */}
        {hasDistinctAlternative && (
          <TouchableOpacity
            onPress={() => onSelectStrategy('fastest')}
            activeOpacity={0.8}
            style={[
              styles.strategyCard,
              {
                backgroundColor:
                  effectiveStrategy === 'fastest'
                    ? 'rgba(99, 102, 241, 0.14)'
                    : isDark
                      ? '#1E293B'
                      : '#F8FAFC',
                borderColor:
                  effectiveStrategy === 'fastest'
                    ? colors.primary
                    : isDark
                      ? 'rgba(255, 255, 255, 0.1)'
                      : colors.border,
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Alternative ${selectedMode} route`}
          >
            <View style={styles.strategyCardHeader}>
              <Feather name="map" size={18} color="#6366F1" />
              <View
                style={[
                  styles.recommendedBadge,
                  { backgroundColor: 'rgba(99, 102, 241, 0.2)' },
                ]}
              >
                <Text
                  style={[
                    styles.recommendedText,
                    { color: colors.primaryLight },
                  ]}
                >
                  ALTERNATIVE
                </Text>
              </View>
            </View>
            <Text style={[styles.strategyTitle, { color: colors.textPrimary }]}>
              Alternative Path
            </Text>
            <Text
              style={[
                styles.strategyDetail,
                typography.tabularNums,
                { color: colors.primaryLight },
              ]}
            >
              {formatDuration(altSecs)} • {formatDistance(altMeters)}
            </Text>
            <Text
              style={[styles.strategyFootnote, { color: colors.textSecondary }]}
            >
              {savedMins > 0
                ? `${savedMins} min shorter • alternative mapped route`
                : isWalk
                  ? 'Alternative pedestrian route via mapped roads'
                  : `Alternative ${selectedMode} route via mapped roads`}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Start Escort Button */}
      <TouchableOpacity
        onPress={handleStart}
        disabled={isStarting}
        activeOpacity={0.85}
        style={[
          styles.startBtn,
          {
            backgroundColor:
              effectiveStrategy === 'safest'
                ? colors.brandEmerald
                : colors.primary,
          },
        ]}
        accessibilityRole="button"
        accessibilityLabel={`Start ${journeyLabel} escort to ${destinationName}`}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {!isStarting &&
            (effectiveStrategy === 'safest' ? (
              <Feather
                name="shield"
                size={16}
                color="#FFFFFF"
                style={{ marginRight: 8 }}
              />
            ) : (
              <Feather
                name="map"
                size={16}
                color="#FFFFFF"
                style={{ marginRight: 8 }}
              />
            ))}
          <Text style={styles.startBtnText}>
            {isStarting
              ? 'Activating Guardian Network...'
              : effectiveStrategy === 'safest'
                ? `Start ${journeyLabel} (${Math.ceil(activeSecs / 60)} min)`
                : `Start Alt ${journeyLabel} (${Math.ceil(activeSecs / 60)} min)`}
          </Text>
        </View>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  sheetContainer: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    paddingTop: 14,
    paddingBottom: Platform.OS === 'ios' ? 34 : 20,
    paddingHorizontal: 18,
    ...Platform.select({
      ios: {
        shadowOffset: { width: 0, height: -6 },
        shadowOpacity: 0.15,
        shadowRadius: 10,
      },
      android: {
        elevation: 12,
      },
    }),
  },
  sheetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    paddingBottom: 10,
    borderBottomWidth: 1,
    gap: 10,
  },
  sheetHeaderLeft: {
    flex: 1,
  },
  sheetHeaderSub: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  sheetHeaderDest: {
    fontSize: 14,
    fontWeight: '800',
  },
  clearRouteBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearRouteText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#EF4444',
  },
  walkHeaderBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  modeChipsRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 12,
  },
  modeChip: {
    flex: 1,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 7,
    paddingHorizontal: 3,
    borderRadius: 10,
    borderWidth: 1,
  },
  modeChipText: {
    fontSize: 10,
    fontWeight: '700',
  },
  walkHeaderTitle: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  walkDedicatedPill: {
    backgroundColor: 'rgba(56, 189, 248, 0.15)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  walkDedicatedText: {
    color: '#38BDF8',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  strategyRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 14,
  },
  strategyCard: {
    flex: 1,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1.5,
  },
  strategyCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  strategyEmoji: {
    fontSize: 18,
  },
  recommendedBadge: {
    backgroundColor: 'rgba(16, 185, 129, 0.2)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  recommendedText: {
    fontSize: 8.5,
    fontWeight: '900',
    color: '#10B981',
    letterSpacing: 0.5,
  },
  strategyTitle: {
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 2,
  },
  strategyDetail: {
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 4,
  },
  strategyFootnote: {
    fontSize: 10,
    lineHeight: 13,
  },
  startBtn: {
    paddingVertical: 14,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
});
