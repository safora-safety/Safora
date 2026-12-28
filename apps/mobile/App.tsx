import React, { Component, ReactNode, useEffect } from 'react';
import {
  StatusBar,
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  AppState,
} from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { RootNavigator } from './src/navigation/RootNavigator';
import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { notificationService } from './src/services/notificationService';
import { requestLocationPermission } from './src/services/locationService';
import { syncSafetyCodesFromServer } from './src/services/safetyCodesSyncService';
import { reconcileTokensWithNative } from './src/services/tokenService';
import { ensureSocketConnected } from './src/services/socketService';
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
    if (!isHydrated || !isAuthenticated || needsTerms) {
      return;
    }

    let cancelled = false;
    let startTimer: ReturnType<typeof setTimeout> | null = null;
    let gapTimer: ReturnType<typeof setTimeout> | null = null;
    let hasRequestedNotif = !canReceiveAlerts;
    let hasRequestedLocation = false;
    let notifGranted = false;
    let isRunningSequence = false;

    const delay = (ms: number) =>
      new Promise<void>(resolve => {
        const t = setTimeout(resolve, ms);
        gapTimer = t;
      });

    // Request OS runtime permissions sequentially with settle delays so Android 13-15
    // PermissionController finishes closing dialog #1 and returns window focus before dialog #2.
    const runStartupPermissions = async () => {
      if (
        isRunningSequence ||
        (hasRequestedNotif && hasRequestedLocation) ||
        cancelled ||
        AppState.currentState !== 'active'
      ) {
        return;
      }
      isRunningSequence = true;
      try {
        if (!hasRequestedNotif) {
          hasRequestedNotif = true;
          try {
            notifGranted = await notificationService.requestUserPermission();
          } catch {}
          if (!cancelled) {
            // Give Android's PermissionController time to dismiss and restore Activity focus
            await delay(650);
          }
        }

        if (!cancelled && !hasRequestedLocation && AppState.currentState === 'active') {
          hasRequestedLocation = true;
          try {
            await requestLocationPermission();
          } catch {}
        }

        if (!cancelled && canReceiveAlerts && notifGranted) {
          notificationService.completeInitializationAfterPermission().catch(() => {});
        }
      } finally {
        isRunningSequence = false;
      }
    };

    // Wait briefly for Auth/Terms -> MainTabs navigation transition to settle
    startTimer = setTimeout(() => {
      runStartupPermissions();
    }, 500);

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
        if (!hasRequestedNotif || !hasRequestedLocation) {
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
