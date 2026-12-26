import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '../store/authStore';
import { GoogleLogo } from '../components/common/GoogleLogo';
import { Feather } from '../components/common/Icon';

interface AuthScreenProps {
  navigation: any;
  route?: any;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  navigation,
  route,
}) => {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? StatusBar.currentHeight || 28 : 0,
  );
  const initialTab =
    route?.params?.initialTab === 'register' ? 'register' : 'login';
  const prefillEmail = route?.params?.prefillEmail || '';
  const prefillName = route?.params?.prefillName || '';

  const [activeTab, setActiveTab] = useState<'login' | 'register'>(initialTab);
  const [name, setName] = useState(prefillName);
  const [email, setEmail] = useState(prefillEmail);
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  const {
    login,
    loginWithGoogle,
    register,
    enterAsGuest,
    isLoading,
    error,
    clearError,
  } = useAuthStore();

  const isEmailValid = (val: string) =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim());

  const handleAuthSubmit = async () => {
    setLocalError(null);
    clearError();

    if (!email.trim() || !password) {
      setLocalError('Please fill in your email and password.');
      return;
    }

    if (!isEmailValid(email)) {
      setLocalError('Please enter a valid email address.');
      return;
    }

    if (activeTab === 'login') {
      const ok = await login(email.trim(), password);
      if (ok) {
        // RootNavigator's needsTerms effect will automatically redirect
        // to Terms if the user hasn't accepted yet, or MainTabs if they have.
        // We just need to trigger any navigation to let the effect run.
        try {
          const user = useAuthStore.getState().user;
          const hasAccepted = Boolean(
            user?.terms_accepted_at || (user as any)?.termsAcceptedAt,
          );
          const hasAck = Boolean(
            user?.age_notice_ack || (user as any)?.ageNoticeAck,
          );

          if (!hasAccepted || !hasAck) {
            navigation.reset({
              index: 0,
              routes: [{ name: 'Terms' }],
            });
          } else {
            navigation.reset({
              index: 0,
              routes: [{ name: 'MainTabs' }],
            });
          }
        } catch {
          navigation.reset({
            index: 0,
            routes: [{ name: 'MainTabs' }],
          });
        }
      }
    } else {
      if (!name.trim()) {
        setLocalError('Please enter your full name.');
        return;
      }
      const phoneDigits = phone.replace(/\D/g, '');
      if (phoneDigits.length < 10) {
        setLocalError('Please enter a valid 10-digit phone number.');
        return;
      }
      if (password.length < 8) {
        setLocalError('Password must be at least 8 characters.');
        return;
      }
      const ok = await register(
        name.trim(),
        email.trim(),
        phone.trim(),
        password,
      );
      if (ok) {
        // New users always need to accept terms
        try {
          navigation.reset({
            index: 0,
            routes: [{ name: 'Terms' }],
          });
        } catch {
          navigation.reset({
            index: 0,
            routes: [{ name: 'Terms' }],
          });
        }
      }
    }
  };

  const handleGoogleSignIn = async () => {
    setLocalError(null);
    clearError();
    setIsGoogleLoading(true);
    try {
      const ok = await loginWithGoogle();
      if (ok) {
        try {
          const u = useAuthStore.getState().user;
          const hasTerms = Boolean(
            u?.terms_accepted_at || (u as any)?.termsAcceptedAt,
          );
          const hasAck = Boolean(u?.age_notice_ack || (u as any)?.ageNoticeAck);
          if (!hasTerms || !hasAck) {
            navigation.reset({
              index: 0,
              routes: [{ name: 'Terms' }],
            });
          } else {
            navigation.reset({
              index: 0,
              routes: [{ name: 'MainTabs' }],
            });
          }
        } catch {
          navigation.reset({
            index: 0,
            routes: [{ name: 'MainTabs' }],
          });
        }
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Google authentication failed';
      setLocalError(msg);
    } finally {
      setIsGoogleLoading(false);
    }
  };

  const displayError = localError || error;

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.container}
    >
      <StatusBar barStyle="light-content" />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: topInset + 12,
            paddingBottom: Math.max(insets.bottom, 24),
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Top Navigation Row */}
        <View style={styles.topRow}>
          <TouchableOpacity
            style={styles.backButton}
            onPress={() => navigation.goBack()}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            <Text style={styles.backButtonText}>← Profiles</Text>
          </TouchableOpacity>
          <View style={styles.badgeLive}>
            <View style={styles.liveDot} />
            <Text style={styles.badgeLiveText}>SECURE CITIZEN ACCESS</Text>
          </View>
        </View>

        {/* Title Header */}
        <View style={styles.titleSection}>
          <Text style={styles.screenTitle}>
            {activeTab === 'login' ? 'Welcome Back' : 'Create Account'}
          </Text>
          <Text style={styles.screenSubtitle}>
            {activeTab === 'login'
              ? 'Sign in to access your emergency radar & contacts'
              : 'Join the community safety network for instant SOS'}
          </Text>
        </View>

        {/* Segmented Switch [ Sign In | Create Account ] */}
        <View style={styles.segmentedContainer}>
          <TouchableOpacity
            style={[
              styles.segmentTab,
              activeTab === 'login' && styles.segmentTabActive,
            ]}
            onPress={() => {
              setActiveTab('login');
              setLocalError(null);
              clearError();
            }}
            activeOpacity={0.8}
          >
            <Text
              style={[
                styles.segmentText,
                activeTab === 'login' && styles.segmentTextActive,
              ]}
            >
              Sign In
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.segmentTab,
              activeTab === 'register' && styles.segmentTabActive,
            ]}
            onPress={() => {
              setActiveTab('register');
              setLocalError(null);
              clearError();
            }}
            activeOpacity={0.8}
          >
            <Text
              style={[
                styles.segmentText,
                activeTab === 'register' && styles.segmentTextActive,
              ]}
            >
              Create Account
            </Text>
          </TouchableOpacity>
        </View>

        {/* Error Notification */}
        {displayError && (
          <View
            style={[
              styles.errorBox,
              { flexDirection: 'row', alignItems: 'center' },
            ]}
          >
            <Feather
              name="alert-triangle"
              size={14}
              color="#EF4444"
              style={{ marginRight: 6 }}
            />
            <Text style={styles.errorText}>{displayError}</Text>
          </View>
        )}

        {/* Form Fields */}
        <View style={styles.formCard}>
          {/* Full Name (Register only) */}
          {activeTab === 'register' && (
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Full Name</Text>
              <TextInput
                style={styles.textInput}
                placeholder="e.g. Aditi Sharma"
                placeholderTextColor="#64748B"
                value={name}
                onChangeText={setName}
                autoCapitalize="words"
              />
            </View>
          )}

          {/* Email Address */}
          <View style={styles.inputGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.inputLabel}>Email Address</Text>
              {email.length > 0 && (
                <Text
                  style={[
                    styles.validationTag,
                    isEmailValid(email) ? styles.tagValid : styles.tagInvalid,
                  ]}
                >
                  {isEmailValid(email) ? 'Valid' : 'Invalid'}
                </Text>
              )}
            </View>
            <TextInput
              style={styles.textInput}
              placeholder="e.g. aditi@gmail.com"
              placeholderTextColor="#64748B"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>

          {/* Phone Number (Register only) */}
          {activeTab === 'register' && (
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Emergency Phone Number</Text>
              <TextInput
                style={styles.textInput}
                placeholder="10-digit mobile (e.g. 9876543210)"
                placeholderTextColor="#64748B"
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                maxLength={10}
              />
            </View>
          )}

          {/* Password */}
          <View style={styles.inputGroup}>
            <View style={styles.labelRow}>
              <Text style={styles.inputLabel}>Password</Text>
              <TouchableOpacity
                onPress={() => setShowPassword(!showPassword)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={styles.showToggleText}>
                  {showPassword ? 'Hide' : 'Show'}
                </Text>
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.textInput}
              placeholder="Minimum 8 characters"
              placeholderTextColor="#64748B"
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
            />
            {activeTab === 'login' && (
              <TouchableOpacity
                onPress={() =>
                  navigation.navigate('ForgotPassword', {
                    prefillEmail: email.trim(),
                  })
                }
                style={{ alignSelf: 'flex-end', marginTop: 4 }}
              >
                <Text style={styles.showToggleText}>Forgot password?</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Submit Button */}
          <TouchableOpacity
            style={styles.submitButton}
            onPress={handleAuthSubmit}
            disabled={isLoading || isGoogleLoading}
            activeOpacity={0.85}
          >
            {isLoading ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.submitButtonText}>
                {activeTab === 'login' ? 'Sign In' : 'Create Account'} →
              </Text>
            )}
          </TouchableOpacity>

          {/* Google Sign-In Divider */}
          <View style={styles.dividerRow}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerText}>or continue with</Text>
            <View style={styles.dividerLine} />
          </View>

          {/* Continue with Google Button */}
          <TouchableOpacity
            style={styles.googleButton}
            onPress={handleGoogleSignIn}
            disabled={isLoading || isGoogleLoading}
            activeOpacity={0.85}
          >
            {isGoogleLoading ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <View style={styles.googleButtonContent}>
                <GoogleLogo size={20} />
                <Text style={styles.googleButtonText}>
                  {activeTab === 'login'
                    ? 'Continue with Google'
                    : 'Sign up with Google'}
                </Text>
              </View>
            )}
          </TouchableOpacity>

          {/* Low / No Internet Offline Emergency Entry */}
          <TouchableOpacity
            style={[
              styles.offlineEntryBtn,
              {
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
              },
            ]}
            onPress={async () => {
              await enterAsGuest();
              navigation.reset({
                index: 0,
                routes: [{ name: 'MainTabs' }],
              });
            }}
            activeOpacity={0.8}
          >
            <Feather
              name="wifi-off"
              size={16}
              color="#60A5FA"
              style={{ marginRight: 8 }}
            />
            <Text style={styles.offlineEntryText}>
              In low or no internet? Continue with Offline Safety Shield →
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#070A11',
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 22,
    paddingTop: 52,
    paddingBottom: 40,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 24,
  },
  backButton: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  backButtonText: {
    color: '#818CF8',
    fontSize: 13,
    fontWeight: '700',
  },
  badgeLive: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 20,
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.3)',
    gap: 6,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  badgeLiveText: {
    color: '#10B981',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  titleSection: {
    marginBottom: 20,
  },
  screenTitle: {
    fontSize: 28,
    fontWeight: '900',
    color: '#F8FAFC',
    marginBottom: 6,
  },
  screenSubtitle: {
    fontSize: 13,
    color: '#94A3B8',
    lineHeight: 20,
  },
  segmentedContainer: {
    flexDirection: 'row',
    backgroundColor: '#0F172A',
    borderRadius: 14,
    padding: 4,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  segmentTab: {
    flex: 1,
    paddingVertical: 11,
    alignItems: 'center',
    borderRadius: 10,
  },
  segmentTabActive: {
    backgroundColor: '#4F46E5',
    shadowColor: '#4F46E5',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.4,
    shadowRadius: 6,
    elevation: 4,
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#94A3B8',
  },
  segmentTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  errorBox: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  formCard: {
    backgroundColor: '#0E1526',
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.07)',
    gap: 16,
  },
  inputGroup: {
    gap: 6,
  },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#CBD5E1',
    letterSpacing: 0.2,
  },
  validationTag: {
    fontSize: 11,
    fontWeight: '700',
  },
  tagValid: {
    color: '#10B981',
  },
  tagInvalid: {
    color: '#F87171',
  },
  showToggleText: {
    color: '#818CF8',
    fontSize: 12,
    fontWeight: '700',
  },
  textInput: {
    backgroundColor: '#070B14',
    borderWidth: 1,
    borderColor: '#1E293B',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#FFFFFF',
    fontSize: 14,
  },
  submitButton: {
    backgroundColor: '#4F46E5',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 8,
    shadowColor: '#4F46E5',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 10,
    elevation: 6,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 18,
    gap: 12,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#1E293B',
  },
  dividerText: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  googleButton: {
    backgroundColor: '#0F172A',
    borderRadius: 14,
    paddingVertical: 13,
    borderWidth: 1.2,
    borderColor: '#334155',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3,
  },
  googleButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  googleIconCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#EA4335',
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleIconLetter: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '900',
    marginTop: -1,
  },
  googleButtonText: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  offlineEntryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(79, 70, 229, 0.12)',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(99, 102, 241, 0.3)',
    marginTop: 16,
    gap: 8,
  },
  offlineEntryIcon: {
    fontSize: 16,
  },
  offlineEntryText: {
    color: '#A5B4FC',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
    flex: 1,
  },
});
