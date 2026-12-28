import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  StatusBar,
  ActivityIndicator,
  BackHandler,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { useAuthStore } from '../store/authStore';
import { colors } from '../theme/colors';
import { Feather } from '../components/common/Icon';

interface TermsScreenProps {
  navigation: any;
  route?: any;
}

export const TermsScreen: React.FC<TermsScreenProps> = ({
  navigation,
  route: _route,
}) => {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? StatusBar.currentHeight || 28 : 0,
  );
  const isFocused = useIsFocused();
  const { user, isGuest, updateProfile, isLoading } = useAuthStore();

  // Determine if we're in a mandatory flow (no back stack) vs opened from Settings
  const canGoBack = navigation.canGoBack();

  // Require explicit 18+ confirmation (never auto-pre-checked from legacy age field)
  const [ageConfirmed18Plus, setAgeConfirmed18Plus] = useState(
    Boolean(user?.ageConfirmed18Plus || user?.age_confirmed_18_plus),
  );
  const [consentLocation, setConsentLocation] = useState(
    user?.consents?.location !== false,
  );
  const [consentMic, setConsentMic] = useState(
    user?.consents?.microphone !== false,
  );
  const [consentNotif, setConsentNotif] = useState(
    user?.consents?.notifications !== false,
  );
  const [consentSms, setConsentSms] = useState(
    user?.consents?.sms !== false,
  );
  const [termsAccepted, setTermsAccepted] = useState(
    Boolean(user?.terms_accepted_at || user?.termsAcceptedAt),
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Block hardware back button when Terms is mandatory (no back stack)
  // so the user cannot bypass the consent screen
  useEffect(() => {
    if (canGoBack || !isFocused) return; // Allow back when opened from Settings or not focused

    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      // Return true to prevent default back behavior
      return true;
    });
    return () => handler.remove();
  }, [canGoBack, isFocused]);

  const handleSubmit = async () => {
    setErrorMsg(null);

    if (!ageConfirmed18Plus) {
      setErrorMsg(
        'Self-serve accounts require confirmation that you are 18 or older. Teen accounts will open after verifiable parental consent review.',
      );
      return;
    }

    if (!termsAccepted) {
      setErrorMsg('You must agree to the Safety Terms & Privacy Policy.');
      return;
    }

    try {
      const success = await updateProfile({
        ageNoticeAck: true,
        ageConfirmed18Plus: true,
        consents: {
          location: consentLocation,
          microphone: consentMic,
          notifications: consentNotif,
          sms: consentSms,
        },
        termsAcceptedAt: new Date().toISOString(),
      } as any);

      if (success) {
        // RootNavigator handles redirecting to MainTabs when needsTerms transitions true -> false.
        // Only goBack explicitly when opened as an optional modal/screen from Settings.
        if (canGoBack) {
          navigation.goBack();
        }
      } else {
        setErrorMsg(
          useAuthStore.getState().error ||
            'Unable to save settings. Please check your connection.',
        );
      }
    } catch {
      setErrorMsg('Network error. Please try again.');
    }
  };

  return (
    <View
      style={[
        styles.container,
        {
          paddingTop: topInset + (canGoBack ? 4 : 12),
          paddingBottom: Math.max(insets.bottom, 16),
        },
      ]}
    >
      <StatusBar barStyle="light-content" />

      {/* Top Action Bar — only show Back when navigated from Settings */}
      {canGoBack && (
        <View style={styles.topBar}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => navigation.goBack()}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            <Text style={styles.backBtnText}>← Back</Text>
          </TouchableOpacity>
        </View>
      )}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={styles.header}>
          <Feather
            name="shield"
            size={28}
            color="#10B981"
            style={{ marginBottom: 8 }}
          />
          <Text style={styles.title}>Safety Terms & Privacy</Text>
          <Text style={styles.subtitle}>
            Please review how SAFORA protects you and handles data.
          </Text>
        </View>

        {/* Plain-Language Terms Content */}
        <View style={styles.card}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              marginBottom: 6,
            }}
          >
            <Feather
              name="map-pin"
              size={14}
              color="#38BDF8"
              style={{ marginRight: 6 }}
            />
            <Text style={styles.sectionHeader}>What We Collect</Text>
          </View>
          <Text style={styles.bodyText}>
            • <Text style={styles.bold}>Live Location:</Text> Collected only
            during active Safe Walk sessions or when you press SOS, used to
            monitor corridor safety and alert guardians.
          </Text>
          <Text style={styles.bodyText}>
            • <Text style={styles.bold}>Community Reports:</Text> Hazard
            reports, categories, and photos you choose to submit to the
            community safety radar. Reports are anonymous by default unless
            you opt in with "Show my first name publicly".
          </Text>
          <Text style={styles.bodyText}>
            • <Text style={styles.bold}>Emergency Audio:</Text> Optional
            30-second ambient audio captured only upon emergency SOS trigger to
            document distress.
          </Text>
        </View>

        <View style={styles.card}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              marginBottom: 6,
            }}
          >
            <Feather
              name="target"
              size={14}
              color="#10B981"
              style={{ marginRight: 6 }}
            />
            <Text style={styles.sectionHeader}>Why We Collect It</Text>
          </View>
          <Text style={styles.bodyText}>
            To calculate route deviation warnings, dispatch alerts to your
            designated trusted contacts, and power the real-time community
            safety index.
          </Text>
        </View>

        <View style={styles.card}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              marginBottom: 6,
            }}
          >
            <Feather
              name="alert-octagon"
              size={14}
              color="#EF4444"
              style={{ marginRight: 6 }}
            />
            <Text style={styles.sectionHeader}>
              Emergency SOS & Guardian Protocol
            </Text>
          </View>
          <Text style={styles.bodyText}>
            • <Text style={styles.bold}>Designated Guardians:</Text> When you
            trigger SOS, high-priority push notifications with your live GPS
            location are sent to your registered Safora guardians, and you can
            send direct carrier SMS alerts via your phone&apos;s SMS app.
          </Text>
          <Text style={[styles.bodyText, { marginTop: 6 }]}>
            • <Text style={styles.bold}>If No Contacts Configured:</Text> If no
            personal guardians are added to your profile, SAFORA shows a direct
            112 dial button and SMS option, and does not automatically dispatch
            to emergency services. We strongly recommend adding at least 1
            trusted guardian and always calling 112 directly in an immediate
            emergency.
          </Text>
        </View>

        <View style={styles.card}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              marginBottom: 6,
            }}
          >
            <Feather
              name="info"
              size={14}
              color="#F59E0B"
              style={{ marginRight: 6 }}
            />
            <Text style={styles.sectionHeader}>Project & Emergency Notice</Text>
          </View>
          <Text style={styles.bodyText}>
            SAFORA is an academic / beta college project. It provides companion
            and escort assistance but is{' '}
            <Text style={styles.bold}>not a replacement for calling 112</Text>.
            In an immediate life-threatening emergency, always dial 112
            directly.
          </Text>
          <Text style={[styles.bodyText, { marginTop: 8 }]}>
            Contact / Inquiries:{' '}
            <Text style={{ color: colors.accent }}>support@safora.app</Text>
          </Text>
        </View>

        {/* Age Gate & Unbundled Consents (AGE-1 / DPDP Act) */}
        <View style={styles.card}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              marginBottom: 6,
            }}
          >
            <Feather
              name="user-check"
              size={14}
              color="#6366F1"
              style={{ marginRight: 6 }}
            />
            <Text style={styles.sectionHeader}>18+ Confirmation &amp; Consents</Text>
          </View>
          <Text style={styles.bodyText}>
            No date of birth is collected. Under India&apos;s DPDP Act, self-serve
            accounts are currently for adults (18+). These toggles record your
            in-app preferences; actual device access is enforced by Android
            permissions in System Settings.
          </Text>

          <TouchableOpacity
            style={styles.checkboxRow}
            activeOpacity={0.7}
            onPress={() => setAgeConfirmed18Plus(!ageConfirmed18Plus)}
          >
            <View
              style={[
                styles.checkbox,
                ageConfirmed18Plus && styles.checkboxActive,
              ]}
            >
              {ageConfirmed18Plus && (
                <Feather name="check" size={13} color="#FFFFFF" />
              )}
            </View>
            <Text style={styles.checkboxLabel}>
              I confirm that I am <Text style={styles.bold}>18 years or older</Text>.
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.checkboxRow}
            activeOpacity={0.7}
            onPress={() => setConsentLocation(!consentLocation)}
          >
            <View
              style={[styles.checkbox, consentLocation && styles.checkboxActive]}
            >
              {consentLocation && (
                <Feather name="check" size={13} color="#FFFFFF" />
              )}
            </View>
            <Text style={styles.checkboxLabel}>
              Location access during active Safe Walks, check-ins, and SOS only.
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.checkboxRow}
            activeOpacity={0.7}
            onPress={() => setConsentMic(!consentMic)}
          >
            <View
              style={[styles.checkbox, consentMic && styles.checkboxActive]}
            >
              {consentMic && (
                <Feather name="check" size={13} color="#FFFFFF" />
              )}
            </View>
            <Text style={styles.checkboxLabel}>
              Microphone access to record ambient audio only when SOS is triggered.
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.checkboxRow}
            activeOpacity={0.7}
            onPress={() => setConsentNotif(!consentNotif)}
          >
            <View
              style={[styles.checkbox, consentNotif && styles.checkboxActive]}
            >
              {consentNotif && (
                <Feather name="check" size={13} color="#FFFFFF" />
              )}
            </View>
            <Text style={styles.checkboxLabel}>
              Push notifications for guardian alerts, check-ins, and Guard Mode.
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.checkboxRow}
            activeOpacity={0.7}
            onPress={() => setConsentSms(!consentSms)}
          >
            <View
              style={[styles.checkbox, consentSms && styles.checkboxActive]}
            >
              {consentSms && (
                <Feather name="check" size={13} color="#FFFFFF" />
              )}
            </View>
            <Text style={styles.checkboxLabel}>
              Manual SMS composer handoff for emergency alerts when offline.
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.checkboxRow}
            activeOpacity={0.7}
            onPress={() => setTermsAccepted(!termsAccepted)}
          >
            <View
              style={[styles.checkbox, termsAccepted && styles.checkboxActive]}
            >
              {termsAccepted && (
                <Feather name="check" size={13} color="#FFFFFF" />
              )}
            </View>
            <Text style={styles.checkboxLabel}>
              I have read and agree to the Safety Terms &amp; Privacy Policy.
            </Text>
          </TouchableOpacity>
        </View>

        {errorMsg && (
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
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        )}

        {/* Submit Button (read-only notice for guest sessions) */}
        {isGuest ? (
          <View style={styles.card}>
            <Text style={[styles.bodyText, { textAlign: 'center' }]}>
              You are browsing in Guest Mode. Sign in with an account to record
              your 18+ confirmation and privacy consents.
            </Text>
          </View>
        ) : (
          <TouchableOpacity
            style={[
              styles.submitButton,
              isLoading && styles.submitButtonDisabled,
            ]}
            onPress={handleSubmit}
            disabled={isLoading}
            activeOpacity={0.8}
          >
            {isLoading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.submitButtonText}>Accept & Continue →</Text>
            )}
          </TouchableOpacity>
        )}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#070A11',
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 4,
  },
  backBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#1E293B',
  },
  backBtnText: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '600',
  },
  skipTopBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  skipTopBtnText: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '600',
  },
  firstTimeBadge: {
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    borderColor: '#38BDF8',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  firstTimeBadgeText: {
    color: '#BAE6FD',
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
  },
  header: {
    alignItems: 'center',
    marginBottom: 20,
    marginTop: 10,
  },
  shieldEmoji: {
    fontSize: 40,
    marginBottom: 10,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: '#F8FAFC',
    textAlign: 'center',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 13,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 18,
  },
  card: {
    backgroundColor: '#0D111D',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  sectionHeader: {
    fontSize: 15,
    fontWeight: '700',
    color: '#F8FAFC',
    marginBottom: 8,
  },
  bodyText: {
    fontSize: 12.5,
    color: '#CBD5E1',
    lineHeight: 18,
    marginBottom: 6,
  },
  bold: {
    fontWeight: '700',
    color: '#F8FAFC',
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: '#E2E8F0',
    marginBottom: 8,
    marginTop: 4,
  },
  input: {
    backgroundColor: '#131A2A',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#334155',
    color: '#F8FAFC',
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    marginBottom: 12,
  },
  under18Banner: {
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  under18Text: {
    color: '#FDE68A',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 10,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#475569',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    marginTop: 2,
  },
  checkboxActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  checkmark: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  checkboxLabel: {
    flex: 1,
    color: '#CBD5E1',
    fontSize: 12,
    lineHeight: 17,
  },
  errorBox: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderWidth: 1,
    borderColor: '#EF4444',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
    flex: 1,
  },
  submitButton: {
    backgroundColor: colors.accent,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  submitButtonDisabled: {
    opacity: 0.6,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
});
