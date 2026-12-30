import React, { Component, ReactNode, useEffect, useLayoutEffect } from 'react';
import {
  StatusBar,
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  AppState,
  Platform,
  PermissionsAndroid,
} from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { RootNavigator } from './src/navigation/RootNavigator';
import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { notificationService } from './src/services/notificationService';
import {
  requestLocationPermission,
  setIncludeNotificationsInStartupPrompt,
} from './src/services/locationService';
import { syncSafetyCodesFromServer } from './src/services/safetyCodesSyncService';
import { reconcileTokensWithNative } from './src/services/tokenService';
import { ensureSocketConnected } from './src/services/socketService';
import {
  initCrashReporting,
  recordCrashError,
  setCrashUserId,
} from './src/services/crashReportingService';
import { GuardianSosLiveModal } from './src/components/guardian/GuardianSosLiveModal';
import { useAuthStore } from './src/store/authStore';
import { userNeedsTerms } from './src/utils/authHelpers';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMsg: string;
  resetKey: number;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMsg: '', resetKey: 0 };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMsg: error?.message || 'Unexpected application error',
    };
  }

  componentDidCatch(error: Error, errorInfo: any) {
    console.warn('[ERROR BOUNDARY CAUGHT]', error, errorInfo);
    recordCrashError(error, 'ErrorBoundary');
  }

  handleRestart = () => {
    this.setState(prev => ({
      hasError: false,
      errorMsg: '',
      resetKey: prev.resetKey + 1,
    }));
  };

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.errorContainer}>
          <Text style={styles.errorEmoji}>🛡️</Text>
          <Text style={styles.errorTitle}>SAFORA Safe Recovery</Text>
          <Text style={styles.errorText}>
            Something unexpected happened. Your safety data and account are
            unaffected.
          </Text>
          <TouchableOpacity
            style={styles.restartBtn}
            onPress={this.handleRestart}
          >
            <Text style={styles.restartBtnText}>Restart SAFORA</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return (
      <React.Fragment key={this.state.resetKey}>
        {this.props.children}
      </React.Fragment>
    );
  }
}

function AppContent(): React.JSX.Element {
  const { colors, isDark } = useTheme();
  const isAuthenticated = useAuthStore(state => state.isAuthenticated);
  const isGuest = useAuthStore(state => state.isGuest);
  const isHydrated = useAuthStore(state => state.isHydrated);
  const canReceiveAlerts = isAuthenticated && !isGuest;
  const user = useAuthStore(state => state.user);
  const needsTerms = isAuthenticated && !isGuest && userNeedsTerms(user);

  useEffect(() => {
    initCrashReporting();
  }, []);

  useEffect(() => {
    if (!isHydrated) return;
    setCrashUserId(isAuthenticated && !isGuest ? user?.id : null);
  }, [isHydrated, isAuthenticated, isGuest, user?.id]);

  // Run before child tab useEffects (Home/Map/SafeWalk) so the very first
  // requestLocationPermission() call bundles POST_NOTIFICATIONS atomically.
  useLayoutEffect(() => {
    setIncludeNotificationsInStartupPrompt(
      Boolean(isHydrated && isAuthenticated && canReceiveAlerts && !needsTerms),
    );
  }, [isHydrated, isAuthenticated, canReceiveAlerts, needsTerms]);

  useEffect(() => {
    if (!isHydrated || !isAuthenticated || needsTerms) {
      return;
    }

    let cancelled = false;
    let startTimer: ReturnType<typeof setTimeout> | null = null;
    let gapTimer: ReturnType<typeof setTimeout> | null = null;
    let hasRunStartupFlow = false;
    let isRunningSequence = false;

    const delay = (ms: number) =>
      new Promise<void>(resolve => {
        const t = setTimeout(resolve, ms);
        gapTimer = t;
      });

    // On Android 13+, requestLocationPermission() atomically bundles POST_NOTIFICATIONS +
    // FINE/COARSE inside a single PermissionsAndroid.requestMultiple() call so child tabs
    // (Home/Map/SafeWalk) calling getCurrentCoordinates() on mount can never race ahead and
    // drop the Notification dialog.
    const runStartupPermissions = async () => {
      if (
        isRunningSequence ||
        hasRunStartupFlow ||
        cancelled ||
        AppState.currentState !== 'active'
      ) {
        return;
      }
      isRunningSequence = true;
      hasRunStartupFlow = true;
      try {
        if (Platform.OS === 'android') {
          try {
            await requestLocationPermission();
          } catch {}

          if (!cancelled && canReceiveAlerts) {
            let notifGranted = true;
            if (Number(Platform.Version) >= 33) {
              try {
                notifGranted = await PermissionsAndroid.check(
                  PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
                );
              } catch {
                notifGranted = false;
              }
            }
            if (!cancelled && notifGranted) {
              notificationService
                .completeInitializationAfterPermission()
                .catch(() => {});
            }
          }
        } else {
          let notifGranted = false;
          if (canReceiveAlerts) {
            try {
              notifGranted = await notificationService.requestUserPermission();
            } catch {}
            if (!cancelled) {
              await delay(650);
            }
          }
          if (!cancelled && AppState.currentState === 'active') {
            try {
              await requestLocationPermission();
            } catch {}
          }
          if (!cancelled && canReceiveAlerts && notifGranted) {
            notificationService
              .completeInitializationAfterPermission()
              .catch(() => {});
          }
        }
      } finally {
        isRunningSequence = false;
      }
    };

    // Start immediately so startup permission bundling runs before/with tab mounts
    startTimer = setTimeout(() => {
      runStartupPermissions();
    }, 0);

    if (canReceiveAlerts) {
      reconcileTokensWithNative()
        .catch(() => null)
        .finally(() => {
          if (!cancelled) {
            ensureSocketConnected().catch(() => {});
          }
        });
      syncSafetyCodesFromServer().catch(() => {});
    }

    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        if (!hasRunStartupFlow) {
          runStartupPermissions();
        }
        if (canReceiveAlerts) {
          reconcileTokensWithNative()
            .catch(() => null)
            .finally(() => {
              ensureSocketConnected().catch(() => {});
            });
        }
      }
    });

    return () => {
      cancelled = true;
      if (startTimer) clearTimeout(startTimer);
      if (gapTimer) clearTimeout(gapTimer);
      subscription.remove();
    };
  }, [isHydrated, isAuthenticated, canReceiveAlerts, needsTerms]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <RootNavigator />
      {canReceiveAlerts && <GuardianSosLiveModal />}
    </View>
  );
}

function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <ThemeProvider>
          <AppContent />
        </ThemeProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  errorContainer: {
    flex: 1,
    backgroundColor: '#070A11',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  errorEmoji: {
    fontSize: 52,
    marginBottom: 16,
  },
  errorTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '900',
    marginBottom: 8,
    textAlign: 'center',
  },
  errorText: {
    color: '#9CA3AF',
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 24,
    lineHeight: 20,
  },
  restartBtn: {
    backgroundColor: '#4F46E5',
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 14,
  },
  restartBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
});

export default App;
