import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  FlatList,
  RefreshControl,
  StatusBar,
  Linking,
  ActivityIndicator,
  Animated,
  Platform,
  Alert,
  BackHandler,
  Vibration,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../theme/ThemeContext';
import { useLanguage } from '../i18n/LanguageContext';
import { SosService } from '../services/sosService';
import { MedicalCardService } from '../services/medicalCardService';
import { ChatThreadModal } from '../components/chat/ChatThreadModal';
import { SosNotification } from '@safora/shared-types';
import {
  getNotificationActionLabel,
  resolveNotificationDestination,
  routeToNotificationDestination,
} from '../utils/notificationRouter';
import { Sound } from 'react-native-nitro-sound';
import {
  onSosAlert,
  onSosAudio,
  onSosAcked,
  onSosStatus,
} from '../services/socketService';
import { guardianSosService } from '../services/guardianSosService';
import { Feather, FontAwesome5 } from '../components/common/Icon';

export const NotificationScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { colors, isDark } = useTheme();
  const { t } = useLanguage();
  const insets = useSafeAreaInsets();
  const statusBarHeight =
    Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 0;
  const headerTopPadding = Math.max(insets.top, statusBarHeight) + 12;

  const [notifications, setNotifications] = useState<SosNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Audio playback state
  const [playingId, setPlayingId] = useState<string | number | null>(null);
  const [playbackSeconds, setPlaybackSeconds] = useState<number>(0);
  const [playbackDurationSec, setPlaybackDurationSec] = useState<number>(0);
  const [ackingAlertId, setAckingAlertId] = useState<string | null>(null);
  const [ackedAlertIds, setAckedAlertIds] = useState<
    Record<string, 'self' | 'other'>
  >({});
  const [chatTarget, setChatTarget] = useState<{
    sosId: number;
    title: string;
  } | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);
  const isSelectionMode = selectedIds.length > 0;
  const selectedSet = new Set(selectedIds);
  const playbackTimerRef = useRef<any>(null);
  const playSeqRef = useRef<number>(0);
  const notifSeqRef = useRef<number>(0);
  const waveAnim = useRef(new Animated.Value(0.4)).current;

  useEffect(() => {
    loadNotifications();
    const unsubAlert = onSosAlert(() => {
      loadNotifications();
    });
    const unsubAudio = onSosAudio(() => {
      loadNotifications();
    });
    const unsubAcked = onSosAcked((payload?: { alertId?: string | number }) => {
      if (payload?.alertId != null) {
        const key = String(payload.alertId);
        setAckedAlertIds(prev => (prev[key] ? prev : { ...prev, [key]: 'other' }));
      }
      loadNotifications();
    });
    const unsubStatus = onSosStatus(() => {
      loadNotifications();
    });
    return () => {
      unsubAlert();
      unsubAudio();
      unsubAcked();
      unsubStatus();
    };
  }, []);

  // Animate audio waveform bars when playing
  useEffect(() => {
    let loop: Animated.CompositeAnimation | null = null;
    if (playingId !== null) {
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(waveAnim, {
            toValue: 1,
            duration: 350,
            useNativeDriver: true,
          }),
          Animated.timing(waveAnim, {
            toValue: 0.3,
            duration: 350,
            useNativeDriver: true,
          }),
        ]),
      );
      loop.start();
    } else {
      waveAnim.setValue(0.4);
    }
    return () => {
      loop?.stop();
    };
  }, [playingId, waveAnim]);

  const loadNotifications = async () => {
    const seq = ++notifSeqRef.current;
    try {
      const data = await SosService.getNotifications();
      if (seq === notifSeqRef.current) {
        setNotifications(data);
        setAckedAlertIds(prev => {
          const next = { ...prev };
          for (const n of data) {
            if (n.ackedByMe && n.sosAlertId != null) {
              const k = String(n.sosAlertId);
              if (!next[k]) next[k] = 'self';
            }
          }
          return next;
        });
        setLoadError(null);
      }
    } catch (err: any) {
      if (seq === notifSeqRef.current) {
        setLoadError(
          err?.response?.data?.message ||
            'Could not load safety alerts. Check your connection and try again.',
        );
      }
    } finally {
      if (seq === notifSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  };

  const handleRefresh = () => {
    setRefreshing(true);
    loadNotifications();
  };

  const handleMarkAsRead = async (id: string | number) => {
    await SosService.markNotificationRead(id);
    setNotifications(prev =>
      prev.map(n => (n.id === id ? { ...n, isRead: true } : n)),
    );
  };

  // Android hardware back exits multi-select mode before navigating away
  useEffect(() => {
    if (!isSelectionMode) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setSelectedIds([]);
      return true;
    });
    return () => sub.remove();
  }, [isSelectionMode]);

  const handleMarkAllRead = async () => {
    await SosService.markAllNotificationsRead();
    setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
  };

  const enterSelectionMode = (id: string | number) => {
    try {
      Vibration.vibrate(25);
    } catch {}
    const key = String(id);
    setSelectedIds(prev => (prev.includes(key) ? prev : [...prev, key]));
  };

  const toggleSelect = (id: string | number) => {
    const key = String(id);
    setSelectedIds(prev =>
      prev.includes(key) ? prev.filter(item => item !== key) : [...prev, key],
    );
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === notifications.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(notifications.map(n => String(n.id)));
    }
  };

  const stopDeletedPlayback = async () => {
    playSeqRef.current++;
    if (playbackTimerRef.current) {
      clearInterval(playbackTimerRef.current);
      playbackTimerRef.current = null;
    }
    try {
      Sound.removePlayBackListener();
      Sound.removePlaybackEndListener();
    } catch {}
    if (!guardianSosService.getState().isMasterPlaying) {
      try {
        await Sound.stopPlayer();
      } catch {}
    }
    setPlayingId(null);
    setPlaybackSeconds(0);
    setPlaybackDurationSec(0);
  };

  const handleDeleteSelected = () => {
    if (selectedIds.length === 0 || isDeleting) return;
    const count = selectedIds.length;
    Alert.alert(
      `Delete ${count} Alert${count === 1 ? '' : 's'}?`,
      `Are you sure you want to permanently remove ${
        count === 1 ? 'this notification' : `these ${count} notifications`
      }?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setIsDeleting(true);
            try {
              const idsToDelete = [...selectedIds];
              await SosService.deleteNotificationsBatch(idsToDelete);
              const deleteSet = new Set(idsToDelete);
              if (playingId != null && deleteSet.has(String(playingId))) {
                await stopDeletedPlayback();
              }
              setNotifications(prev =>
                prev.filter(n => !deleteSet.has(String(n.id))),
              );
              setSelectedIds([]);
            } catch (err: any) {
              Alert.alert(
                'Delete Failed',
                err?.response?.data?.message ||
                  'Could not delete selected alerts. Please try again.',
              );
            } finally {
              setIsDeleting(false);
            }
          },
        },
      ],
    );
  };

  const handleClearAll = () => {
    if (notifications.length === 0 || isDeleting) return;
    Alert.alert(
      'Clear All Alerts?',
      'This will permanently remove all notifications from your Alert Center.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: async () => {
            setIsDeleting(true);
            try {
              await SosService.clearAllNotifications();
              if (playingId != null) {
                await stopDeletedPlayback();
              }
              setNotifications([]);
              setSelectedIds([]);
            } catch (err: any) {
              Alert.alert(
                'Clear Failed',
                err?.response?.data?.message ||
                  'Could not clear alerts. Please try again.',
              );
            } finally {
              setIsDeleting(false);
            }
          },
        },
      ],
    );
  };

  const handleViewMedicalCard = async (sosAlertId: string | number) => {
    try {
      const { card, subjectName } =
        await MedicalCardService.getSosMedicalCard(sosAlertId);
      if (!card) {
        Alert.alert(
          `${subjectName} — Medical Card`,
          'No medical card has been added by this user.',
        );
        return;
      }
      const lines = [
        card.bloodGroup ? `Blood Group: ${card.bloodGroup}` : null,
        card.allergies ? `Allergies: ${card.allergies}` : null,
        card.conditions ? `Conditions: ${card.conditions}` : null,
        card.medications ? `Medications: ${card.medications}` : null,
        card.notes ? `Notes: ${card.notes}` : null,
      ].filter(Boolean);
      Alert.alert(
        `${subjectName} — Medical Card`,
        lines.join('\n\n') || 'Medical card is empty.',
      );
    } catch (err: any) {
      const status = err?.response?.status;
      const msg =
        status === 403
          ? err?.response?.data?.message ||
            'Medical cards are only accessible to participating guardians during an active real SOS.'
          : status === 404
            ? 'This SOS alert is no longer available.'
            : 'Unable to load the medical card right now. Please check your internet connection.';
      Alert.alert('Medical Card Unavailable', msg);
    }
  };

  const handleAcknowledgeAlert = async (sosAlertId: string | number) => {
    const key = String(sosAlertId);
    if (ackingAlertId === key || ackedAlertIds[key]) return;
    setAckingAlertId(key);
    try {
      const res = await SosService.acknowledgeAlert(sosAlertId);
      if (res.success || res.acked) {
        setAckedAlertIds(prev => ({
          ...prev,
          [key]: res.alreadyAcked ? 'other' : 'self',
        }));
        if (res.alreadyAcked) {
          Alert.alert(
            'Already Acknowledged',
            'Another guardian or staff member has already acknowledged this alert.',
          );
        }
      }
    } catch (err: any) {
      Alert.alert(
        'Could Not Acknowledge',
        err?.response?.data?.message ||
          'Please check your internet connection and try again.',
      );
    } finally {
      setAckingAlertId(null);
    }
  };

  const cleanupSoundListeners = () => {
    try {
      Sound.removePlayBackListener();
      Sound.removePlaybackEndListener();
    } catch {}
  };

  // Toggle audio evidence playback using real stream duration
  const togglePlayAudio = async (id: string | number, audioUrl?: string) => {
    const mySeq = ++playSeqRef.current;
    const stopPlayerIfNotMaster = async () => {
      cleanupSoundListeners();
      if (!guardianSosService.getState().isMasterPlaying) {
        try {
          await Sound.stopPlayer();
        } catch {}
      }
    };
    if (playingId === id) {
      if (playbackTimerRef.current) {
        clearInterval(playbackTimerRef.current);
        playbackTimerRef.current = null;
      }
      await stopPlayerIfNotMaster();
      if (mySeq === playSeqRef.current) {
        setPlayingId(null);
        setPlaybackSeconds(0);
        setPlaybackDurationSec(0);
      }
      return;
    }

    if (playbackTimerRef.current) {
      clearInterval(playbackTimerRef.current);
      playbackTimerRef.current = null;
    }
    await stopPlayerIfNotMaster();
    if (mySeq !== playSeqRef.current) return;

    setPlayingId(id);
    setPlaybackSeconds(0);
    setPlaybackDurationSec(0);

    let startedInApp = false;
    if (audioUrl) {
      try {
        Sound.addPlayBackListener(meta => {
          if (mySeq !== playSeqRef.current) return;
          const posSec = Math.max(
            0,
            Math.floor((meta?.currentPosition || 0) / 1000),
          );
          const durSec =
            meta && meta.duration > 0
              ? Math.max(1, Math.round(meta.duration / 1000))
              : 0;
          setPlaybackSeconds(posSec);
          if (durSec > 0) setPlaybackDurationSec(durSec);
          if (
            meta &&
            meta.duration > 0 &&
            meta.currentPosition >= meta.duration
          ) {
            cleanupSoundListeners();
            if (!guardianSosService.getState().isMasterPlaying) {
              Sound.stopPlayer().catch(() => {});
            }
            if (mySeq === playSeqRef.current) {
              setPlayingId(null);
              setPlaybackSeconds(0);
            }
          }
        });
        Sound.addPlaybackEndListener(() => {
          if (mySeq !== playSeqRef.current) return;
          cleanupSoundListeners();
          setPlayingId(null);
          setPlaybackSeconds(0);
        });
        await Sound.startPlayer(audioUrl);
        if (mySeq !== playSeqRef.current) {
          cleanupSoundListeners();
          if (!guardianSosService.getState().isMasterPlaying) {
            Sound.stopPlayer().catch(() => {});
          }
          return;
        }
        startedInApp = true;
      } catch (err) {
        cleanupSoundListeners();
        if (mySeq !== playSeqRef.current) return;
        console.warn(
          '[NotificationScreen] Native player failed, opening URL:',
          err,
        );
        Linking.openURL(audioUrl).catch(() => {});
      }
    }

    if (mySeq !== playSeqRef.current) return;

    if (!startedInApp) {
      setPlayingId(null);
      setPlaybackDurationSec(0);
    }
  };

  useEffect(() => {
    return () => {
      playSeqRef.current++;
      if (playbackTimerRef.current) clearInterval(playbackTimerRef.current);
      cleanupSoundListeners();
      if (!guardianSosService.getState().isMasterPlaying) {
        Sound.stopPlayer().catch(() => {});
      }
    };
  }, []);

  const openInMap = (lat: number, lng: number) => {
    const url = `https://maps.google.com/?q=${lat},${lng}`;
    Linking.openURL(url).catch(() => {});
  };

  const callSender = (phone?: string) => {
    if (phone) {
      Linking.openURL(`tel:${phone.replace(/\s+/g, '')}`).catch(() => {});
    }
  };

  const formatTime = (isoString?: string) => {
    if (!isoString) return 'Recent';
    try {
      const d = new Date(isoString);
      if (Number.isNaN(d.getTime())) return 'Recent';
      const now = new Date();
      const sameDay =
        d.getFullYear() === now.getFullYear() &&
        d.getMonth() === now.getMonth() &&
        d.getDate() === now.getDate();
      const timeStr = d.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      if (sameDay) return `Today, ${timeStr}`;
      const dateStr = d.toLocaleDateString([], {
        day: 'numeric',
        month: 'short',
      });
      return `${dateStr}, ${timeStr}`;
    } catch {
      return 'Recent';
    }
  };

  const unreadCount = notifications.filter(n => !n.isRead).length;

  const renderNotificationCard = ({ item }: { item: SosNotification }) => {
    const isPlaying = playingId === item.id;
    const nType = String(item.type || '').toLowerCase();
    const isEmergency =
      (nType === 'sos_alert' && !item.isTest) ||
      nType === 'checkin_missed' ||
      nType === 'safe_walk_deviation' ||
      nType === 'overdue_warning' ||
      nType === 'guardian_declined' ||
      nType === 'advisory_alert';
    const isGuardianRequest = nType === 'guardian_request';
    const isAllClear =
      nType === 'sos_all_clear' ||
      nType === 'sos_acked' ||
      nType === 'checkin_ok' ||
      nType === 'guardian_accepted' ||
      nType === 'safe_walk_started' ||
      nType === 'safe_walk_arrived';
    const isIndigoNotice =
      nType === 'chat_message' ||
      nType === 'chat' ||
      nType === 'support_update';
    const isWarningNotice =
      nType === 'low_battery' ||
      nType === 'walk_soft_notice' ||
      nType === 'walk_warning' ||
      nType === 'checkin_reminder' ||
      nType === 'checkin_due' ||
      nType === 'scheduled_walk_reminder' ||
      nType === 'guardian_left' ||
      nType === 'guardian_removed' ||
      nType === 'lost_contact_warning' ||
      nType === 'safe_walk_cancelled' ||
      nType === 'hazard_alert' ||
      nType === 'hazard_update' ||
      nType === 'hazard';
    const canAck =
      Boolean(item.sosAlertId) &&
      item.sosStatus !== 'resolved' &&
      (nType === 'sos_alert' || (nType === 'test_drill' && item.isTest));
    const canViewMedical =
      nType === 'sos_alert' &&
      !item.isTest &&
      item.sosAlertId != null &&
      item.sosStatus !== 'resolved';
    const canOpenChat =
      item.sosAlertId != null &&
      (nType === 'sos_alert' || (nType === 'test_drill' && item.isTest));
    const ackKey = item.sosAlertId != null ? String(item.sosAlertId) : '';
    const ackState = ackKey ? ackedAlertIds[ackKey] : undefined;
    const isAcked = Boolean(ackState);
    const isAcking = Boolean(ackKey && ackingAlertId === ackKey);

    const badgeColor = isEmergency
      ? '#EF4444'
      : isIndigoNotice
        ? '#818CF8'
        : isAllClear || isGuardianRequest
          ? '#10B981'
          : isWarningNotice
            ? '#F59E0B'
            : '#38BDF8';
    const badgeBg = isEmergency
      ? 'rgba(239, 68, 68, 0.15)'
      : isIndigoNotice
        ? 'rgba(99, 102, 241, 0.15)'
        : isAllClear || isGuardianRequest
          ? 'rgba(16, 185, 129, 0.15)'
          : isWarningNotice
            ? 'rgba(245, 158, 11, 0.15)'
            : 'rgba(56, 189, 248, 0.15)';
    const badgeLabel =
      nType === 'checkin_missed'
        ? 'CHECK-IN MISSED'
        : nType === 'checkin_due'
          ? 'CHECK-IN DUE'
          : nType === 'checkin_ok'
            ? 'CHECK-IN SAFE'
            : nType === 'checkin_reminder'
              ? 'CHECK-IN'
              : nType === 'guardian_left' || nType === 'guardian_removed'
                ? 'GUARDIAN ENDED'
                : nType === 'guardian_accepted'
                  ? 'GUARDIAN ACCEPTED'
                  : nType === 'guardian_declined'
                    ? 'GUARDIAN DECLINED'
                    : nType === 'lost_contact_warning'
                      ? 'LOST CONTACT'
                      : nType === 'overdue_warning'
                        ? 'OVERDUE WALK'
                        : nType === 'safe_walk_started'
                          ? 'SAFE WALK STARTED'
                          : nType === 'safe_walk_deviation'
                            ? 'ROUTE DEVIATION'
                            : nType === 'safe_walk_arrived'
                              ? 'SAFE ARRIVAL'
                              : nType === 'safe_walk_cancelled'
                                ? 'WALK CANCELLED'
                                : nType === 'hazard_alert' || nType === 'hazard'
                                  ? 'HAZARD ALERT'
                                  : nType === 'hazard_update'
                                    ? 'HAZARD UPDATE'
                                    : nType === 'advisory_alert'
                                    ? 'ADVISORY'
                                    : nType === 'chat_message' || nType === 'chat'
                                      ? 'MESSAGE'
                                      : nType === 'support_update'
                                        ? 'SUPPORT UPDATE'
                                        : isEmergency
                                          ? 'EMERGENCY SOS'
                                          : nType === 'sos_all_clear'
                                            ? 'ALL CLEAR'
                                            : nType === 'sos_acked'
                                              ? 'ACKNOWLEDGED'
                                              : nType === 'low_battery'
                                                ? 'LOW BATTERY'
                                                : nType === 'walk_soft_notice'
                                                  ? 'SOFT NOTICE'
                                                  : nType === 'walk_warning'
                                                    ? 'SAFE WALK'
                                                    : nType === 'scheduled_walk_reminder'
                                                      ? 'SCHEDULED WALK'
                                                      : isGuardianRequest
                                                        ? 'GUARDIAN REQUEST'
                                                        : nType === 'test_drill'
                                                          ? 'TEST DRILL'
                                                          : 'SAFETY ALERT';

    const destHint = resolveNotificationDestination({
      type: item.type,
      journeyId: (item as any).journeyId,
      walkerName: item.senderName,
      source: 'alert_center',
    });
    const canRedirectCard = destHint.screen !== 'Notifications';
    const cardActionLabel = getNotificationActionLabel({
      type: item.type,
      journeyId: (item as any).journeyId,
      walkerName: item.senderName,
      source: 'alert_center',
    });

    const isSelected = selectedSet.has(String(item.id));

    return (
      <TouchableOpacity
        style={[
          styles.card,
          {
            backgroundColor: isSelected
              ? isDark
                ? 'rgba(148, 163, 184, 0.16)'
                : 'rgba(100, 116, 139, 0.12)'
              : colors.backgroundCard,
            borderColor: isSelected
              ? isDark
                ? '#94A3B8'
                : '#64748B'
              : !item.isRead
                ? badgeColor
                : colors.border,
          },
        ]}
        activeOpacity={0.9}
        delayLongPress={320}
        onLongPress={() => enterSelectionMode(item.id)}
        onPress={() => {
          if (isSelectionMode) {
            toggleSelect(item.id);
            return;
          }
          handleMarkAsRead(item.id);
          if (canRedirectCard) {
            routeToNotificationDestination({
              type: item.type,
              journeyId: (item as any).journeyId,
              walkerName: item.senderName,
              latitude: item.latitude,
              longitude: item.longitude,
              source: 'alert_center',
            });
          }
        }}
      >
        {/* Card Header */}
        <View style={styles.cardHeader}>
          <View style={styles.headerLeft}>
            <View
              style={[
                styles.badgeType,
                {
                  backgroundColor: badgeBg,
                  borderColor: badgeColor,
                },
              ]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                {nType === 'checkin_due' ||
                nType === 'checkin_reminder' ||
                nType === 'overdue_warning' ? (
                  <Feather
                    name="clock"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : nType === 'checkin_ok' ||
                  nType === 'safe_walk_arrived' ||
                  isAllClear ? (
                  <Feather
                    name="check-circle"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : nType === 'guardian_left' || nType === 'guardian_removed' ? (
                  <Feather
                    name="user-minus"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : nType === 'guardian_accepted' ? (
                  <Feather
                    name="user-check"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : nType === 'guardian_declined' ? (
                  <Feather
                    name="user-x"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : nType === 'safe_walk_cancelled' ? (
                  <Feather
                    name="x-circle"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : nType === 'chat_message' || nType === 'chat' ? (
                  <Feather
                    name="message-circle"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : nType === 'support_update' ? (
                  <Feather
                    name="message-square"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : nType === 'lost_contact_warning' ||
                  nType === 'safe_walk_deviation' ||
                  nType === 'hazard_alert' ||
                  nType === 'hazard_update' ||
                  nType === 'hazard' ? (
                  <Feather
                    name="alert-triangle"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : nType === 'advisory_alert' || isEmergency ? (
                  <Feather
                    name="alert-octagon"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : isGuardianRequest ? (
                  <Feather
                    name="user-plus"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : nType === 'low_battery' ? (
                  <Feather
                    name="battery"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : nType === 'scheduled_walk_reminder' ? (
                  <Feather
                    name="calendar"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : nType === 'safe_walk_started' ||
                  nType === 'walk_warning' ||
                  nType === 'walk_soft_notice' ? (
                  <Feather
                    name="navigation"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : isWarningNotice ? (
                  <Feather
                    name="alert-triangle"
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                ) : (
                  <FontAwesome5
                    name="bell"
                    regular
                    size={12}
                    color={badgeColor}
                    style={{ marginRight: 4 }}
                  />
                )}
                <Text style={[styles.badgeTypeText, { color: badgeColor }]}>
                  {badgeLabel}
                </Text>
              </View>
            </View>
            {!item.isRead && <View style={styles.unreadDot} />}
          </View>
          <View style={styles.headerRight}>
            <Text style={[styles.timeText, { color: colors.textMuted }]}>
              {formatTime(item.createdAt)}
            </Text>
            {isSelectionMode && (
              <View
                style={[
                  styles.selectCircle,
                  {
                    borderColor: isSelected
                      ? isDark
                        ? '#94A3B8'
                        : '#475569'
                      : colors.textMuted,
                    backgroundColor: isSelected
                      ? isDark
                        ? '#52525B'
                        : '#475569'
                      : 'transparent',
                  },
                ]}
              >
                {isSelected && <Feather name="check" size={12} color="#FFFFFF" />}
              </View>
            )}
          </View>
        </View>

        {/* Sender Info & Title */}
        <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
          {item.title}
        </Text>
        <Text style={[styles.cardBody, { color: colors.textSecondary }]}>
          {item.body}
        </Text>

        {/* Live Metrics Row (Battery + Coordinates) */}
        <View style={styles.metricsRow}>
          {item.latitude != null &&
            item.longitude != null &&
            Number.isFinite(Number(item.latitude)) &&
            Number.isFinite(Number(item.longitude)) &&
            (Number(item.latitude) !== 0 || Number(item.longitude) !== 0) && (
              <TouchableOpacity
                style={[
                  styles.metricPill,
                  { backgroundColor: colors.backgroundInput },
                ]}
                onPress={() =>
                  openInMap(Number(item.latitude), Number(item.longitude))
                }
              >
                <Feather
                  name="map-pin"
                  size={12}
                  color="#94A3B8"
                  style={{ marginRight: 4 }}
                />
                <Text
                  style={[styles.metricText, { color: colors.textPrimary }]}
                >
                  {Number(item.latitude).toFixed(4)}°N,{' '}
                  {Number(item.longitude).toFixed(4)}°E
                </Text>
              </TouchableOpacity>
            )}

          {item.batteryPercentage !== undefined && (
            <View
              style={[
                styles.metricPill,
                { backgroundColor: colors.backgroundInput },
              ]}
            >
              <Feather
                name="battery"
                size={13}
                color={item.batteryPercentage <= 20 ? '#EF4444' : '#10B981'}
                style={{ marginRight: 4 }}
              />
              <Text
                style={[
                  styles.metricText,
                  {
                    color:
                      item.batteryPercentage <= 20
                        ? '#EF4444'
                        : colors.textPrimary,
                  },
                ]}
              >
                {item.batteryPercentage}%
              </Text>
            </View>
          )}
        </View>

        {/* Ambient Audio Evidence Player (Only if audioUrl provided) */}
        {Boolean(isEmergency && item.audioUrl) && (
          <View
            style={[
              styles.audioPlayerBox,
              {
                backgroundColor: isDark
                  ? 'rgba(15, 23, 42, 0.6)'
                  : 'rgba(241, 245, 249, 0.8)',
                borderColor: isPlaying ? '#38BDF8' : colors.border,
              },
            ]}
          >
            <View style={styles.audioTopRow}>
              <View style={styles.audioLabelGroup}>
                <Feather
                  name="mic"
                  size={14}
                  color="#EF4444"
                  style={{ marginRight: 6 }}
                />
                <Text
                  style={[styles.audioLabel, { color: colors.textPrimary }]}
                >
                  Ambient Audio Evidence
                </Text>
              </View>
              <Text style={[styles.durationText, { color: colors.textMuted }]}>
                {(() => {
                  const fmt = (sec: number) =>
                    `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
                  if (!isPlaying) return 'Tap to play';
                  return playbackDurationSec > 0
                    ? `${fmt(playbackSeconds)} / ${fmt(playbackDurationSec)}`
                    : fmt(playbackSeconds);
                })()}
              </Text>
            </View>

            {/* Visualizer and Play Controls */}
            <View style={styles.audioControlRow}>
              <TouchableOpacity
                style={[
                  styles.playBtn,
                  { backgroundColor: isPlaying ? '#EF4444' : '#38BDF8' },
                ]}
                onPress={() => togglePlayAudio(item.id, item.audioUrl)}
                activeOpacity={0.8}
                accessibilityLabel={isPlaying ? 'Pause audio' : 'Play audio'}
              >
                <Feather
                  name={isPlaying ? 'pause' : 'play'}
                  size={16}
                  color="#FFFFFF"
                />
              </TouchableOpacity>

              {/* Animated Waveform Visualizer */}
              <View style={styles.waveformContainer}>
                {[
                  0.8, 1.4, 0.6, 1.8, 1.2, 0.5, 1.6, 1.0, 1.5, 0.7, 1.9, 1.1,
                  0.6, 1.4,
                ].map((h, i) => (
                  <Animated.View
                    key={i}
                    style={[
                      styles.waveBar,
                      {
                        height: 16 * h,
                        backgroundColor: isPlaying
                          ? i <=
                            (playbackDurationSec > 0
                              ? (playbackSeconds / playbackDurationSec) * 14
                              : (playbackSeconds % 14))
                            ? '#38BDF8'
                            : '#64748B'
                          : '#64748B',
                        transform: isPlaying
                          ? [
                              {
                                scaleY: waveAnim.interpolate({
                                  inputRange: [0.3, 1],
                                  outputRange: [0.4, h],
                                }),
                              },
                            ]
                          : [{ scaleY: 0.5 }],
                      },
                    ]}
                  />
                ))}
              </View>
            </View>
          </View>
        )}

        {/* Action Buttons: Open Map & Direct Call */}
        <View style={styles.actionRow}>
          {item.latitude != null &&
            item.longitude != null &&
            Number.isFinite(Number(item.latitude)) &&
            Number.isFinite(Number(item.longitude)) &&
            (Number(item.latitude) !== 0 || Number(item.longitude) !== 0) && (
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: 'rgba(56, 189, 248, 0.1)',
                    borderColor: '#38BDF8',
                  },
                ]}
                onPress={() =>
                  openInMap(Number(item.latitude), Number(item.longitude))
                }
              >
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Feather
                    name="map"
                    size={13}
                    color="#38BDF8"
                    style={{ marginRight: 4 }}
                  />
                  <Text style={[styles.actionBtnText, { color: '#38BDF8' }]}>
                    {t('notif_live_map')}
                  </Text>
                </View>
              </TouchableOpacity>
            )}

          {item.senderPhone && (
            <TouchableOpacity
              style={[
                styles.actionBtn,
                {
                  backgroundColor: 'rgba(16, 185, 129, 0.1)',
                  borderColor: '#10B981',
                },
              ]}
              onPress={() => callSender(item.senderPhone)}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Feather
                  name="phone"
                  size={13}
                  color="#10B981"
                  style={{ marginRight: 4 }}
                />
                <Text style={[styles.actionBtnText, { color: '#10B981' }]}>
                  Call {(item.senderName || 'Contact').split(' ')[0]}
                </Text>
              </View>
            </TouchableOpacity>
          )}

          {canOpenChat && item.sosAlertId != null && (
            <TouchableOpacity
              style={[
                styles.actionBtn,
                {
                  backgroundColor: 'rgba(99, 102, 241, 0.14)',
                  borderColor: 'rgba(99, 102, 241, 0.4)',
                },
              ]}
              onPress={() =>
                setChatTarget({
                  sosId: Number(item.sosAlertId),
                  title: `${(item.senderName || 'SOS').split(' ')[0]} · SOS Chat`,
                })
              }
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Feather
                  name="message-circle"
                  size={13}
                  color="#818CF8"
                  style={{ marginRight: 5 }}
                />
                <Text style={[styles.actionBtnText, { color: '#818CF8' }]}>
                  Chat
                </Text>
              </View>
            </TouchableOpacity>
          )}

          {canViewMedical && item.sosAlertId != null && (
            <TouchableOpacity
              style={[
                styles.actionBtn,
                {
                  backgroundColor: 'rgba(14, 165, 233, 0.12)',
                  borderColor: 'rgba(14, 165, 233, 0.35)',
                },
              ]}
              onPress={() => handleViewMedicalCard(item.sosAlertId!)}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Feather
                  name="activity"
                  size={13}
                  color="#38BDF8"
                  style={{ marginRight: 5 }}
                />
                <Text style={[styles.actionBtnText, { color: '#38BDF8' }]}>
                  {t('notif_medical')}
                </Text>
              </View>
            </TouchableOpacity>
          )}

          {canAck && item.sosAlertId != null && (
            <TouchableOpacity
              style={[
                styles.actionBtn,
                {
                  backgroundColor: isAcked
                    ? 'rgba(16, 185, 129, 0.2)'
                    : 'rgba(239, 68, 68, 0.15)',
                  borderColor: isAcked ? '#10B981' : '#EF4444',
                },
              ]}
              disabled={isAcked || isAcking}
              onPress={() => handleAcknowledgeAlert(item.sosAlertId!)}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Feather
                  name={isAcked ? 'check-circle' : 'shield'}
                  size={13}
                  color={isAcked ? '#10B981' : '#EF4444'}
                  style={{ marginRight: 4 }}
                />
                <Text
                  style={[
                    styles.actionBtnText,
                    { color: isAcked ? '#10B981' : '#EF4444' },
                  ]}
                >
                  {ackState === 'other'
                    ? t('notif_claimed')
                    : isAcked
                      ? t('notif_on_it_done')
                      : isAcking
                        ? t('common_loading')
                        : t('notif_im_on_it')}
                </Text>
              </View>
            </TouchableOpacity>
          )}
        </View>

        {/* Card Footer Redirect Hint */}
        {canRedirectCard && cardActionLabel && (
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'flex-end',
              alignItems: 'center',
              marginTop: 2,
            }}
          >
            <Text
              style={{
                fontSize: 11.5,
                fontWeight: '700',
                color: badgeColor,
              }}
            >
              {cardActionLabel} ›
            </Text>
          </View>
        )}
      </TouchableOpacity>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {/* Header (single-line; switches cleanly into multi-select toolbar on long-press) */}
      <View
        style={[
          styles.header,
          {
            backgroundColor: isSelectionMode
              ? isDark
                ? '#27272A'
                : '#F1F5F9'
              : colors.backgroundCard,
            borderBottomColor: isSelectionMode
              ? isDark
                ? '#52525B'
                : '#94A3B8'
              : colors.border,
            paddingTop: headerTopPadding,
          },
        ]}
      >
        {isSelectionMode ? (
          <>
            <TouchableOpacity
              style={styles.backBtn}
              onPress={() => setSelectedIds([])}
              disabled={isDeleting}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityLabel="Cancel selection"
            >
              <Feather name="x" size={20} color={colors.textPrimary} />
            </TouchableOpacity>

            <Text
              style={[styles.headerTitle, { color: colors.textPrimary, flex: 1 }]}
              numberOfLines={1}
            >
              {selectedIds.length} {t('notif_selected')}
            </Text>

            <View style={styles.headerActionsRow}>
              <TouchableOpacity
                onPress={toggleSelectAll}
                disabled={isDeleting}
                style={styles.headerPillBtn}
              >
                <Text style={[styles.markAllText, { color: colors.textPrimary }]}>
                  {selectedIds.length === notifications.length
                    ? t('common_none')
                    : t('common_all')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleDeleteSelected}
                disabled={isDeleting}
                style={[styles.deleteActionBtn, isDeleting && { opacity: 0.6 }]}
                accessibilityLabel="Delete selected alerts"
              >
                {isDeleting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Feather name="trash-2" size={13} color="#FFFFFF" />
                    <Text style={styles.deleteActionText}>{t('common_delete')}</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <>
            <TouchableOpacity
              style={styles.backBtn}
              onPress={() => navigation.goBack()}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <Text style={[styles.backBtnText, { color: colors.textPrimary }]}>
                {t('common_back')}
              </Text>
            </TouchableOpacity>

            <View style={styles.titleWrap}>
              <Text
                style={[styles.headerTitle, { color: colors.textPrimary, flexShrink: 1 }]}
                numberOfLines={1}
              >
                {t('notif_title')}
              </Text>
              {unreadCount > 0 && (
                <View style={styles.unreadCounterBadge}>
                  <Text style={styles.unreadCounterText}>{unreadCount}</Text>
                </View>
              )}
            </View>

            <View style={styles.headerActionsRow}>
              {unreadCount > 0 && (
                <TouchableOpacity
                  onPress={handleMarkAllRead}
                  style={[
                    styles.headerPillBtn,
                    {
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: isDark
                        ? 'rgba(148, 163, 184, 0.14)'
                        : 'rgba(100, 116, 139, 0.1)',
                    },
                  ]}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                >
                  <Text style={[styles.markAllText, { color: colors.textPrimary }]}>
                    {t('notif_read_all')}
                  </Text>
                </TouchableOpacity>
              )}
              {notifications.length > 0 && (
                <TouchableOpacity
                  onPress={handleClearAll}
                  disabled={isDeleting}
                  style={[
                    styles.clearBtn,
                    {
                      borderColor: 'rgba(239, 68, 68, 0.35)',
                      backgroundColor: 'rgba(239, 68, 68, 0.12)',
                    },
                  ]}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  accessibilityLabel="Clear all alerts"
                >
                  <Feather name="trash-2" size={12} color="#EF4444" />
                  <Text style={styles.clearBtnText}>{t('notif_clear')}</Text>
                </TouchableOpacity>
              )}
            </View>
          </>
        )}
      </View>

      {/* Content */}
      {loading ? (
        <View style={styles.loaderArea}>
          <ActivityIndicator size="large" color={colors.accent} />
          <Text style={[styles.loaderText, { color: colors.textMuted }]}>
            {t('notif_loading')}
          </Text>
        </View>
      ) : (
        <FlatList
          data={notifications}
          keyExtractor={item => String(item.id)}
          renderItem={renderNotificationCard}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(insets.bottom, 24) },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={colors.accent}
            />
          }
          ListHeaderComponent={
            loadError ? (
              <View
                style={[
                  styles.errorBanner,
                  {
                    backgroundColor: isDark
                      ? 'rgba(239, 68, 68, 0.14)'
                      : '#FEF2F2',
                    borderColor: isDark
                      ? 'rgba(239, 68, 68, 0.4)'
                      : '#FECACA',
                  },
                ]}
              >
                <Feather
                  name="alert-circle"
                  size={16}
                  color="#EF4444"
                  style={{ marginRight: 8 }}
                />
                <Text
                  style={{
                    flex: 1,
                    color: isDark ? '#FCA5A5' : '#991B1B',
                    fontSize: 12.5,
                    fontWeight: '600',
                  }}
                >
                  {loadError}
                </Text>
                <TouchableOpacity
                  onPress={handleRefresh}
                  style={styles.retryBtn}
                >
                  <Text style={styles.retryBtnText}>Retry</Text>
                </TouchableOpacity>
              </View>
            ) : null
          }
          ListEmptyComponent={
            loadError ? null : (
              <View style={styles.emptyState}>
                <Feather
                  name="shield"
                  size={44}
                  color="#94A3B8"
                  style={{ marginBottom: 12 }}
                />
                <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
                  {t('notif_empty_title')}
                </Text>
                <Text
                  style={[styles.emptySubtitle, { color: colors.textSecondary }]}
                >
                  {t('notif_empty_subtitle')}
                </Text>
              </View>
            )
          }
        />
      )}

      {chatTarget && (
        <ChatThreadModal
          visible={Boolean(chatTarget)}
          kind="sos"
          refId={chatTarget.sosId}
          title={chatTarget.title}
          onClose={() => setChatTarget(null)}
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  backBtn: {
    paddingVertical: 6,
    paddingRight: 6,
    flexShrink: 0,
  },
  backBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  titleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 6,
    minWidth: 0,
  },
  headerTitle: {
    fontSize: 15.5,
    fontWeight: '800',
  },
  unreadCounterBadge: {
    backgroundColor: '#EF4444',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
    flexShrink: 0,
  },
  unreadCounterText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  markAllText: {
    fontSize: 11,
    fontWeight: '700',
  },
  headerActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  headerPillBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  clearBtnText: {
    color: '#EF4444',
    fontSize: 11,
    fontWeight: '800',
  },
  deleteActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: '#EF4444',
  },
  deleteActionText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  selectCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loaderArea: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
  },
  loaderText: {
    fontSize: 13,
  },
  listContent: {
    padding: 16,
    gap: 14,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1.5,
    padding: 16,
    gap: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 3,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  badgeType: {
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  badgeTypeText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#38BDF8',
  },
  timeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '800',
    marginTop: 2,
  },
  cardBody: {
    fontSize: 13,
    lineHeight: 18,
  },
  metricsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  metricPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  metricEmoji: {
    fontSize: 12,
  },
  metricText: {
    fontSize: 11,
    fontWeight: '700',
  },
  audioPlayerBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 10,
    marginTop: 4,
  },
  audioTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  audioLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  micEmoji: {
    fontSize: 14,
  },
  audioLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  durationText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  audioControlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  playBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBtnIcon: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    marginLeft: 1,
  },
  waveformContainer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 32,
    paddingHorizontal: 4,
  },
  waveBar: {
    width: 4,
    borderRadius: 2,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  actionBtn: {
    flexGrow: 1,
    minWidth: '28%',
    borderWidth: 1,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 4,
  },
  retryBtn: {
    backgroundColor: '#EF4444',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    marginLeft: 8,
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  actionBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    paddingHorizontal: 24,
    gap: 12,
  },
  emptyEmoji: {
    fontSize: 48,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '800',
  },
  emptySubtitle: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
});
