import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  BackHandler,
  ToastAndroid,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../theme/colors';
import { Icon, IconFamily } from '../components/common/Icon';
import { useLanguage } from '../i18n/LanguageContext';
import { HomeScreen } from '../screens/HomeScreen';
import { MapScreen } from '../screens/MapScreen';
import { SafeWalkScreen } from '../screens/SafeWalkScreen';
import { ChatScreen } from '../screens/ChatScreen';
import { ProfileScreen } from '../screens/ProfileScreen';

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
  const [mapParams, setMapParams] = useState<any>(undefined);
  const [tabHistory, setTabHistory] = useState<TabKey[]>(['Home']);
  const lastBackPressRef = useRef<number>(0);

  const handleNavigateTab = (tab: TabKey, params?: any) => {
    if (params?.destination) {
      setSafeWalkDestination(params.destination);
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
    <View style={styles.container}>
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

      {/* Sleek Bottom Navigation Bar */}
      <View style={[styles.bottomTabBar, { paddingBottom: bottomBarPadding }]}>
        {TABS.map(tab => {
          const isActive = activeTab === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.tabButton, isActive && styles.tabButtonActive]}
              activeOpacity={0.7}
              onPress={() => handleNavigateTab(tab.key)}
            >
              {isActive && <View style={styles.activeGlowLine} />}
              <View style={styles.tabIconContainer}>
                <Icon
                  name={tab.icon}
                  family={tab.family}
                  size={20}
                  color={isActive ? colors.accent : colors.textMuted}
                />
              </View>
              <Text
                style={[styles.tabLabel, isActive && styles.tabLabelActive]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
              >
                {t(tab.labelKey)}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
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
  bottomTabBar: {
    flexDirection: 'row',
    backgroundColor: colors.backgroundCard,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingBottom: 12,
    paddingTop: 8,
    paddingHorizontal: 8,
    justifyContent: 'space-around',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 12,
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
  tabButtonActive: {
    backgroundColor: 'rgba(79, 70, 229, 0.12)',
  },
  activeGlowLine: {
    position: 'absolute',
    top: -8,
    width: 24,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.accent,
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
    color: colors.textMuted,
  },
  tabLabelActive: {
    color: colors.accent,
    fontWeight: '800',
  },
});
