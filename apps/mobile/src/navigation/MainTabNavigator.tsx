import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  TouchableOpacity,
  BackHandler,
  ToastAndroid,
  Platform,
  Animated,
  Easing,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused, useRoute } from '@react-navigation/native';
import { RouteMode } from '@safora/shared-types';
import { useTheme } from '../theme/ThemeContext';
import { Icon, IconFamily } from '../components/common/Icon';
import { useLanguage } from '../i18n/LanguageContext';
import { useJourneyStore } from '../store/journeyStore';
import { HomeScreen } from '../screens/HomeScreen';
import { MapScreen } from '../screens/MapScreen';
import { SafeWalkScreen } from '../screens/SafeWalkScreen';
import { ChatScreen } from '../screens/ChatScreen';
import { ProfileScreen } from '../screens/ProfileScreen';

const SAFORA_TAB_ICON = require('../assets/safora_tab_icon.png');

type TabKey = 'Home' | 'Map' | 'SafeWalk' | 'Chat' | 'Profile';

interface TabItem {
  key: TabKey;
  labelKey: string;
  icon: string;
  family?: IconFamily;
  flex: number;
}

const TABS: TabItem[] = [
  { key: 'Home', labelKey: 'tab_home', icon: 'home', family: 'feather', flex: 1 },
  { key: 'Map', labelKey: 'tab_map', icon: 'map', family: 'feather', flex: 1 },
  {
    key: 'SafeWalk',
    labelKey: 'tab_safe_walk',
    icon: 'walking',
    family: 'fa',
    flex: 1.18,
  },
  {
    key: 'Chat',
    labelKey: 'tab_chat',
    icon: 'message-circle',
    family: 'feather',
    flex: 1,
  },
  {
    key: 'Profile',
    labelKey: 'tab_profile',
    icon: 'user',
    family: 'feather',
    flex: 1,
  },
];

const TOTAL_FLEX = TABS.reduce((sum, t) => sum + t.flex, 0);
const BAR_HEADROOM = 24;
const BAR_CONTENT_HEIGHT = 60;
const INDICATOR_WIDTH = 26;

function getTabCenterX(index: number, innerWidth: number): number {
  let before = 0;
  for (let i = 0; i < index; i++) {
    before += TABS[i].flex;
  }
  const centerFlex = before + TABS[index].flex / 2;
  return (centerFlex / TOTAL_FLEX) * innerWidth;
}

