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
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
}

const TABS: TabItem[] = [
  { key: 'Home', labelKey: 'tab_home', icon: 'home', family: 'feather' },
  { key: 'Map', labelKey: 'tab_map', icon: 'map', family: 'feather' },
  { key: 'SafeWalk', labelKey: 'tab_safe_walk', icon: 'walking', family: 'fa' },
  { key: 'Chat', labelKey: 'tab_chat', icon: 'message-circle', family: 'feather' },
  { key: 'Profile', labelKey: 'tab_profile', icon: 'user', family: 'feather' },
];

export const MainTabNavigator: React.FC = () => {
  const { t } = useLanguage();
  const { colors, isDark } = useTheme();
  const isJourneyActive = useJourneyStore(state => state.isActive);
  const insets = useSafeAreaInsets();
  // Safe bottom padding for Android 3-button navigation (~48dp), gesture bar (~16-24dp), or hardware buttons (0dp)
  const bottomBarPadding =
    Math.max(insets.bottom, 12) + (insets.bottom > 0 ? 4 : 0);

  const [activeTab, setActiveTab] = useState<TabKey>('Home');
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
  const [tabHistory, setTabHistory] = useState<TabKey[]>(['Home']);
  const lastBackPressRef = useRef<number>(0);

  const handleConsumeSafeWalkParams = useCallback(() => {
    setSafeWalkDestination(undefined);
    setSafeWalkMode(undefined);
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
      // Set or update mapParams (e.g. { openReport: true, showHeatmap: boolean })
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

  // Hardware Android Back Button Handler
  useEffect(() => {
    const onBackPress = () => {
      // 1. If we have a tab history stack, pop one step back
      if (tabHistory.length > 1) {
        const nextHistory = tabHistory.slice(0, tabHistory.length - 1);
        const previousTab = nextHistory[nextHistory.length - 1];
        setTabHistory(nextHistory);
        setActiveTab(previousTab);
        return true;
      }

      // 2. If activeTab is not Home, navigate back to Home
      if (activeTab !== 'Home') {
        setActiveTab('Home');
        setTabHistory(['Home']);
        return true;
      }

      // 3. User is on Home tab with no prior stack: require double-tap back within 2s to exit
      const now = Date.now();
      if (now - lastBackPressRef.current < 2000) {
        return false; // Let OS exit app
      }

      lastBackPressRef.current = now;
      if (Platform.OS === 'android') {
        ToastAndroid.show(
          'Press back again to exit Safora',
          ToastAndroid.SHORT,
        );
      }
      return true; // Consume event, prevent accidental exit
    };

    const backSubscription = BackHandler.addEventListener(
      'hardwareBackPress',
      onBackPress,
    );

    return () => backSubscription.remove();
  }, [tabHistory, activeTab]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Screen Container with preserved screen state */}
      <View style={styles.screenArea}>
        <View
          style={[
            styles.screenWrapper,
            activeTab === 'Home' ? styles.visible : styles.hidden,
          ]}
        >
          <HomeScreen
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
            isFocused={activeTab === 'Map'}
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
            isFocused={activeTab === 'SafeWalk'}
          />
        </View>

        <View
          style={[
            styles.screenWrapper,
            activeTab === 'Chat' ? styles.visible : styles.hidden,
          ]}
        >
          <ChatScreen isFocused={activeTab === 'Chat'} />
        </View>

        <View
          style={[
            styles.screenWrapper,
            activeTab === 'Profile' ? styles.visible : styles.hidden,
          ]}
        >
          <ProfileScreen />
        </View>
      </View>

      {/* Bottom Navigation Bar Wrapper with 24dp transparent top headroom so Android keeps the entire raised logo button clickable */}
      <View style={styles.tabBarOuter} pointerEvents="box-none">
        {/* Solid bar background behind the lower portion only */}
        <View
          pointerEvents="none"
          style={[
            styles.tabBarBackground,
            {
              backgroundColor: colors.backgroundCard,
              borderTopColor: colors.border,
            },
          ]}
        />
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
                  : colors.textSecondary;
              return (
                <TouchableOpacity
                  key={tab.key}
                  style={styles.centerTabButton}
                  activeOpacity={0.82}
                  onPress={() => handleNavigateTab(tab.key)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isActive }}
                  accessibilityLabel={`${t('tab_safe_walk_line1')} / ${t('tab_safe_walk_line2')}`}
                >
                  <View
                    style={[
                      styles.centerHeroCircle,
                      {
                        backgroundColor: isJourneyActive
                          ? isDark
                            ? '#0A221C'
                            : '#ECFDF5'
                          : isActive
                            ? isDark
                              ? '#171C34'
                              : '#EEF2FF'
                            : colors.backgroundCard,
                        borderColor: isJourneyActive
                          ? '#10B981'
                          : isActive
                            ? colors.accent
                            : colors.border,
                      },
                      isActive && styles.centerHeroCircleActive,
                      isJourneyActive && styles.centerHeroCircleLive,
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
                  </View>
                  <View style={styles.centerLabelWrap}>
                    <Text
                      style={[
                        styles.centerTabLine1,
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
                style={[
                  styles.tabButton,
                  isActive && {
                    backgroundColor: isDark
                      ? 'rgba(79, 70, 229, 0.12)'
                      : 'rgba(79, 70, 229, 0.08)',
                  },
                ]}
                activeOpacity={0.7}
                onPress={() => handleNavigateTab(tab.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: isActive }}
                accessibilityLabel={t(tab.labelKey)}
              >
                {isActive && (
                  <View
                    style={[
                      styles.activeGlowLine,
                      { backgroundColor: colors.accent },
                    ]}
                  />
                )}
                <View style={styles.tabIconContainer}>
                  <Icon
                    name={tab.icon}
                    family={tab.family}
                    size={20}
                    color={isActive ? colors.accent : colors.textMuted}
                  />
                </View>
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
    position: 'relative',
    paddingTop: 22,
    backgroundColor: 'transparent',
    zIndex: 20,
    elevation: 16,
  },
  tabBarBackground: {
    position: 'absolute',
    top: 22,
    left: 0,
    right: 0,
    bottom: 0,
    borderTopWidth: 1,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 12,
  },
  bottomTabBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingBottom: 12,
    paddingTop: 6,
    paddingHorizontal: 8,
    justifyContent: 'space-around',
    zIndex: 21,
    elevation: 16,
  },
  centerTabButton: {
    flex: 1.15,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 2,
    paddingHorizontal: 2,
    marginTop: -22,
    position: 'relative',
    zIndex: 22,
    elevation: 18,
  },
  centerHeroCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    marginBottom: 3,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 18,
    position: 'relative',
  },
  centerHeroCircleActive: {
    shadowColor: '#6366F1',
    shadowOpacity: 0.45,
    shadowRadius: 10,
  },
  centerHeroCircleLive: {
    shadowColor: '#10B981',
    shadowOpacity: 0.55,
    shadowRadius: 12,
  },
  centerHeroLogo: {
    width: 28,
    height: 28,
  },
  liveDot: {
    position: 'absolute',
    top: 3,
    right: 3,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: '#10B981',
    borderWidth: 1.5,
  },
  centerLabelWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerTabLine1: {
    fontSize: 10,
    fontWeight: '700',
    textAlign: 'center',
  },
  centerTabLine2: {
    fontSize: 9.5,
    fontWeight: '600',
    textAlign: 'center',
  },
  tabButton: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 2,
    borderRadius: 12,
    position: 'relative',
  },
  activeGlowLine: {
    position: 'absolute',
    top: -6,
    width: 24,
    height: 3,
    borderRadius: 2,
  },
  tabIconContainer: {
    marginBottom: 4,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  labelBold: {
    fontWeight: '800',
  },
});
