import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  ScrollView,
  Platform,
  StatusBar,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AuthService } from '../services/authService';
import { useAuthStore } from '../store/authStore';
import { Feather } from '../components/common/Icon';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';

interface VerifyEmailScreenProps {
  navigation: any;
}

export const VerifyEmailScreen: React.FC<VerifyEmailScreenProps> = ({
  navigation,
}) => {
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? StatusBar.currentHeight || 28 : 0,
  );
  const { user, setUser } = useAuthStore();

  const [code, setCode] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(
    'Enter the 6-digit code from your email (valid for 10 minutes). If your signup code expired or you did not receive it, tap "Send / Resend verification code" below and check your spam folder.',
  );

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown(c => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const handleVerify = async () => {
    setError(null);
    const trimmed = code.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      setError('Please enter the 6-digit numeric code.');
      return;
    }

    setIsVerifying(true);
    try {
      const res = await AuthService.confirmVerifyEmail(trimmed);
      if (res.user) {
        await setUser(res.user);
      }
      Alert.alert(
        'Email Verified',
        'Your email address has been verified. You can now be added as a trusted guardian.',
        [{ text: 'OK', onPress: () => navigation.goBack() }],
      );
    } catch (err: any) {
      setError(err?.message || 'Invalid or expired verification code.');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || isSending) return;
    setError(null);
    setIsSending(true);
    try {
      const res = await AuthService.requestVerifyEmail();
      if (res.alreadyVerified) {
        Alert.alert('Already Verified', 'Your email is already verified.');
        navigation.goBack();
        return;
      }
      setCooldown(res.cooldownSeconds || 60);
      setInfo(
        res.message ||
          'A new 6-digit code was sent. Please check your inbox and spam folder.',
      );
    } catch (err: any) {
      setError(err?.message || 'Could not resend verification code.');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.container}
    >
      <StatusBar barStyle="light-content" />
      <ScrollView
        contentContainerStyle={[
          styles.inner,
          {
            paddingTop: topInset + 14,
            paddingBottom:
              Math.max(insets.bottom, 24) +
              (Platform.OS === 'android' ? keyboardHeight : 0),
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
        >
          <Feather name="arrow-left" size={18} color="#94A3B8" />
          <Text style={styles.backText}>Back</Text>
        </TouchableOpacity>

        <View style={styles.card}>
          <View style={styles.iconWrap}>
            <Feather name="mail" size={26} color="#818CF8" />
          </View>
          <Text style={styles.title}>Verify Your Email</Text>
          <Text style={styles.subtitle}>
            {user?.email || 'Your registered email address'}
          </Text>

          {info ? <Text style={styles.infoText}>{info}</Text> : null}

          {error ? (
            <View style={styles.errorBox}>
              <Feather name="alert-triangle" size={14} color="#EF4444" />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <TextInput
            style={styles.codeInput}
            placeholder="000000"
            placeholderTextColor="#475569"
            keyboardType="number-pad"
            maxLength={6}
            value={code}
            onChangeText={t => setCode(t.replace(/\D/g, '').slice(0, 6))}
            textAlign="center"
          />

          <TouchableOpacity
            style={[styles.primaryBtn, isVerifying && styles.btnDisabled]}
            onPress={handleVerify}
            disabled={isVerifying}
            activeOpacity={0.85}
          >
            {isVerifying ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.primaryBtnText}>Verify Email</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.resendBtn,
              (cooldown > 0 || isSending) && styles.btnDisabled,
            ]}
            onPress={handleResend}
            disabled={cooldown > 0 || isSending}
          >
            {isSending ? (
              <ActivityIndicator color="#818CF8" size="small" />
            ) : (
              <Text style={styles.resendText}>
                {cooldown > 0
                  ? `Resend code in ${cooldown}s`
                  : 'Resend verification code'}
              </Text>
            )}
          </TouchableOpacity>

          <Text style={styles.footerNote}>
            Codes expire after 10 minutes. Safora does not replace calling 112.
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#070A11' },
  inner: { flexGrow: 1, paddingHorizontal: 22 },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.06)',
    marginBottom: 24,
  },
  backText: { color: '#CBD5E1', fontSize: 13, fontWeight: '700' },
  card: {
    backgroundColor: '#0E1526',
    borderRadius: 20,
    padding: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
  },
  iconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(99,102,241,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: { fontSize: 22, fontWeight: '900', color: '#F8FAFC', marginBottom: 4 },
  subtitle: { fontSize: 13, color: '#818CF8', fontWeight: '600', marginBottom: 12 },
  infoText: {
    fontSize: 12,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 16,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.35)',
    borderRadius: 12,
    padding: 10,
    width: '100%',
    marginBottom: 14,
  },
  errorText: { color: '#FCA5A5', fontSize: 12, fontWeight: '600', flex: 1 },
  codeInput: {
    width: '100%',
    backgroundColor: '#070B14',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 14,
    paddingVertical: 14,
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: 10,
    marginBottom: 16,
  },
  primaryBtn: {
    width: '100%',
    backgroundColor: '#4F46E5',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  resendBtn: { marginTop: 14, paddingVertical: 8, paddingHorizontal: 12 },
  resendText: { color: '#818CF8', fontSize: 13, fontWeight: '700' },
  btnDisabled: { opacity: 0.55 },
  footerNote: {
    marginTop: 18,
    fontSize: 11,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 16,
  },
});