export const MainTabNavigator: React.FC = () => {
  const { t } = useLanguage();
  const { colors, isDark } = useTheme();
  const isMainTabsFocused = useIsFocused();
  const route = useRoute<any>();
  const isJourneyActive = useJourneyStore(state => state.isActive);
  const insets = useSafeAreaInsets();
  const bottomBarPadding =
    Math.max(insets.bottom, 10) + (insets.bottom > 0 ? 4 : 0);
  const barBodyHeight = BAR_CONTENT_HEIGHT + bottomBarPadding;

  const [activeTab, setActiveTab] = useState<TabKey>('Home');
  const [barWidth, setBarWidth] = useState<number>(0);
  const [safeWalkDestination, setSafeWalkDestination] = useState<
    | {
        latitude: number;
        longitude: number;
        name: string;
      }
    | undefined
  >(undefined);
  const [safeWalkMode, setSafeWalkMode] = useState<RouteMode | undefined>(
    undefined,
  );
  const [safeWalkHandoffSeq, setSafeWalkHandoffSeq] = useState<number>(0);
  const [mapParams, setMapParams] = useState<any>(undefined);
  const [profileGuardianTab, setProfileGuardianTab] = useState<
    'guardians' | 'escorting' | undefined
  >(undefined);
  const [profileGuardianTabSeq, setProfileGuardianTabSeq] = useState<number>(0);
  const [tabHistory, setTabHistory] = useState<TabKey[]>(['Home']);
  const lastBackPressRef = useRef<number>(0);
  const lastNavSeqRef = useRef<number | null>(null);

  // Allow phone notification taps & Alert Center cards to jump straight to a target tab
  useEffect(() => {
    const targetTab = route?.params?.targetTab as TabKey | undefined;
    const navSeq = route?.params?.tabNavSeq as number | undefined;
    if (!targetTab || !navSeq || navSeq === lastNavSeqRef.current) return;
    if (!TABS.some(item => item.key === targetTab)) return;
    lastNavSeqRef.current = navSeq;
    if (
      targetTab === 'Map' &&
      route?.params?.latitude != null &&
      route?.params?.longitude != null
    ) {
      setMapParams({
        latitude: route.params.latitude,
        longitude: route.params.longitude,
        timestamp: navSeq,
      });
    }
    if (targetTab === 'Profile' && route?.params?.profileSubTab) {
      setProfileGuardianTab(route.params.profileSubTab);
      setProfileGuardianTabSeq(navSeq);
    }
    setActiveTab(targetTab);
    setTabHistory(prev =>
      prev[prev.length - 1] === targetTab ? prev : [...prev, targetTab],
    );
  }, [
    route?.params?.targetTab,
    route?.params?.tabNavSeq,
    route?.params?.latitude,
    route?.params?.longitude,
    route?.params?.profileSubTab,
  ]);

  // Smooth spring animations
  const indicatorX = useRef(new Animated.Value(0)).current;
  const heroPressScale = useRef(new Animated.Value(1)).current;
  const heroActiveLift = useRef(new Animated.Value(0)).current;
  const pulseAnim = useRef(new Animated.Value(0)).current;
  const tabScales = useRef<Record<TabKey, Animated.Value>>({
    Home: new Animated.Value(1.08),
    Map: new Animated.Value(1),
    SafeWalk: new Animated.Value(1),
    Chat: new Animated.Value(1),
    Profile: new Animated.Value(1),
  }).current;

  const activeIndex = Math.max(
    0,
    TABS.findIndex(item => item.key === activeTab),
  );

  // Slide top glow indicator smoothly to active tab center
  useEffect(() => {
    if (barWidth <= 0) return;
    const padH = 8;
    const innerWidth = Math.max(0, barWidth - padH * 2);
    const targetX = padH + getTabCenterX(activeIndex, innerWidth) - INDICATOR_WIDTH / 2;
    Animated.spring(indicatorX, {
      toValue: targetX,
      tension: 180,
      friction: 20,
      useNativeDriver: true,
    }).start();
  }, [activeIndex, barWidth, indicatorX]);

  // Subtle scale & lift animation when active tab switches
  useEffect(() => {
    TABS.forEach(item => {
      const isSelected = item.key === activeTab;
      Animated.spring(tabScales[item.key], {
        toValue: isSelected ? 1.08 : 1,
        tension: 210,
        friction: 16,
        useNativeDriver: true,
      }).start();
    });
    Animated.spring(heroActiveLift, {
      toValue: activeTab === 'SafeWalk' ? 1 : 0,
      tension: 190,
      friction: 16,
      useNativeDriver: true,
    }).start();
  }, [activeTab, tabScales, heroActiveLift]);

  // Gentle breathing emerald halo ring while a Safe Walk / Ride / Drive is live
  useEffect(() => {
    if (!isJourneyActive) {
      pulseAnim.stopAnimation();
      pulseAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(pulseAnim, {
        toValue: 1,
        duration: 1900,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [isJourneyActive, pulseAnim]);

  const handleConsumeSafeWalkParams = useCallback(() => {
    setSafeWalkDestination(undefined);
    setSafeWalkMode(undefined);
  }, []);

  const handleConsumeMapParams = useCallback(() => {
    setMapParams(undefined);
  }, []);

  const handleNavigateTab = (tab: TabKey, params?: any) => {
    if (tab === 'SafeWalk' && (params?.destination || params?.mode)) {
      if (params?.destination) {
        setSafeWalkDestination(params.destination);
      }
      if (params?.mode) {
        setSafeWalkMode(params.mode);
      }
      setSafeWalkHandoffSeq(prev => prev + 1);
    }
    if (tab === 'Map' && params) {
      setMapParams({ ...params, timestamp: Date.now() });
    }
    if (tab === activeTab) return;

    if (tab === 'Home') {
      setTabHistory(['Home']);
    } else {
      setTabHistory(prev => [...prev.filter(t => t !== tab), tab]);
    }
    setActiveTab(tab);
  };

  const handleHeroPressIn = () => {
    Animated.spring(heroPressScale, {
      toValue: 0.9,
      tension: 260,
      friction: 14,
      useNativeDriver: true,
    }).start();
  };

  const handleHeroPressOut = () => {
    Animated.spring(heroPressScale, {
      toValue: 1,
      tension: 220,
      friction: 12,
      useNativeDriver: true,
    }).start();
  };

  // Hardware Android Back Button Handler — only intercept when MainTabs is the active top route
  useEffect(() => {
    if (!isMainTabsFocused) return;
    const onBackPress = () => {
      if (tabHistory.length > 1) {
        const nextHistory = tabHistory.slice(0, tabHistory.length - 1);
        const previousTab = nextHistory[nextHistory.length - 1];
        setTabHistory(nextHistory);
        setActiveTab(previousTab);
        return true;
      }

      if (activeTab !== 'Home') {
        setActiveTab('Home');
        setTabHistory(['Home']);
        return true;
      }

      const now = Date.now();
      if (now - lastBackPressRef.current < 2000) {
        return false;
      }

      lastBackPressRef.current = now;
      if (Platform.OS === 'android') {
        ToastAndroid.show(
          'Press back again to exit Safora',
          ToastAndroid.SHORT,
        );
      }
      return true;
    };

    const backSubscription = BackHandler.addEventListener(
      'hardwareBackPress',
      onBackPress,
    );

    return () => backSubscription.remove();
  }, [isMainTabsFocused, tabHistory, activeTab]);

  const pulseScale = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.38],
  });
  const pulseOpacity = pulseAnim.interpolate({
    inputRange: [0, 0.7, 1],
    outputRange: [0.55, 0.16, 0],
  });
  const heroTranslateY = heroActiveLift.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -3],
  });

  const accentBarColor =
    activeTab === 'SafeWalk' && isJourneyActive ? '#10B981' : colors.accent;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Screen Container ends cleanly right at the navbar hairline (NO gray strip above navbar!) */}
      <View style={[styles.screenArea, { paddingBottom: barBodyHeight }]}>
        <View
          style={[
            styles.screenWrapper,
            activeTab === 'Home' ? styles.visible : styles.hidden,
          ]}
        >
          <HomeScreen
            isFocused={isMainTabsFocused && activeTab === 'Home'}
            onNavigateTab={(tab, params) => handleNavigateTab(tab, params)}
          />
        </View>

        <View
          style={[
            styles.screenWrapper,
            activeTab === 'Map' ? styles.visible : styles.hidden,
          ]}
        >
          <MapScreen
            onNavigateTab={handleNavigateTab}
            route={mapParams ? { params: mapParams } : undefined}
            onConsumeMapParams={handleConsumeMapParams}
            isFocused={isMainTabsFocused && activeTab === 'Map'}
          />
        </View>

        <View
          style={[
            styles.screenWrapper,
            activeTab === 'SafeWalk' ? styles.visible : styles.hidden,
          ]}
        >
          <SafeWalkScreen
            initialDestination={safeWalkDestination}
            initialMode={safeWalkMode}
            initialHandoffSeq={safeWalkHandoffSeq}
            onConsumeInitialParams={handleConsumeSafeWalkParams}
            isFocused={isMainTabsFocused && activeTab === 'SafeWalk'}
          />
        </View>

        <View
          style={[
            styles.screenWrapper,
            activeTab === 'Chat' ? styles.visible : styles.hidden,
          ]}
        >
          <ChatScreen
            isFocused={isMainTabsFocused && activeTab === 'Chat'}
            incomingThread={
              route?.params?.chatNavSeq
                ? {
                    threadId:
                      route.params.threadId != null
                        ? String(route.params.threadId)
                        : undefined,
                    kind: route.params.chatKind,
                    refId: route.params.chatRefId,
                    peerUserId: route.params.chatPeerUserId,
                    senderName: route.params.chatSenderName,
                    navSeq: route.params.chatNavSeq,
                  }
                : undefined
            }
          />
        </View>

        <View
          style={[
            styles.screenWrapper,
            activeTab === 'Profile' ? styles.visible : styles.hidden,
          ]}
        >
          <ProfileScreen
            isFocused={isMainTabsFocused && activeTab === 'Profile'}
            initialGuardianTab={profileGuardianTab}
            guardianTabSeq={profileGuardianTabSeq}
          />
        </View>
      </View>

      {/* Absolutely Positioned Navbar Overlay:
          24dp transparent top headroom floats directly OVER the live map/screen,
          keeping the entire raised Safora shield clickable on Android with zero gray gap. */}
      <View
        style={[
          styles.tabBarOuter,
          { height: barBodyHeight + BAR_HEADROOM },
        ]}
        pointerEvents="box-none"
        onLayout={e => {
          const w = e.nativeEvent.layout.width;
          if (w > 0 && w !== barWidth) setBarWidth(w);
        }}
      >
        {/* Solid bar surface starting strictly at BAR_HEADROOM */}
        <View
          pointerEvents="none"
          style={[
            styles.tabBarBackground,
            {
              backgroundColor: colors.backgroundCard,
              borderTopColor: isDark
                ? 'rgba(148, 163, 184, 0.16)'
                : colors.border,
            },
          ]}
        />

        {/* Smooth Sliding Top Glow Pill Indicator (hidden behind raised shield on center tab) */}
        {barWidth > 0 && activeTab !== 'SafeWalk' && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.slidingIndicator,
              {
                backgroundColor: accentBarColor,
                shadowColor: accentBarColor,
                transform: [{ translateX: indicatorX }],
              },
            ]}
          />
        )}

        {/* Interactive Tab Buttons Row */}
        <View
          style={[styles.bottomTabBar, { paddingBottom: bottomBarPadding }]}
          pointerEvents="box-none"
        >
          {TABS.map(tab => {
            const isActive = activeTab === tab.key;
            if (tab.key === 'SafeWalk') {
              const heroColor = isJourneyActive
                ? '#10B981'
                : isActive
                  ? colors.accent
                  : isDark
                    ? '#CBD5E1'
                    : colors.textSecondary;
              return (
                <TouchableOpacity
                  key={tab.key}
                  style={[styles.centerTabButton, { flex: tab.flex }]}
                  activeOpacity={1}
                  onPressIn={handleHeroPressIn}
                  onPressOut={handleHeroPressOut}
                  onPress={() => handleNavigateTab(tab.key)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isActive }}
                  accessibilityLabel={`${t('tab_safe_walk_line1')} / ${t('tab_safe_walk_line2')}`}
                >
                  <Animated.View
                    style={[
                      styles.centerHeroWrap,
                      {
                        transform: [
                          { translateY: heroTranslateY },
                          { scale: heroPressScale },
                        ],
                      },
                    ]}
                  >
                    {/* Live Trip Breathing Emerald Halo */}
                    {isJourneyActive && (
                      <Animated.View
                        pointerEvents="none"
                        style={[
                          styles.heroPulseRing,
                          {
                            opacity: pulseOpacity,
                            transform: [{ scale: pulseScale }],
                          },
                        ]}
                      />
                    )}

                    {/* Outer Cradle Ring matching navbar surface so it blends into the hairline */}
                    <View
                      style={[
                        styles.centerHeroCradle,
                        {
                          backgroundColor: colors.backgroundCard,
                          borderColor: isDark ? 'transparent' : colors.border,
                          borderWidth: isDark ? 0 : StyleSheet.hairlineWidth,
                        },
                        isDark ? styles.centerHeroCradleDark : styles.centerHeroCradleLight,
                      ]}
                    >
                      <Animated.View
                        style={[
                          styles.centerHeroCircle,
                          {
                            backgroundColor: isJourneyActive
                              ? isDark
                                ? '#0A2820'
                                : '#ECFDF5'
                              : isActive
                                ? isDark
                                  ? '#181E3B'
                                  : '#EEF2FF'
                                : isDark
                                  ? '#111827'
                                  : '#F8FAFC',
                            borderColor: isJourneyActive
                              ? '#10B981'
                              : isActive
                                ? colors.accent
                                : isDark
                                  ? 'rgba(148, 163, 184, 0.28)'
                                  : colors.border,
                            transform: [{ scale: tabScales.SafeWalk }],
                          },
                          isDark && styles.centerHeroCircleShadowDark,
                          isDark && isActive && styles.centerHeroCircleActive,
                          isDark && isJourneyActive && styles.centerHeroCircleLive,
                        ]}
                      >
                        <Image
                          source={SAFORA_TAB_ICON}
                          style={[
                            styles.centerHeroLogo,
                            { tintColor: heroColor },
                          ]}
                          resizeMode="contain"
                        />
                        {isJourneyActive && (
                          <View
                            style={[
                              styles.liveDot,
                              { borderColor: colors.backgroundCard },
                            ]}
                          />
                        )}
                      </Animated.View>
                    </View>
                  </Animated.View>

                  <View style={styles.centerLabelWrap}>
                    <Text
                      style={[
                        styles.centerTabLine1,
                        {
                          color: isJourneyActive
                            ? '#10B981'
                            : isActive
                              ? colors.accent
                              : colors.textSecondary,
                        },
                        (isActive || isJourneyActive) && styles.labelBold,
                      ]}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.15}
                    >
                      {t('tab_safe_walk_line1')}
                    </Text>
                    <Text
                      style={[
                        styles.centerTabLine2,
                        {
                          color: isJourneyActive
                            ? '#10B981'
                            : isActive
                              ? colors.accent
                              : colors.textMuted,
                        },
                        (isActive || isJourneyActive) && styles.labelBold,
                      ]}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.15}
                    >
                      {t('tab_safe_walk_line2')}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            }

            return (
              <TouchableOpacity
                key={tab.key}
                style={[styles.tabButton, { flex: tab.flex }]}
                activeOpacity={0.72}
                onPress={() => handleNavigateTab(tab.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: isActive }}
                accessibilityLabel={t(tab.labelKey)}
              >
                <Animated.View
                  style={[
                    styles.tabIconPill,
                    isActive && {
                      backgroundColor: isDark
                        ? 'rgba(99, 102, 241, 0.18)'
                        : 'rgba(79, 70, 229, 0.1)',
                    },
                    { transform: [{ scale: tabScales[tab.key] }] },
                  ]}
                >
                  <Icon
                    name={tab.icon}
                    family={tab.family}
                    size={19}
                    color={isActive ? colors.accent : colors.textMuted}
                  />
                </Animated.View>
                <Text
                  style={[
                    styles.tabLabel,
                    { color: isActive ? colors.accent : colors.textMuted },
                    isActive && styles.labelBold,
                  ]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.15}
                >
                  {t(tab.labelKey)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  screenArea: {
    flex: 1,
  },
  screenWrapper: {
    flex: 1,
  },
  visible: {
    display: 'flex',
  },
  hidden: {
    display: 'none',
  },
  tabBarOuter: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: BAR_HEADROOM,
    backgroundColor: 'transparent',
    zIndex: 30,
    elevation: 20,
  },
  tabBarBackground: {
    position: 'absolute',
    top: BAR_HEADROOM,
    left: 0,
    right: 0,
    bottom: 0,
    borderTopWidth: 1,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.28,
    shadowRadius: 12,
    elevation: 12,
  },
  slidingIndicator: {
    position: 'absolute',
    top: BAR_HEADROOM,
    left: 0,
    width: INDICATOR_WIDTH,
    height: 3,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.75,
    shadowRadius: 6,
    elevation: 15,
    zIndex: 31,
  },
  bottomTabBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingTop: 6,
    paddingHorizontal: 8,
    justifyContent: 'space-around',
    zIndex: 32,
    elevation: 20,
  },
  centerTabButton: {
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 2,
    paddingHorizontal: 2,
    marginTop: -BAR_HEADROOM,
    position: 'relative',
    zIndex: 33,
    elevation: 22,
  },
  centerHeroWrap: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 1,
  },
  heroPulseRing: {
    position: 'absolute',
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: '#10B981',
  },
  centerHeroCradle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerHeroCradleDark: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.22,
    shadowRadius: 6,
    elevation: 6,
  },
  centerHeroCradleLight: {
    shadowColor: 'transparent',
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },
  centerHeroCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  centerHeroCircleShadowDark: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 6,
  },
  centerHeroCircleActive: {
    shadowColor: '#6366F1',
    shadowOpacity: 0.5,
    shadowRadius: 10,
  },
  centerHeroCircleLive: {
    shadowColor: '#10B981',
    shadowOpacity: 0.6,
    shadowRadius: 12,
  },
  centerHeroLogo: {
    width: 26,
    height: 26,
  },
  liveDot: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: '#10B981',
    borderWidth: 1.5,
  },
  centerLabelWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    zIndex: 4,
    elevation: 0,
  },
  centerTabLine1: {
    fontSize: 9.5,
    fontWeight: '700',
    textAlign: 'center',
  },
  centerTabLine2: {
    fontSize: 9,
    fontWeight: '600',
    textAlign: 'center',
  },
  tabButton: {
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 6,
    paddingHorizontal: 2,
  },
  tabIconPill: {
    width: 46,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 3,
  },
  tabLabel: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  labelBold: {
    fontWeight: '800',
  },
});
