import React, { useEffect, useRef, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Alert,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '../common/Icon';
import { useTheme } from '../../theme/ThemeContext';
import { useAuthStore } from '../../store/authStore';
import { apiClient } from '../../services/apiClient';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';

const CATEGORIES = [
  { id: 'bug', label: 'Bug' },
  { id: 'safety', label: 'Safety' },
  { id: 'map', label: 'Map' },
  { id: 'account', label: 'Account' },
  { id: 'suggestion', label: 'Idea' },
  { id: 'other', label: 'Other' },
] as const;

type SupportCategory = (typeof CATEGORIES)[number]['id'];

interface ReportProblemModalProps {
  visible: boolean;
  onClose: () => void;
}

export const ReportProblemModal: React.FC<ReportProblemModalProps> = ({
  visible,
  onClose,
}) => {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const isGuest = useAuthStore(s => s.isGuest);
  const keyboardHeight = useKeyboardHeight();
  const [category, setCategory] = useState<SupportCategory>('bug');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const reset = () => {
    setCategory('bug');
    setSubject('');
    setDescription('');
  };

  useEffect(() => {
    if (!visible) {
      reset();
    }
  }, [visible]);

  const handleClose = () => {
    if (submittingRef.current || submitting) return;
    reset();
    onClose();
  };

  const handleSubmit = async () => {
    if (submittingRef.current || submitting) return;
    if (isGuest) {
      Alert.alert(
        'Sign in required',
        'Please sign in with your Safora account to submit a problem report.',
      );
      return;
    }
    const cleanSubject = subject.trim();
    const cleanDesc = description.trim();
    if (cleanSubject.length < 3) {
      Alert.alert('Subject required', 'Please enter a short summary (3+ characters).');
      return;
    }
    if (cleanDesc.length < 10) {
      Alert.alert('Details required', 'Please describe the problem (10+ characters).');
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await apiClient.post('/support', {
        category,
        subject: cleanSubject,
        description: cleanDesc,
        deviceInfo: `${Platform.OS} ${String(Platform.Version)}`,
        appVersion: '2.0.0',
      });
      Alert.alert(
        'Report sent',
        'Thank you! Our team received your report and will review it soon.',
      );
      reset();
      onClose();
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'Please check your internet connection and try again.';
      Alert.alert('Could not send', msg);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const activeChipText = isDark ? '#A5B4FC' : colors.primary;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView
        style={[
          styles.backdrop,
          { paddingBottom: Platform.OS === 'android' ? keyboardHeight : 0 },
        ]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
              paddingBottom: Math.max(insets.bottom, 24),
            },
          ]}
        >
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.textPrimary }]}>
              Report a Problem
            </Text>
            <TouchableOpacity
              onPress={handleClose}
              disabled={submitting}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Feather
                name="x"
                size={20}
                color={submitting ? colors.border : colors.textMuted}
              />
            </TouchableOpacity>
          </View>

          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Text style={[styles.sub, { color: colors.textMuted }]}>
              For immediate emergencies, always call 112 first.
            </Text>

            {isGuest && (
              <View style={styles.guestBanner}>
                <Text style={styles.guestBannerText}>
                  Sign in to your Safora account to send problem reports to our team.
                </Text>
              </View>
            )}

            <Text style={[styles.label, { color: colors.textSecondary }]}>Category</Text>
            <View style={styles.chipRow}>
              {CATEGORIES.map(c => {
                const active = category === c.id;
                return (
                  <TouchableOpacity
                    key={c.id}
                    onPress={() => setCategory(c.id)}
                    disabled={submitting}
                    style={[
                      styles.chip,
                      {
                        borderColor: active ? activeChipText : colors.border,
                        backgroundColor: active
                          ? 'rgba(99, 102, 241, 0.18)'
                          : colors.backgroundInput,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        { color: active ? activeChipText : colors.textSecondary },
                      ]}
                    >
                      {c.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[styles.label, { color: colors.textSecondary }]}>Summary</Text>
            <TextInput
              style={[
                styles.input,
                {
                  color: colors.textPrimary,
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                },
              ]}
              placeholder="Short title (e.g. Map marker didn't load)"
              placeholderTextColor={colors.textMuted}
              value={subject}
              onChangeText={setSubject}
              editable={!submitting}
              maxLength={160}
            />

            <Text style={[styles.label, { color: colors.textSecondary }]}>Details</Text>
            <TextInput
              style={[
                styles.input,
                styles.textarea,
                {
                  color: colors.textPrimary,
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                },
              ]}
              placeholder="What happened? What were you trying to do?"
              placeholderTextColor={colors.textMuted}
              value={description}
              onChangeText={setDescription}
              editable={!submitting}
              multiline
              textAlignVertical="top"
              maxLength={4000}
            />

            <TouchableOpacity
              style={[
                styles.submitBtn,
                {
                  backgroundColor: colors.primary,
                  opacity: submitting || isGuest ? 0.55 : 1,
                },
              ]}
              onPress={handleSubmit}
              disabled={submitting || isGuest}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.submitText}>Submit Report</Text>
              )}
            </TouchableOpacity>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 18,
    maxHeight: '85%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
  },
  sub: {
    fontSize: 12,
    marginBottom: 14,
  },
  guestBanner: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.4)',
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
  },
  guestBannerText: {
    fontSize: 12,
    color: '#F59E0B',
    fontWeight: '600',
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
    marginTop: 8,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 6,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  textarea: {
    minHeight: 110,
  },
  submitBtn: {
    marginTop: 16,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  submitText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});

export default ReportProblemModal;
