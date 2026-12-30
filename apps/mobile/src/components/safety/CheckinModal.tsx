import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafetyCheckin, ScheduledWalk, TrustedContact } from '@safora/shared-types';
import { useTheme } from '../../theme/ThemeContext';
import { useLanguage } from '../../i18n/LanguageContext';
import { Feather } from '../common/Icon';
import { CheckinService } from '../../services/checkinService';
import { SosService } from '../../services/sosService';
import { triggerHapticPattern } from '../../utils/haptics';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';

interface CheckinModalProps {
  visible: boolean;
  onClose: () => void;
  initialTab?: 'timer' | 'scheduled';
}

const DURATION_PRESETS = [15, 30, 60, 120];
const DAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const TIME_24H_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export const CheckinModal: React.FC<CheckinModalProps> = ({
  visible,
  onClose,
  initialTab = 'timer',
}) => {
  const { colors } = useTheme();
  const { t } = useLanguage();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const [activeTab, setActiveTab] = useState<'timer' | 'scheduled'>(initialTab);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // TRK-5 Check-in Timer state
  const [checkins, setCheckins] = useState<SafetyCheckin[]>([]);
  const [reason, setReason] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [acceptedGuardians, setAcceptedGuardians] = useState<TrustedContact[]>([]);
  const [selectedContactIds, setSelectedContactIds] = useState<(string | number)[]>([]);

  // TRK-13 Scheduled Walks state
  const [scheduledWalks, setScheduledWalks] = useState<ScheduledWalk[]>([]);
  const [destLabel, setDestLabel] = useState('');
  const [timeOfDay, setTimeOfDay] = useState('21:00');
  const [scheduleTimeError, setScheduleTimeError] = useState<string | null>(null);
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [editingWalkId, setEditingWalkId] = useState<string | number | null>(null);

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [cList, sList, contactsList] = await Promise.all([
        CheckinService.listCheckins(),
        CheckinService.listScheduledWalks(),
        SosService.getContacts().catch(() => [] as TrustedContact[]),
      ]);
      setCheckins(cList);
      setScheduledWalks(sList);
      setAcceptedGuardians(
        (contactsList || []).filter(c => {
          const idStr = String(c.id);
          return (
            c.status === 'accepted' &&
            !idStr.startsWith('police-') &&
            !idStr.startsWith('ambulance-') &&
            Number.isFinite(Number(c.id)) &&
            Number(c.id) > 0
          );
        }),
      );
    } catch (err: any) {
      setLoadError(
        err?.response?.data?.message ||
          'Could not load check-ins. Check your connection and try again.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (visible) {
      setActiveTab(initialTab || 'timer');
      setScheduleTimeError(null);
      setEditingWalkId(null);
      setNowMs(Date.now());
      loadData();
    }
  }, [visible, initialTab]);

  useEffect(() => {
    if (!visible) return;
    const hasActive = checkins.some(c => c.status === 'active');
    if (!hasActive) return;
    const ticker = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(ticker);
  }, [visible, checkins]);

  const formatCountdown = (dueAt: string) => {
    const remainingSec = Math.floor((new Date(dueAt).getTime() - nowMs) / 1000);
    if (!Number.isFinite(remainingSec)) return '--:--';
    if (remainingSec <= 0) return 'DUE NOW';
    const hrs = Math.floor(remainingSec / 3600);
    const mins = Math.floor((remainingSec % 3600) / 60);
    const secs = remainingSec % 60;
    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const toggleContact = (id: string | number) => {
    setSelectedContactIds(prev =>
      prev.some(x => String(x) === String(id))
        ? prev.filter(x => String(x) !== String(id))
        : [...prev, id],
    );
  };

  const handleStartCheckin = async () => {
    setBusy(true);
    try {
      const created = await CheckinService.startCheckin({
        reason: reason.trim().slice(0, 30) || undefined,
        durationMinutes,
        ...(selectedContactIds.length > 0
          ? { contactIds: selectedContactIds }
          : {}),
      });
      setCheckins(prev => [created, ...prev]);
      setReason('');
      setSelectedContactIds([]);
      setNowMs(Date.now());
      triggerHapticPattern('checkin');
      Alert.alert(
        'Check-in Timer Started',
        `We'll remind you in ${durationMinutes} minutes to confirm you're OK.`,
      );
    } catch (err: any) {
      Alert.alert(
        'Could Not Start Timer',
        err?.response?.data?.message || 'Please check your connection and try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmOk = async (id: string | number) => {
    setBusy(true);
    try {
      const updated = await CheckinService.confirmOk(id);
      setCheckins(prev =>
        prev.map(c => (String(c.id) === String(id) ? updated : c)),
      );
      triggerHapticPattern('arrival');
    } catch (err: any) {
      Alert.alert(
        'Error',
        err?.response?.data?.message || 'Could not confirm check-in.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleExtend = async (id: string | number) => {
    setBusy(true);
    try {
      const updated = await CheckinService.extendCheckin(id);
      setCheckins(prev =>
        prev.map(c => (String(c.id) === String(id) ? updated : c)),
      );
      triggerHapticPattern('checkin');
    } catch (err: any) {
      Alert.alert(
        'Cannot Extend',
        err?.response?.data?.message || 'Could not extend this timer.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCancelCheckin = (id: string | number) => {
    Alert.alert('Cancel Timer?', 'Stop monitoring this safety check-in?', [
      { text: 'Keep Active', style: 'cancel' },
      {
        text: 'Cancel Timer',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await CheckinService.cancelCheckin(id);
            setCheckins(prev => prev.filter(c => String(c.id) !== String(id)));
          } catch (err: any) {
            Alert.alert(
              'Error',
              err?.response?.data?.message || 'Could not cancel timer.',
            );
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const toggleDay = (dayIdx: number) => {
    setDays(prev =>
      prev.includes(dayIdx)
        ? prev.length > 1
          ? prev.filter(d => d !== dayIdx)
          : prev
        : [...prev, dayIdx].sort(),
    );
  };

  const handleStartEditScheduled = (walk: ScheduledWalk) => {
    setEditingWalkId(walk.id);
    setDestLabel(walk.destinationLabel || '');
    setTimeOfDay(walk.timeOfDay || '21:00');
    setDays(
      Array.isArray(walk.dayOfWeek) && walk.dayOfWeek.length > 0
        ? [...walk.dayOfWeek].sort()
        : [1, 2, 3, 4, 5],
    );
    setScheduleTimeError(null);
  };

  const handleCancelEditScheduled = () => {
    setEditingWalkId(null);
    setDestLabel('');
    setTimeOfDay('21:00');
    setDays([1, 2, 3, 4, 5]);
    setScheduleTimeError(null);
  };

  const handleCreateScheduledWalk = async () => {
    const trimmedTime = timeOfDay.trim();
    if (!TIME_24H_REGEX.test(trimmedTime)) {
      const msg =
        'Enter a valid 24-hour IST time (00:00–23:59), e.g. 21:30.';
      setScheduleTimeError(msg);
      return;
    }
    setScheduleTimeError(null);
    setBusy(true);
    try {
      if (editingWalkId !== null) {
        const updated = await CheckinService.updateScheduledWalk(editingWalkId, {
          destinationLabel: destLabel.trim() || 'Evening Commute',
          dayOfWeek: days,
          timeOfDay: trimmedTime,
        });
        setScheduledWalks(prev =>
          prev.map(w => (String(w.id) === String(editingWalkId) ? updated : w)),
        );
        handleCancelEditScheduled();
      } else {
        const created = await CheckinService.createScheduledWalk({
          destinationLabel: destLabel.trim() || 'Evening Commute',
          dayOfWeek: days,
          timeOfDay: trimmedTime,
          active: true,
        });
        setScheduledWalks(prev => [created, ...prev]);
        setDestLabel('');
      }
    } catch (err: any) {
      Alert.alert(
        editingWalkId !== null ? 'Could Not Update Schedule' : 'Could Not Save Schedule',
        err?.response?.data?.message || 'Please check your connection and try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleToggleScheduled = async (walk: ScheduledWalk, next: boolean) => {
    setScheduledWalks(prev =>
      prev.map(w => (String(w.id) === String(walk.id) ? { ...w, active: next } : w)),
    );
    try {
      const updated = await CheckinService.updateScheduledWalk(walk.id, {
        active: next,
      });
      setScheduledWalks(prev =>
        prev.map(w => (String(w.id) === String(walk.id) ? updated : w)),
      );
    } catch {
      setScheduledWalks(prev =>
        prev.map(w =>
          String(w.id) === String(walk.id) ? { ...w, active: !next } : w,
        ),
      );
      Alert.alert('Update Failed', 'Could not update scheduled walk.');
    }
  };

  const handleDeleteScheduled = (id: string | number) => {
    Alert.alert('Delete Schedule?', 'Remove this recurring Safe Walk reminder?', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await CheckinService.deleteScheduledWalk(id);
            setScheduledWalks(prev =>
              prev.filter(w => String(w.id) !== String(id)),
            );
          } catch {
            Alert.alert('Error', 'Could not delete scheduled walk.');
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const activeCheckins = checkins.filter(c => c.status === 'active');

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (!busy) onClose();
      }}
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
              paddingBottom: keyboardHeight > 0 ? 12 : Math.max(insets.bottom, 16),
            },
          ]}
        >
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>
                {t('checkin_title')}
              </Text>
              <Text style={{ fontSize: 11, color: colors.textSecondary }}>
                {t('checkin_subtitle')}
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              disabled={busy}
              style={busy ? { opacity: 0.4 } : undefined}
              accessibilityLabel="Close check-in modal"
            >
              <Feather name="x" size={20} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          <View style={styles.tabRow}>
            <TouchableOpacity
              style={[
                styles.tabBtn,
                {
                  backgroundColor:
                    activeTab === 'timer' ? colors.primary : colors.backgroundInput,
                  borderColor: activeTab === 'timer' ? colors.primary : colors.border,
                },
              ]}
              onPress={() => setActiveTab('timer')}
            >
              <Text
                style={[
                  styles.tabText,
                  { color: activeTab === 'timer' ? '#FFFFFF' : colors.textSecondary },
                ]}
              >
                {t('checkin_tab_timer')} ({activeCheckins.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.tabBtn,
                {
                  backgroundColor:
                    activeTab === 'scheduled'
                      ? colors.primary
                      : colors.backgroundInput,
                  borderColor:
                    activeTab === 'scheduled' ? colors.primary : colors.border,
                },
              ]}
              onPress={() => setActiveTab('scheduled')}
            >
              <Text
                style={[
                  styles.tabText,
                  {
                    color:
                      activeTab === 'scheduled' ? '#FFFFFF' : colors.textSecondary,
                  },
                ]}
              >
                {t('checkin_tab_scheduled')} ({scheduledWalks.length})
              </Text>
            </TouchableOpacity>
          </View>

          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : loadError ? (
            <View style={[styles.center, { gap: 12, paddingHorizontal: 16 }]}>
              <Feather name="alert-circle" size={26} color="#EF4444" />
              <Text
                style={{
                  color: colors.textSecondary,
                  fontSize: 13,
                  textAlign: 'center',
                }}
              >
                {loadError}
              </Text>
              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: colors.primary, paddingHorizontal: 18 }]}
                onPress={loadData}
              >
                <Feather name="refresh-cw" size={14} color="#FFFFFF" />
                <Text style={styles.primaryBtnText}>{t('common_retry')}</Text>
              </TouchableOpacity>
            </View>
          ) : activeTab === 'timer' ? (
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, paddingBottom: 12 }}>
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: colors.backgroundInput,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text style={[styles.sectionLabel, { color: colors.textPrimary }]}>
                  {t('checkin_start_new')}
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.backgroundCard,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                    },
                  ]}
                  value={reason}
                  onChangeText={setReason}
                  placeholder={t('checkin_note_placeholder')}
                  placeholderTextColor={colors.textMuted}
                  maxLength={30}
                />
                <View style={styles.presetRow}>
                  {DURATION_PRESETS.map(mins => {
                    const selected = durationMinutes === mins;
                    return (
                      <TouchableOpacity
                        key={mins}
                        style={[
                          styles.presetChip,
                          {
                            backgroundColor: selected
                              ? 'rgba(99, 102, 241, 0.2)'
                              : colors.backgroundCard,
                            borderColor: selected ? colors.primary : colors.border,
                          },
                        ]}
                        onPress={() => setDurationMinutes(mins)}
                      >
                        <Text
                          style={{
                            color: selected ? colors.primary : colors.textSecondary,
                            fontSize: 12,
                            fontWeight: '700',
                          }}
                        >
                          {mins >= 60 ? `${mins / 60}h` : `${mins}m`}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                {acceptedGuardians.length > 0 && (
                  <View style={{ gap: 6 }}>
                    <Text style={{ color: colors.textSecondary, fontSize: 11.5, fontWeight: '700' }}>
                      {t('checkin_guardians_label')}
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {acceptedGuardians.map(g => {
                        const selected = selectedContactIds.some(
                          id => String(id) === String(g.id),
                        );
                        return (
                          <TouchableOpacity
                            key={String(g.id)}
                            onPress={() => toggleContact(g.id)}
                            style={[
                              styles.presetChip,
                              {
                                flex: 0,
                                paddingHorizontal: 10,
                                paddingVertical: 6,
                                backgroundColor: selected
                                  ? 'rgba(16, 185, 129, 0.18)'
                                  : colors.backgroundCard,
                                borderColor: selected ? '#10B981' : colors.border,
                              },
                            ]}
                          >
                            <Text
                              style={{
                                color: selected ? '#10B981' : colors.textSecondary,
                                fontSize: 11.5,
                                fontWeight: '700',
                              }}
                            >
                              {selected ? '✓ ' : ''}
                              {(g.name || 'Guardian').split(' ')[0]}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                )}
                <TouchableOpacity
                  style={[
                    styles.primaryBtn,
                    { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 },
                  ]}
                  disabled={busy}
                  onPress={handleStartCheckin}
                >
                  <Feather name="clock" size={14} color="#FFFFFF" />
                  <Text style={styles.primaryBtnText}>
                    Start {durationMinutes}m Check-in
                  </Text>
                </TouchableOpacity>
              </View>

              {activeCheckins.length === 0 ? (
                <Text style={{ color: colors.textMuted, fontSize: 12.5, textAlign: 'center', marginTop: 8 }}>
                  {t('checkin_none_active')}
                </Text>
              ) : (
                activeCheckins.map(item => {
                  const dueTime = new Date(item.dueAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  return (
                    <View
                      key={String(item.id)}
                      style={[
                        styles.card,
                        {
                          backgroundColor: colors.backgroundInput,
                          borderColor: '#10B981',
                        },
                      ]}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 14 }}>
                          {item.reason || 'Safety Check-in'}
                        </Text>
                        <Text
                          style={{
                            color:
                              new Date(item.dueAt).getTime() <= nowMs
                                ? '#EF4444'
                                : '#10B981',
                            fontWeight: '800',
                            fontSize: 11.5,
                            fontVariant: ['tabular-nums'],
                          }}
                        >
                          {formatCountdown(item.dueAt)} · {dueTime}
                        </Text>
                      </View>
                      <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                        Extensions used: {item.extensions || 0}
                      </Text>
                      <View style={styles.actionRow}>
                        <TouchableOpacity
                          style={[styles.smallBtn, { backgroundColor: '#10B981', flex: 1.2 }]}
                          disabled={busy}
                          onPress={() => handleConfirmOk(item.id)}
                        >
                          <Text style={styles.smallBtnTextWhite}>{t('checkin_im_ok')}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            styles.smallBtn,
                            {
                              backgroundColor: colors.backgroundCard,
                              borderColor: colors.border,
                              borderWidth: 1,
                              flex: 1,
                            },
                          ]}
                          disabled={busy}
                          onPress={() => handleExtend(item.id)}
                        >
                          <Text style={{ color: colors.textPrimary, fontSize: 12, fontWeight: '700' }}>
                            {t('checkin_extend')}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            styles.smallBtn,
                            {
                              backgroundColor: 'rgba(239, 68, 68, 0.14)',
                              borderColor: 'rgba(239, 68, 68, 0.35)',
                              borderWidth: 1,
                            },
                          ]}
                          disabled={busy}
                          onPress={() => handleCancelCheckin(item.id)}
                        >
                          <Feather name="trash-2" size={13} color="#EF4444" />
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </ScrollView>
          ) : (
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, paddingBottom: 12 }}>
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: colors.backgroundInput,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[styles.sectionLabel, { color: colors.textPrimary }]}>
                    {editingWalkId !== null
                      ? 'Edit Recurring Walk Reminder'
                      : 'Add Recurring Walk Reminder'}
                  </Text>
                  {editingWalkId !== null && (
                    <TouchableOpacity onPress={handleCancelEditScheduled}>
                      <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: '700' }}>
                        Cancel Edit
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    gap: 8,
                    backgroundColor: 'rgba(56, 189, 248, 0.1)',
                    borderColor: 'rgba(56, 189, 248, 0.28)',
                    borderWidth: 1,
                    borderRadius: 10,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                  }}
                >
                  <Feather
                    name="bell"
                    size={13}
                    color="#38BDF8"
                    style={{ marginTop: 1 }}
                  />
                  <Text
                    style={{
                      flex: 1,
                      color: colors.textSecondary,
                      fontSize: 11.5,
                      lineHeight: 16,
                    }}
                  >
                    Sends a reminder notification at your chosen IST time &amp;
                    days. Never auto-starts tracking.
                  </Text>
                </View>
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.backgroundCard,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                    },
                  ]}
                  value={destLabel}
                  onChangeText={setDestLabel}
                  placeholder="Destination label (e.g. Library to Hostel)"
                  placeholderTextColor={colors.textMuted}
                  maxLength={120}
                />
                <View style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '700' }}>
                      Time (IST, 24h):
                    </Text>
                    <TextInput
                      style={[
                        styles.input,
                        {
                          flex: 1,
                          backgroundColor: colors.backgroundCard,
                          borderColor: scheduleTimeError ? '#EF4444' : colors.border,
                          color: colors.textPrimary,
                        },
                      ]}
                      value={timeOfDay}
                      onChangeText={val => {
                        setTimeOfDay(val);
                        if (scheduleTimeError) setScheduleTimeError(null);
                      }}
                      placeholder="21:00"
                      placeholderTextColor={colors.textMuted}
                      keyboardType="numbers-and-punctuation"
                      autoCapitalize="none"
                      autoCorrect={false}
                      maxLength={5}
                    />
                  </View>
                  {scheduleTimeError ? (
                    <Text style={{ color: '#EF4444', fontSize: 11.5, fontWeight: '600' }}>
                      {scheduleTimeError}
                    </Text>
                  ) : null}
                </View>
                <View style={styles.daysRow}>
                  {DAY_LABELS.map((label, idx) => {
                    const active = days.includes(idx);
                    return (
                      <TouchableOpacity
                        key={`${label}-${idx}`}
                        style={[
                          styles.dayCircle,
                          {
                            backgroundColor: active
                              ? colors.primary
                              : colors.backgroundCard,
                            borderColor: active ? colors.primary : colors.border,
                          },
                        ]}
                        onPress={() => toggleDay(idx)}
                      >
                        <Text
                          style={{
                            color: active ? '#FFFFFF' : colors.textSecondary,
                            fontSize: 11,
                            fontWeight: '800',
                          }}
                        >
                          {label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <TouchableOpacity
                  style={[
                    styles.primaryBtn,
                    { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 },
                  ]}
                  disabled={busy}
                  onPress={handleCreateScheduledWalk}
                >
                  <Feather name="calendar" size={14} color="#FFFFFF" />
                  <Text style={styles.primaryBtnText}>
                    {editingWalkId !== null ? 'Update Schedule' : 'Save Schedule'}
                  </Text>
                </TouchableOpacity>
              </View>

              {scheduledWalks.length === 0 ? (
                <Text style={{ color: colors.textMuted, fontSize: 12.5, textAlign: 'center', marginTop: 8 }}>
                  No scheduled walks yet.
                </Text>
              ) : (
                scheduledWalks.map(walk => (
                  <View
                    key={String(walk.id)}
                    style={[
                      styles.card,
                      {
                        backgroundColor: colors.backgroundInput,
                        borderColor: colors.border,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 10,
                      },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 13.5 }}>
                        {walk.destinationLabel || 'Scheduled Safe Walk'}
                      </Text>
                      <Text style={{ color: colors.textSecondary, fontSize: 11.5, marginTop: 2 }}>
                        {walk.timeOfDay} ·{' '}
                        {(walk.dayOfWeek || [])
                          .map(d => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d] || d)
                          .join(', ')}
                      </Text>
                    </View>
                    <Switch
                      value={Boolean(walk.active)}
                      onValueChange={val => handleToggleScheduled(walk, val)}
                      trackColor={{ false: '#334155', true: colors.primary }}
                      thumbColor="#FFFFFF"
                    />
                    <TouchableOpacity
                      onPress={() => handleStartEditScheduled(walk)}
                      style={{ padding: 6 }}
                      accessibilityLabel="Edit scheduled walk"
                    >
                      <Feather name="edit-2" size={15} color={colors.primary} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleDeleteScheduled(walk.id)}
                      style={{ padding: 6 }}
                      accessibilityLabel="Delete scheduled walk"
                    >
                      <Feather name="trash-2" size={15} color="#EF4444" />
                    </TouchableOpacity>
                  </View>
                ))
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
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    padding: 18,
    maxHeight: '85%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  title: { fontSize: 17, fontWeight: '800' },
  tabRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
  },
  tabText: { fontSize: 12.5, fontWeight: '800' },
  center: { paddingVertical: 40, alignItems: 'center' },
  card: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  sectionLabel: { fontSize: 13, fontWeight: '800' },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
  },
  presetRow: { flexDirection: 'row', gap: 8 },
  presetChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: 'center',
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  smallBtn: {
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallBtnTextWhite: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  daysRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  dayCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default CheckinModal;
