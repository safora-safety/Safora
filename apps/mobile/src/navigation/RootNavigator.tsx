import React, { useEffect, useRef } from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import {
  NavigationContainer,
  createNavigationContainerRef,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuthStore } from '../store/authStore';
import { AccountSelectScreen } from '../screens/AccountSelectScreen';
import { AuthScreen } from '../screens/AuthScreen';
import { OnboardingScreen } from '../screens/OnboardingScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { NotificationScreen } from '../screens/NotificationScreen';
import { GuardianLiveScreen } from '../screens/GuardianLiveScreen';
import { TermsScreen } from '../screens/TermsScreen';
import { VerifyEmailScreen } from '../screens/VerifyEmailScreen';
import { ForgotPasswordScreen } from '../screens/ForgotPasswordScreen';
import { ResetPasswordScreen } from '../screens/ResetPasswordScreen';
import { MainTabNavigator } from './MainTabNavigator';
import { LanguageProvider } from '../i18n/LanguageContext';
import { useTheme } from '../theme/ThemeContext';
import { userNeedsTerms } from '../utils/authHelpers';
import { flushPendingNotificationRoute } from '../utils/notificationRouter';

export type RootStackParamList = {
  AccountSelect: undefined;
  Auth:
    | {
        initialTab?: 'login' | 'register';
        prefillEmail?: string;
        prefillName?: string;
      }
    | undefined;
  Onboarding: undefined;
  MainTabs:
    | {
        targetTab?: 'Home' | 'Map' | 'SafeWalk' | 'Chat' | 'Profile';
        tabNavSeq?: number;
        latitude?: number;
        longitude?: number;
        profileSubTab?: 'guardians' | 'escorting';
        threadId?: string | number;
        chatKind?: string;
        chatRefId?: number;
        chatPeerUserId?: number;
        chatSenderName?: string;
        chatNavSeq?: number;
      }
    | undefined;
  Settings:
    | {
        openSupportReports?: boolean;
        supportNavSeq?: number;
      }
    | undefined;
  Notifications: undefined;
  GuardianLive:
    | {
        journeyId?: string | number;
        walkerName?: string;
        initialLocation?: { latitude: number; longitude: number };
      }
    | undefined;
  Terms: undefined;
  VerifyEmail: undefined;
  ForgotPassword: { prefillEmail?: string } | undefined;
  ResetPassword: { email?: string } | undefined;
};

export const navigationRef = createNavigationContainerRef<RootStackParamList>();

const Stack = createNativeStackNavigator<RootStackParamList>();

export const RootNavigator: React.FC = () => {
  const { colors } = useTheme();
  const {
    user,
    isAuthenticated,
    isGuest,
    isHydrated,
    hasSeenOnboarding,
    hydrateAuth,
  } = useAuthStore();

  useEffect(() => {
    hydrateAuth();
  }, [hydrateAuth]);

  // Show Terms until user explicitly confirms 18+ and accepts terms
  const needsTerms = isAuthenticated && !isGuest && userNeedsTerms(user);

  const prevAuthRef = useRef(isAuthenticated);
  const prevIsGuestRef = useRef(isGuest);
  const prevNeedsTermsRef = useRef(needsTerms);

  // Handle auth state transitions and terms completion cleanly without double-reset races
  useEffect(() => {
    if (!isHydrated) return;
    if (navigationRef.isReady()) {
      const currentRouteName = navigationRef.getCurrentRoute()?.name;
      const onRecoveryRoute =
        currentRouteName === 'ForgotPassword' ||
        currentRouteName === 'ResetPassword' ||
        currentRouteName === 'VerifyEmail';

      if (isAuthenticated) {
        const authJustChanged = prevAuthRef.current !== true;
        const guestToMember = prevIsGuestRef.current === true && isGuest === false;
        const termsJustCompleted =
          prevNeedsTermsRef.current === true && needsTerms === false;
        const termsJustRequired =
          prevNeedsTermsRef.current === false && needsTerms === true;

        if (
          needsTerms &&
          (authJustChanged || guestToMember || termsJustRequired) &&
          !onRecoveryRoute
        ) {
          navigationRef.reset({
            index: 0,
            routes: [{ name: 'Terms' }],
          });
        } else if (
          !needsTerms &&
          (authJustChanged || guestToMember || termsJustCompleted)
        ) {
          navigationRef.reset({
            index: 0,
            routes: [{ name: 'MainTabs' }],
          });
        }
      } else if (prevAuthRef.current === true) {
        const dest = hasSeenOnboarding ? 'AccountSelect' : 'Onboarding';
        navigationRef.reset({
          index: 0,
          routes: [{ name: dest }],
        });
      }
      prevAuthRef.current = isAuthenticated;
      prevIsGuestRef.current = isGuest;
      prevNeedsTermsRef.current = needsTerms;

      if (isAuthenticated && !needsTerms) {
        flushPendingNotificationRoute();
      }
    }
  }, [isAuthenticated, isGuest, isHydrated, needsTerms, hasSeenOnboarding]);

  // Show splash loader while rehydrating stored login session
  if (!isHydrated) {
    return (
      <View
        style={[
          styles.loaderContainer,
          { backgroundColor: colors.background },
        ]}
      >
        <ActivityIndicator size="large" color={colors.accent} />
      </View>
    );
  }

  // Dynamically calculate initial route so it always exists in the navigator
  const initialRoute = isAuthenticated
    ? needsTerms
      ? 'Terms'
      : 'MainTabs'
    : !hasSeenOnboarding
      ? 'Onboarding'
      : 'AccountSelect';

  return (
    <LanguageProvider>
      <NavigationContainer
        ref={navigationRef}
        onReady={() => {
          if (isAuthenticated && !needsTerms) {
            flushPendingNotificationRoute();
          }
        }}
      >
        <Stack.Navigator
          id="root"
          initialRouteName={initialRoute}
          screenOptions={{
            headerShown: false,
            animation: 'fade',
          }}
        >
          <Stack.Screen name="MainTabs" component={MainTabNavigator} />
          <Stack.Screen name="Terms" component={TermsScreen} />
          <Stack.Screen name="AccountSelect" component={AccountSelectScreen} />
          <Stack.Screen name="Auth" component={AuthScreen} />
          <Stack.Screen name="Onboarding" component={OnboardingScreen} />
          <Stack.Screen
            name="Settings"
            component={SettingsScreen}
            options={{ animation: 'slide_from_right' }}
          />
          <Stack.Screen
            name="Notifications"
            component={NotificationScreen}
            options={{ animation: 'slide_from_right' }}
          />
          <Stack.Screen
            name="GuardianLive"
            component={GuardianLiveScreen}
            options={{ animation: 'slide_from_right' }}
          />
          <Stack.Screen
            name="VerifyEmail"
            component={VerifyEmailScreen}
            options={{ animation: 'slide_from_right' }}
          />
          <Stack.Screen
            name="ForgotPassword"
            component={ForgotPasswordScreen}
            options={{ animation: 'slide_from_right' }}
          />
          <Stack.Screen
            name="ResetPassword"
            component={ResetPasswordScreen}
            options={{ animation: 'slide_from_right' }}
          />
        </Stack.Navigator>
      </NavigationContainer>
    </LanguageProvider>
  );
};

const styles = StyleSheet.create({
  loaderContainer: {
    flex: 1,
    backgroundColor: '#070A11',
    justifyContent: 'center',
    alignItems: 'center',
  },
});
