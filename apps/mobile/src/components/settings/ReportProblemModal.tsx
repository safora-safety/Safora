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
import { useLanguage } from '../../i18n/LanguageContext';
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

interface SupportReportItem {
  id: number;
  category: string;
  subject: string;
  description: string;
  status: 'open' | 'in_progress' | 'resolved' | 'dismissed';
  adminNote?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
}

interface ReportProblemModalProps {
  visible: boolean;
  onClose: () => void;
  initialTab?: 'new' | 'mine';
}

const STATUS_META: Record<
  SupportReportItem['status'],
  { label: string; color: string; bg: string }
> = {
  open: {
    label: 'OPEN',
    color: '#F59E0B',
    bg: 'rgba(245, 158, 11, 0.16)',
  },
  in_progress: {
    label: 'IN PROGRESS',
    color: '#38BDF8',
    bg: 'rgba(56, 189, 248, 0.16)',
  },
  resolved: {
    label: 'RESOLVED',
    color: '#10B981',
    bg: 'rgba(16, 185, 129, 0.16)',
  },
  dismissed: {
    label: 'DISMISSED',
    color: '#94A3B8',
    bg: 'rgba(148, 163, 184, 0.16)',
  },
};

export const ReportProblemModal: React.FC<ReportProblemModalProps> = ({
  visible,
  onClose,
  initialTab = 'new',
}) => {
  const { colors, isDark } = useTheme();
  const { t } = useLanguage();
  const insets = useSafeAreaInsets();
  const isGuest = useAuthStore(s => s.isGuest);
  const keyboardHeight = useKeyboardHeight();
  const [activeTab, setActiveTab] = useState<'new' | 'mine'>(initialTab);
  const [category, setCategory] = useState<SupportCategory>('bug');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [myReports, setMyReports] = useState<SupportReportItem[]>([]);
  const [loadingMine, setLoadingMine] = useState(false);
  const [mineError, setMineError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const reset = () => {
    setCategory('bug');
    setSubject('');
    setDescription('');
  };

  const loadMyReports = async () => {
    if (isGuest) {
      setMyReports([]);
      setMineError(null);
      return;
    }
    setLoadingMine(true);
    setMineError(null);
    try {
      const res = await apiClient.get<{
        success: boolean;
        reports: SupportReportItem[];
      }>('/support/mine');
      setMyReports(Array.isArray(res.data?.reports) ? res.data.reports : []);
    } catch (err: any) {
      setMineError(
        err?.response?.data?.message ||
          'Could not load your reports. Check your connection and try again.',
      );
    } finally {
      setLoadingMine(false);
    }
  };

  useEffect(() => {
    if (!visible) {
      reset();
    } else {
      setActiveTab(initialTab || 'new');
      if (initialTab === 'mine' && !isGuest) {
        loadMyReports();
      }
    }
  }, [visible, initialTab]);

  useEffect(() => {
    if (visible && activeTab === 'mine' && !isGuest) {
      loadMyReports();
    }
  }, [activeTab]);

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
              {t('support_title')}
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

          <View style={styles.tabRow}>
            <TouchableOpacity
              style={[
                styles.tabBtn,
                {
                  backgroundColor:
                    activeTab === 'new' ? colors.primary : colors.backgroundInput,
                  borderColor: activeTab === 'new' ? colors.primary : colors.border,
                },
              ]}
              onPress={() => setActiveTab('new')}
            >
              <Text
                style={[
                  styles.tabText,
                  { color: activeTab === 'new' ? '#FFFFFF' : colors.textSecondary },
                ]}
              >
                {t('support_tab_new')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.tabBtn,
                {
                  backgroundColor:
                    activeTab === 'mine' ? colors.primary : colors.backgroundInput,
                  borderColor: activeTab === 'mine' ? colors.primary : colors.border,
                },
              ]}
              onPress={() => setActiveTab('mine')}
            >
              <Text
                style={[
                  styles.tabText,
                  { color: activeTab === 'mine' ? '#FFFFFF' : colors.textSecondary },
                ]}
              >
                {t('support_tab_mine')}
              </Text>
            </TouchableOpacity>
          </View>

          {activeTab === 'new' ? (
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Text style={[styles.sub, { color: colors.textMuted }]}>
              {t('support_emergency_hint')}
            </Text>

            {isGuest && (
              <View style={styles.guestBanner}>
                <Text style={styles.guestBannerText}>
                  {t('support_guest_new')}
                </Text>
              </View>
            )}

            <Text style={[styles.label, { color: colors.textSecondary }]}>
              {t('support_category')}
            </Text>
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
                      {t(`support_cat_${c.id}`)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[styles.label, { color: colors.textSecondary }]}>
              {t('support_summary')}
            </Text>
            <TextInput
              style={[
                styles.input,
                {
                  color: colors.textPrimary,
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                },
              ]}
              placeholder={t('support_summary_placeholder')}
              placeholderTextColor={colors.textMuted}
              value={subject}
              onChangeText={setSubject}
              editable={!submitting}
              maxLength={160}
            />

            <Text style={[styles.label, { color: colors.textSecondary }]}>
              {t('support_details')}
            </Text>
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
              placeholder={t('support_details_placeholder')}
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
                <Text style={styles.submitText}>{t('support_submit')}</Text>
              )}
            </TouchableOpacity>
          </ScrollView>
          ) : (
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingBottom: 10 }}>
            {isGuest ? (
              <View style={styles.guestBanner}>
                <Text style={styles.guestBannerText}>
                  {t('support_guest_mine')}
                </Text>
              </View>
            ) : loadingMine ? (
              <View style={{ paddingVertical: 32, alignItems: 'center' }}>
                <ActivityIndicator color={colors.primary} />
              </View>
            ) : mineError ? (
              <View style={{ paddingVertical: 20, alignItems: 'center', gap: 10 }}>
                <Text style={{ color: '#EF4444', fontSize: 12.5, textAlign: 'center' }}>
                  {mineError}
                </Text>
                <TouchableOpacity
                  onPress={loadMyReports}
                  style={[styles.chip, { borderColor: colors.primary }]}
                >
                  <Text style={[styles.chipText, { color: colors.primary }]}>
                    {t('common_retry')}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : myReports.length === 0 ? (
              <Text style={{ color: colors.textMuted, fontSize: 13, textAlign: 'center', paddingVertical: 28 }}>
                {t('support_empty_mine')}
              </Text>
            ) : (
              myReports.map(rep => {
                const meta = STATUS_META[rep.status] || STATUS_META.open;
                const dateStr = (() => {
                  const d = new Date(rep.createdAt);
                  return Number.isNaN(d.getTime())
                    ? ''
                    : d.toLocaleDateString([], {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      });
                })();
                return (
                  <View
                    key={String(rep.id)}
                    style={[
                      styles.reportCard,
                      {
                        backgroundColor: colors.backgroundInput,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <View
                        style={[
                          styles.statusBadge,
                          { backgroundColor: meta.bg, borderColor: meta.color },
                        ]}
                      >
                        <Text style={{ color: meta.color, fontSize: 10, fontWeight: '800' }}>
                          {meta.label}
                        </Text>
                      </View>
                      <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                        {dateStr}
                      </Text>
                    </View>
                    <Text style={{ color: colors.textPrimary, fontSize: 13.5, fontWeight: '700' }}>
                      {rep.subject}
                    </Text>
                    {rep.adminNote ? (
                      <View
                        style={[
                          styles.replyBox,
                          {
                            backgroundColor: isDark
                              ? 'rgba(16, 185, 129, 0.1)'
                              : '#ECFDF5',
                            borderColor: 'rgba(16, 185, 129, 0.35)',
                          },
                        ]}
                      >
                        <Text style={{ color: '#10B981', fontSize: 10.5, fontWeight: '800', marginBottom: 2 }}>
                          TEAM REPLY
                        </Text>
                        <Text style={{ color: colors.textPrimary, fontSize: 12.5, lineHeight: 17 }}>
                          {rep.adminNote}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                );
              })
            )}
          </ScrollView>
          )}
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
  tabRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    marginBottom: 12,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  tabText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  reportCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  statusBadge: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  replyBox: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 9,
    marginTop: 4,
  },
});

export default ReportProblemModal;
