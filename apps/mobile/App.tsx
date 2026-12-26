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
import { ensureSocketConnected } from './src/services/socketService';
import { GuardianSosLiveModal } from './src/components/guardian/GuardianSosLiveModal';
import { useAuthStore } from './src/store/authStore';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMsg: string;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMsg: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMsg: error?.message || 'Unexpected application error',
    };
  }

  componentDidCatch(error: Error, errorInfo: any) {
    console.warn('[ERROR BOUNDARY CAUGHT]', error, errorInfo);
  }

  handleRestart = () => {
    this.setState({ hasError: false, errorMsg: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.errorContainer}>
          <Text style={styles.errorEmoji}>🛡️</Text>
          <Text style={styles.errorTitle}>SAFORA Safe Recovery</Text>
          <Text style={styles.errorText}>
            A minor startup transition occurred, but your app data is safe.
          </Text>
          <TouchableOpacity
            style={styles.restartBtn}
            onPress={this.handleRestart}
          >
            <Text style={styles.restartBtnText}>Continue to SAFORA</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

function AppContent(): React.JSX.Element {
  const { colors, isDark } = useTheme();
  const isAuthenticated = useAuthStore(state => state.isAuthenticated);
  const isGuest = useAuthStore(state => state.isGuest);
  const isHydrated = useAuthStore(state => state.isHydrated);
  const canReceiveAlerts = isAuthenticated && !isGuest;

  useEffect(() => {
    if (!isHydrated || !isAuthenticated) {
      return;
    }

    let cancelled = false;

    // Request OS runtime permissions back-to-back with ZERO network calls in between:
    // Notification dialog -> Location dialog -> background FCM token registration.
    (async () => {
      let hasNotifPermission = false;
      if (canReceiveAlerts) {
        try {
          hasNotifPermission = await notificationService.requestUserPermission();
        } catch {}
      }
      if (!cancelled) {
        try {
          await requestLocationPermission();
        } catch {}
      }
      if (!cancelled && canReceiveAlerts && hasNotifPermission) {
        notificationService.completeInitializationAfterPermission().catch(() => {});
      }
    })();

    if (canReceiveAlerts) {
      ensureSocketConnected().catch(() => {});
    }

    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'active' && canReceiveAlerts) {
        ensureSocketConnected().catch(() => {});
      }
    });

    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [isHydrated, isAuthenticated, canReceiveAlerts]);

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
