import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiClient, parseBlobErrorMessage } from '../services/api';
import {
  sosService,
  AdminSosAlert,
  AlertDeliveryStatusResponse,
  SosDispatchEventItem,
  SosCallbackOutcome,
} from '../services/sosService';
import { useSocket, LiveAudioChunk, InboundSosAlert } from '../context/SocketContext';
import { useAuth } from '../context/AuthContext';
import { Badge } from '../components/common/Badge';
import { AudioPlayer } from '../components/common/AudioPlayer';
import { isValidCoord, formatSafeDate } from '../utils/coord';
import {
  Battery,
  MapPin,
  Clock,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  ExternalLink,
  Volume2,
  Play,
  Pause,
  Radio,
  ShieldAlert,
  UserPlus,
  MessageSquarePlus,
  PhoneCall,
  Flag,
  FileDown,
  History,
} from 'lucide-react';

export const SosAlertsPage: React.FC = () => {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const statusParam = searchParams.get('status') || 'all';

  const canModifyAlertStatus = (alert: AdminSosAlert) =>
    !alert.isTest || String(alert.userId) === String(user?.id);

  const [alerts, setAlerts] = useState<AdminSosAlert[]>([]);
  const [selectedAlert, setSelectedAlert] = useState<AdminSosAlert | null>(null);
  const [includeTests, setIncludeTests] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'error' | 'warning' | 'success'; message: string } | null>(null);
  const [isResolvingAll, setIsResolvingAll] = useState(false);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | number | null>(null);
  const [playingChunkSeq, setPlayingChunkSeq] = useState<number | null>(null);
  const [deliveryStatus, setDeliveryStatus] =
    useState<AlertDeliveryStatusResponse | null>(null);
  const [loadingDeliveries, setLoadingDeliveries] = useState(false);
  const [deliveriesError, setDeliveriesError] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<SosDispatchEventItem[]>([]);
  const [loadingTimeline, setLoadingTimeline] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const [responderName, setResponderName] = useState('');
  const [responderPhone, setResponderPhone] = useState('');
  const [dispatchNote, setDispatchNote] = useState('');
  const [callbackOutcome, setCallbackOutcome] = useState<SosCallbackOutcome>('answered');
  const [callbackNote, setCallbackNote] = useState('');
  const [falseAlarmReason, setFalseAlarmReason] = useState('');
  const [opsSubmitting, setOpsSubmitting] = useState<string | null>(null);
  const [evidenceDownloading, setEvidenceDownloading] = useState<'json' | 'pdf' | 'cap' | null>(null);
  const [medicalCardState, setMedicalCardState] = useState<{
    alertId: string | number;
    loading: boolean;
    error: string | null;
    card: {
      bloodGroup?: string | null;
      allergies?: string | null;
      conditions?: string | null;
      medications?: string | null;
      notes?: string | null;
    } | null;
    loaded: boolean;
  } | null>(null);
  const activeChunkAudioRef = useRef<HTMLAudioElement | null>(null);
  const latestAlertChunksRef = useRef<LiveAudioChunk[]>([]);
  const selectedAlertIdRef = useRef<string | number | null>(null);
  const alertsReqSeqRef = useRef<number>(0);
  const deliveriesReqSeqRef = useRef<number>(0);
  const timelineReqSeqRef = useRef<number>(0);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusParamRef = useRef<string>(statusParam);
  statusParamRef.current = statusParam;
  const includeTestsRef = useRef<boolean>(includeTests);
  includeTestsRef.current = includeTests;
  const pinnedResolvedIdRef = useRef<string | null>(null);

  const filterAlertsByStatus = (list: AdminSosAlert[], status: string) =>
    list.filter((alert) => {
      if (status === 'all') return true;
      if (status === 'active') return alert.status !== 'resolved';
      return alert.status === status;
    });

  const {
    socket,
    activeEmergency,
    latestLiveAudioChunk,
    liveAudioChunksByAlert,
    lastSosStatusUpdate,
    lastSosAcked,
    joinAlertRoom,
    leaveAlertRoom,
    unlockAudio,
    stopLiveAudioPlayback,
  } = useSocket();

  const showFeedback = (type: 'error' | 'warning' | 'success', message: string) => {
    setActionFeedback({ type, message });
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      setActionFeedback(null);
      feedbackTimerRef.current = null;
    }, 5000);
  };

  const stopSliceAudio = useCallback(() => {
    if (activeChunkAudioRef.current) {
      const oldAudio = activeChunkAudioRef.current;
      activeChunkAudioRef.current = null;
      try {
        oldAudio.onended = null;
        oldAudio.onerror = null;
        oldAudio.pause();
        oldAudio.src = '';
      } catch {}
    }
    setPlayingChunkSeq(null);
  }, []);

  const [sliceVolume, setSliceVolume] = useState<number>(1);
  const [sliceMuted, setSliceMuted] = useState<boolean>(
    () => localStorage.getItem('safora_sound_alerts') === 'false'
  );
  const sliceVolumeRef = useRef<number>(sliceVolume);
  const sliceMutedRef = useRef<boolean>(sliceMuted);
  sliceVolumeRef.current = sliceVolume;
  sliceMutedRef.current = sliceMuted;

  useEffect(() => {
    if (activeChunkAudioRef.current) {
      activeChunkAudioRef.current.volume = sliceVolume;
      activeChunkAudioRef.current.muted = sliceMuted;
    }
  }, [sliceVolume, sliceMuted]);

  // Keep latest chunks ref synced for autoNext playback callbacks (avoids stale closure)
  useEffect(() => {
    latestAlertChunksRef.current = selectedAlert
      ? liveAudioChunksByAlert[String(selectedAlert.id)] || []
      : [];
  }, [selectedAlert, liveAudioChunksByAlert]);

  // Pause and clean up chunk audio element, decrypted medical card state, and timers on unmount
  useEffect(() => {
    return () => {
      stopSliceAudio();
      setMedicalCardState(null);
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = null;
      }
    };
  }, []);

  // Clear decrypted medical card PHI whenever switching alerts or when active alert resolves
  useEffect(() => {
    setMedicalCardState(null);
  }, [selectedAlert?.id, selectedAlert?.status]);

  const fetchDeliveriesForAlert = (alertId: string | number) => {
    const seq = ++deliveriesReqSeqRef.current;
    setLoadingDeliveries(true);
    setDeliveriesError(null);
    sosService
      .getAlertDeliveries(alertId)
      .then((res) => {
        if (seq === deliveriesReqSeqRef.current) {
          setDeliveryStatus(res);
        }
      })
      .catch((err: any) => {
        if (seq === deliveriesReqSeqRef.current) {
          setDeliveryStatus(null);
          setDeliveriesError(
            err?.response?.data?.message || 'Unable to load delivery ledger.',
          );
        }
      })
      .finally(() => {
        if (seq === deliveriesReqSeqRef.current) {
          setLoadingDeliveries(false);
        }
      });
  };

  const fetchTimelineForAlert = (alertId: string | number) => {
    const seq = ++timelineReqSeqRef.current;
    setLoadingTimeline(true);
    setTimelineError(null);
    sosService
      .getSosTimeline(alertId)
      .then((events) => {
        if (seq === timelineReqSeqRef.current) {
          setTimeline(events);
        }
      })
      .catch((err: any) => {
        if (seq === timelineReqSeqRef.current) {
          setTimeline([]);
          setTimelineError(
            err?.response?.data?.message || 'Unable to load dispatch timeline.',
          );
        }
      })
      .finally(() => {
        if (seq === timelineReqSeqRef.current) {
          setLoadingTimeline(false);
        }
      });
  };

  // Automatically join the alert's dedicated room and fetch escalation ladder deliveries & timeline
  useEffect(() => {
    selectedAlertIdRef.current = selectedAlert?.id ?? null;
    if (!selectedAlert?.id) {
      deliveriesReqSeqRef.current++;
      timelineReqSeqRef.current++;
      setDeliveryStatus(null);
      setDeliveriesError(null);
      setTimeline([]);
      setTimelineError(null);
      return;
    }
    const currentId = selectedAlert.id;
    joinAlertRoom(currentId);
    fetchDeliveriesForAlert(currentId);
    if (!selectedAlert.isTest) {
      fetchTimelineForAlert(currentId);
    } else {
      timelineReqSeqRef.current++;
      setTimeline([]);
      setTimelineError(null);
      setLoadingTimeline(false);
    }
    setResponderName(selectedAlert.assignedResponderName || '');
    setResponderPhone(selectedAlert.assignedResponderPhone || '');
    setDispatchNote('');
    setCallbackNote('');
    setFalseAlarmReason('');
    return () => {
      stopSliceAudio();
      leaveAlertRoom(currentId);
    };
  }, [selectedAlert?.id, selectedAlert?.isTest, joinAlertRoom, leaveAlertRoom, stopSliceAudio]);

  const playChunk = useCallback(
    (
      chunk: LiveAudioChunk,
      autoNext = false,
      originAlertId?: string | number
    ) => {
      const resolvedOriginId = originAlertId ?? selectedAlertIdRef.current;
      if (resolvedOriginId == null) return;
      unlockAudio();
      stopLiveAudioPlayback();
      const wasSameSeq = playingChunkSeq === chunk.seq && !autoNext;
      stopSliceAudio();

      if (wasSameSeq) {
        return;
      }

      const audio = new Audio(`data:${chunk.mimeType || 'audio/wav'};base64,${chunk.data}`);
      audio.volume = sliceVolumeRef.current;
      audio.muted = sliceMutedRef.current;
      activeChunkAudioRef.current = audio;
      setPlayingChunkSeq(chunk.seq);
      audio.onended = () => {
        if (activeChunkAudioRef.current !== audio) return;
        activeChunkAudioRef.current = null;
        setPlayingChunkSeq(null);
        if (
          autoNext &&
          String(selectedAlertIdRef.current) === String(resolvedOriginId)
        ) {
          const latestChunks = latestAlertChunksRef.current;
          const nextIdx = latestChunks.findIndex((c) => c.seq === chunk.seq) + 1;
          if (nextIdx > 0 && nextIdx < latestChunks.length) {
            playChunk(latestChunks[nextIdx], true, resolvedOriginId);
          }
        }
      };
      audio.onerror = () => {
        if (activeChunkAudioRef.current !== audio) return;
        activeChunkAudioRef.current = null;
        setPlayingChunkSeq(null);
      };
      audio.play().catch(() => {
        if (activeChunkAudioRef.current === audio) {
          activeChunkAudioRef.current = null;
          setPlayingChunkSeq(null);
        }
      });
    },
    [playingChunkSeq, stopLiveAudioPlayback, stopSliceAudio, unlockAudio]
  );

  const loadAlerts = async (
    silent = false,
    withTests?: boolean
  ): Promise<AdminSosAlert[] | undefined> => {
    const seq = ++alertsReqSeqRef.current;
    if (!silent) setIsLoading(true);
    setLoadError(null);
    const shouldIncludeTests = withTests !== undefined ? withTests : includeTestsRef.current;
    try {
      const data = await sosService.getAdminAlerts(shouldIncludeTests);
      if (seq !== alertsReqSeqRef.current) return undefined;
      setAlerts(data);
      const filtered = filterAlertsByStatus(data, statusParamRef.current);
      setSelectedAlert((prev) => {
        if (prev) {
          const foundInFiltered = filtered.find((a) => String(a.id) === String(prev.id));
          if (foundInFiltered) return foundInFiltered;
          if (
            pinnedResolvedIdRef.current &&
            String(prev.id) === pinnedResolvedIdRef.current
          ) {
            const foundInAll = data.find((a) => String(a.id) === String(prev.id));
            if (foundInAll) return foundInAll;
            pinnedResolvedIdRef.current = null;
          }
        }
        return filtered.length > 0 ? filtered[0] : null;
      });
      return data;
    } catch (err) {
      if (seq !== alertsReqSeqRef.current) return undefined;
      console.warn('Failed to load SOS alerts:', err);
      setLoadError('Unable to load emergency SOS alerts from the backend API. Please verify connectivity and retry.');
    } finally {
      if (seq === alertsReqSeqRef.current) setIsLoading(false);
    }
  };

  useEffect(() => {
    pinnedResolvedIdRef.current = null;
    loadAlerts(false, includeTests);
  }, [includeTests]);

  // When live chunks arrive for an alert not currently selected, if current is resolved or none selected, auto-select
  useEffect(() => {
    if (!latestLiveAudioChunk?.alertId) return;
    const chunkAlertId = String(latestLiveAudioChunk.alertId);
    setSelectedAlert((prev) => {
      if (!prev || prev.status === 'resolved') {
        const match = alerts.find((a) => String(a.id) === chunkAlertId);
        if (match) return match;
      }
      return prev;
    });
  }, [latestLiveAudioChunk, alerts]);

  // Apply real-time sos:status updates emitted by backend to staff room
  useEffect(() => {
    if (!lastSosStatusUpdate) return;
    const { alertId, status } = lastSosStatusUpdate;
    setAlerts((prev) =>
      prev.map((a) => (String(a.id) === String(alertId) ? { ...a, status } : a))
    );
    setSelectedAlert((prev) =>
      prev && String(prev.id) === String(alertId) ? { ...prev, status } : prev
    );
  }, [lastSosStatusUpdate]);

  // Apply real-time sos:acked updates from global SocketContext without listener churn
  useEffect(() => {
    if (!lastSosAcked) return;
    loadAlerts(true);
    if (
      selectedAlertIdRef.current != null &&
      String(lastSosAcked.alertId) === String(selectedAlertIdRef.current)
    ) {
      fetchDeliveriesForAlert(selectedAlertIdRef.current);
    }
  }, [lastSosAcked]);

  // Real-time automatic background updates when new citizen SOS or audio arrives
  useEffect(() => {
    if (!socket) return;
    const handleAlert = (incoming?: InboundSosAlert) => {
      loadAlerts(true).then((freshAlerts) => {
        if (incoming?.alertId && freshAlerts) {
          const match = filterAlertsByStatus(
            freshAlerts,
            statusParamRef.current,
          ).find((a) => String(a.id) === String(incoming.alertId));
          if (match) {
            setSelectedAlert((prev) => prev ?? match);
          }
        }
      });
    };
    const handleAudio = () => {
      loadAlerts(true);
    };

    socket.on('sos:alert', handleAlert);
    socket.on('sos:audio', handleAudio);

    return () => {
      socket.off('sos:alert', handleAlert);
      socket.off('sos:audio', handleAudio);
    };
  }, [socket]);

  const handleAssignResponder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAlert || selectedAlert.isTest || selectedAlert.status === 'resolved') return;
    const trimmedPhone = responderPhone.trim();
    if (responderName.trim().length < 2) {
      showFeedback('warning', 'Enter a valid responder name (at least 2 characters).');
      return;
    }
    if (!/^[+()\d\s-]{7,40}$/.test(trimmedPhone)) {
      showFeedback('warning', 'Enter a valid responder phone number (7–40 chars: digits, +, -, (), spaces).');
      return;
    }
    const targetId = selectedAlert.id;
    setOpsSubmitting('assign');
    try {
      await sosService.assignResponder(targetId, responderName, trimmedPhone);
      setAlerts((prev) =>
        prev.map((a) =>
          String(a.id) === String(targetId)
            ? {
                ...a,
                assignedResponderName: responderName.trim(),
                assignedResponderPhone: trimmedPhone,
              }
            : a,
        ),
      );
      setSelectedAlert((prev) =>
        prev && String(prev.id) === String(targetId)
          ? {
              ...prev,
              assignedResponderName: responderName.trim(),
              assignedResponderPhone: trimmedPhone,
            }
          : prev,
      );
      showFeedback('success', `Responder "${responderName.trim()}" assigned to Alert #${targetId}.`);
      if (String(selectedAlertIdRef.current) === String(targetId)) {
        fetchTimelineForAlert(targetId);
      }
    } catch (err: any) {
      showFeedback(
        'error',
        err?.response?.data?.details?.[0]?.message ||
          err?.response?.data?.message ||
          'Failed to assign responder.',
      );
    } finally {
      setOpsSubmitting(null);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAlert || selectedAlert.isTest || !dispatchNote.trim()) return;
    const targetId = selectedAlert.id;
    setOpsSubmitting('note');
    try {
      await sosService.addSosNote(targetId, dispatchNote);
      setDispatchNote('');
      showFeedback('success', `Dispatch note logged on Alert #${targetId}.`);
      if (String(selectedAlertIdRef.current) === String(targetId)) {
        fetchTimelineForAlert(targetId);
      }
    } catch (err: any) {
      showFeedback(
        'error',
        err?.response?.data?.message || 'Failed to add dispatch note.',
      );
    } finally {
      setOpsSubmitting(null);
    }
  };

  const handleLogCallback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAlert || selectedAlert.isTest) return;
    const targetId = selectedAlert.id;
    setOpsSubmitting('callback');
    try {
      await sosService.logSosCallback(targetId, callbackOutcome, callbackNote);
      setCallbackNote('');
      showFeedback('success', `Callback outcome (${callbackOutcome}) logged.`);
      if (String(selectedAlertIdRef.current) === String(targetId)) {
        fetchTimelineForAlert(targetId);
      }
    } catch (err: any) {
      showFeedback(
        'error',
        err?.response?.data?.message || 'Failed to log callback attempt.',
      );
    } finally {
      setOpsSubmitting(null);
    }
  };

  const handleMarkFalseAlarm = async () => {
    if (!selectedAlert || selectedAlert.isTest) return;
    const trimmedReason = falseAlarmReason.trim();
    if (trimmedReason.length > 0 && trimmedReason.length < 3) {
      showFeedback('error', 'False alarm reason must be at least 3 characters (or leave empty).');
      return;
    }
    const confirmed = window.confirm(
      `Mark operational Alert #${selectedAlert.id} as a FALSE ALARM? This will be permanently audit-logged.`,
    );
    if (!confirmed) return;
    const targetId = selectedAlert.id;
    setOpsSubmitting('false_alarm');
    try {
      await sosService.markFalseAlarm(targetId, trimmedReason || undefined);
      setFalseAlarmReason('');
      setAlerts((prev) =>
        prev.map((a) =>
          String(a.id) === String(targetId) ? { ...a, isFalseAlarm: true } : a,
        ),
      );
      setSelectedAlert((prev) =>
        prev && String(prev.id) === String(targetId)
          ? { ...prev, isFalseAlarm: true }
          : prev,
      );
      showFeedback('warning', `Alert #${targetId} marked as FALSE ALARM.`);
      if (String(selectedAlertIdRef.current) === String(targetId)) {
        fetchTimelineForAlert(targetId);
      }
    } catch (err: any) {
      showFeedback(
        'error',
        err?.response?.data?.message || 'Failed to mark alert as false alarm.',
      );
    } finally {
      setOpsSubmitting(null);
    }
  };

  const handleDownloadCapXml = async () => {
    if (!selectedAlert || selectedAlert.isTest || evidenceDownloading !== null) return;
    const targetId = selectedAlert.id;
    setEvidenceDownloading('cap');
    try {
      const res = await apiClient.get(`/sos/${targetId}/cap`, { responseType: 'blob' });
      const blob = new Blob([res.data], { type: 'application/cap+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `safora-sos-${targetId}.cap.xml`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showFeedback('success', 'CAP 1.2 XML exported (manual export — not sent to live 112 ERSS).');
    } catch (err: any) {
      const msg = await parseBlobErrorMessage(err, 'Failed to export CAP 1.2 XML.');
      showFeedback('error', msg);
    } finally {
      setEvidenceDownloading(null);
    }
  };

  const handleDownloadEvidence = async (format: 'json' | 'pdf') => {
    if (!selectedAlert || selectedAlert.isTest) return;
    const targetId = selectedAlert.id;
    setEvidenceDownloading(format);
    try {
      const res = await sosService.downloadEvidencePacket(targetId, format);
      const hashNote = res.sha256Checksum
        ? ` SHA-256: ${res.sha256Checksum.slice(0, 12)}…`
        : '';
      showFeedback(
        'success',
        `Evidence packet (${format.toUpperCase()}) downloaded.${hashNote} ${res.disclaimer}`,
      );
    } catch (err: any) {
      const msg = await parseBlobErrorMessage(
        err,
        `Failed to export ${format.toUpperCase()} evidence packet.`,
      );
      showFeedback('error', msg);
    } finally {
      setEvidenceDownloading(null);
    }
  };

  const handleUpdateStatus = async (
    id: string | number,
    status: 'dispatched' | 'acknowledged' | 'resolved',
  ) => {
    const targetAlert =
      alerts.find((a) => String(a.id) === String(id)) ||
      (selectedAlert && String(selectedAlert.id) === String(id) ? selectedAlert : null);
    setUpdatingStatusId(id);
    try {
      await sosService.updateAlertStatus(id, status);
      if (status === 'resolved' && statusParamRef.current === 'active') {
        pinnedResolvedIdRef.current = String(id);
      }
      setAlerts((prev) =>
        prev.map((a) => (String(a.id) === String(id) ? { ...a, status } : a)),
      );
      setSelectedAlert((prev) =>
        prev && String(prev.id) === String(id) ? { ...prev, status } : prev
      );
      if (String(selectedAlertIdRef.current) === String(id)) {
        if (!targetAlert?.isTest) {
          fetchTimelineForAlert(id);
        }
        fetchDeliveriesForAlert(id);
      }
      showFeedback('success', `Alert #${id} marked as ${status.toUpperCase()}.`);
    } catch (err: any) {
      console.error('Failed to update alert status:', err);
      showFeedback(
        'error',
        err?.response?.data?.message || `Failed to update status for Alert #${id}. Please retry.`
      );
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const unresolvedCount = alerts.filter((a) => a.status !== 'resolved').length;

  const handleResolveAll = async () => {
    const allUnresolved = alerts.filter((a) => a.status !== 'resolved');
    if (allUnresolved.length === 0) return;
    const unresolved = allUnresolved.filter((a) => canModifyAlertStatus(a));
    const skippedCount = allUnresolved.length - unresolved.length;

    if (unresolved.length === 0) {
      showFeedback(
        'warning',
        `Skipped ${skippedCount} test drill(s) owned by other operators.`,
      );
      return;
    }

    const skipNotice =
      skippedCount > 0
        ? ` (${skippedCount} test drill(s) owned by other operators will be skipped.)`
        : '';
    const confirmed = window.confirm(
      `Are you sure you want to mark ${unresolved.length} active emergency alert(s) as resolved?${skipNotice} This action will archive them as handled.`,
    );
    if (!confirmed) return;

    setIsResolvingAll(true);
    try {
      const results = await Promise.allSettled(
        unresolved.map((a) => sosService.updateAlertStatus(a.id, 'resolved')),
      );
      const succeededIds = new Set<string>();
      let failedCount = 0;
      results.forEach((res, idx) => {
        if (res.status === 'fulfilled') {
          succeededIds.add(String(unresolved[idx].id));
        } else {
          failedCount++;
        }
      });

      if (succeededIds.size > 0) {
        if (
          selectedAlertIdRef.current != null &&
          succeededIds.has(String(selectedAlertIdRef.current)) &&
          statusParamRef.current === 'active'
        ) {
          pinnedResolvedIdRef.current = String(selectedAlertIdRef.current);
        }
        setAlerts((prev) =>
          prev.map((a) => (succeededIds.has(String(a.id)) ? { ...a, status: 'resolved' } : a)),
        );
        setSelectedAlert((prev) =>
          prev && succeededIds.has(String(prev.id)) ? { ...prev, status: 'resolved' } : prev
        );
        if (
          selectedAlertIdRef.current != null &&
          succeededIds.has(String(selectedAlertIdRef.current))
        ) {
          const currentSelected = alerts.find(
            (a) => String(a.id) === String(selectedAlertIdRef.current),
          );
          if (!currentSelected?.isTest) {
            fetchTimelineForAlert(selectedAlertIdRef.current);
          }
          fetchDeliveriesForAlert(selectedAlertIdRef.current);
        }
      }

      const skippedSuffix =
        skippedCount > 0
          ? ` Skipped ${skippedCount} test drill(s) owned by other operators.`
          : '';
      if (failedCount === 0) {
        showFeedback(
          skippedCount > 0 ? 'warning' : 'success',
          `Resolved ${succeededIds.size} alert(s).${skippedSuffix}`,
        );
      } else if (succeededIds.size > 0) {
        showFeedback(
          'warning',
          `Resolved ${succeededIds.size} of ${unresolved.length} alert(s); ${failedCount} failed.${skippedSuffix} Please retry remaining alerts.`
        );
      } else {
        showFeedback('error', `Failed to resolve ${failedCount} alert(s).${skippedSuffix} Please check connectivity and retry.`);
      }
    } finally {
      setIsResolvingAll(false);
    }
  };

  const displayedAlerts = filterAlertsByStatus(alerts, statusParam);

  // Clear pinned resolved alert when operator switches status filter
  useEffect(() => {
    pinnedResolvedIdRef.current = null;
  }, [statusParam]);

  // Sync selectedAlert when status filter changes so details view stays aligned with visible queue
  useEffect(() => {
    setSelectedAlert((prev) => {
      if (prev && displayedAlerts.some((a) => String(a.id) === String(prev.id))) {
        return prev;
      }
      if (
        prev &&
        pinnedResolvedIdRef.current &&
        String(prev.id) === pinnedResolvedIdRef.current &&
        alerts.some((a) => String(a.id) === String(prev.id))
      ) {
        return alerts.find((a) => String(a.id) === String(prev.id)) || prev;
      }
      return displayedAlerts.length > 0 ? displayedAlerts[0] : null;
    });
  }, [statusParam, alerts]);

  const getSourceBadge = (source?: string, isTest?: boolean) => {
    const normalized = (source || (isTest ? 'test' : 'user')).toLowerCase();
    if (normalized === 'watchdog') {
      return {
        label: 'WATCHDOG',
        cls: 'bg-amber-950/60 border-amber-500/40 text-amber-300',
        variant: 'warning' as const,
      };
    }
    if (normalized === 'test' || isTest) {
      return {
        label: 'TEST',
        cls: 'bg-obsidian-700 border-white/10 text-gray-300',
        variant: 'neutral' as const,
      };
    }
    if (normalized === 'lockscreen_notification') {
      return {
        label: 'LOCKSCREEN',
        cls: 'bg-purple-950/60 border-purple-500/40 text-purple-300',
        variant: 'info' as const,
      };
    }
    return {
      label: 'USER',
      cls: 'bg-red-950/60 border-red-500/40 text-red-300',
      variant: 'danger' as const,
    };
  };

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-black text-white tracking-tight">
              Emergency SOS Response Queue
            </h1>
            <Badge variant="danger" pulse={activeEmergency !== null}>
              OPERATIONS LIVE DISPATCH
            </Badge>
          </div>
          <p className="text-xs text-gray-400 font-mono mt-0.5">
            Real-time Citizen SOS Queue (up to 100 recent) &bull; Cloudinary Audio Evidence &bull; GPS Telemetry
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {statusParam !== 'all' && (
            <button
              onClick={() => setSearchParams({})}
              className="px-3 py-2 rounded-xl bg-amber-950/50 hover:bg-amber-950/80 border border-amber-500/40 text-amber-200 font-mono text-xs transition-colors"
            >
              Filter: {statusParam.toUpperCase()} &times;
            </button>
          )}
          <label className="flex items-center gap-2 px-3 py-2 rounded-xl bg-obsidian-800 border border-white/10 text-xs font-mono text-gray-300 cursor-pointer select-none hover:border-white/20 transition-colors">
            <input
              type="checkbox"
              checked={includeTests}
              onChange={(e) => setIncludeTests(e.target.checked)}
              className="rounded border-white/20 bg-obsidian-900 text-indigo-500 focus:ring-indigo-500"
            />
            <span>Include Tests</span>
          </label>
          <button
            onClick={handleResolveAll}
            disabled={unresolvedCount === 0 || isResolvingAll}
            className="px-3.5 py-2 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-gray-300 font-semibold text-xs transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {isResolvingAll ? 'Resolving...' : 'Mark All Resolved'}
          </button>
          <button
            onClick={() => loadAlerts(false)}
            disabled={isLoading}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh Queue</span>
          </button>
        </div>
      </div>

      {/* Action Feedback Banner */}
      {actionFeedback && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-mono flex items-center justify-between gap-3 ${
            actionFeedback.type === 'success'
              ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
              : actionFeedback.type === 'warning'
              ? 'bg-amber-950/60 border-amber-500/40 text-amber-200'
              : 'bg-red-950/60 border-red-500/40 text-red-200'
          }`}
        >
          <span>{actionFeedback.message}</span>
          <button
            onClick={() => setActionFeedback(null)}
            className="text-xs opacity-75 hover:opacity-100 shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Fetch Error Banner */}
      {loadError && (
        <div className="p-4 rounded-2xl bg-red-950/60 border border-red-500/40 text-red-200 text-xs font-mono flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            onClick={() => loadAlerts(false)}
            className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold transition-colors shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Main Split View: Queue List on Left, Selected Alert Details & Audio on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Alerts List (5 cols) */}
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between text-xs font-mono text-gray-400 pb-1">
            <span>
              CITIZEN BEACONS ({displayedAlerts.length}){' '}
              <span className="text-[10px] text-gray-500 font-normal">
                (LATEST 100)
              </span>
            </span>
            <span>STATUS</span>
          </div>

          <div className="space-y-2.5 max-h-[720px] overflow-y-auto pr-1">
            {displayedAlerts.length === 0 && !isLoading && !loadError && (
              <div className="p-8 rounded-2xl bg-obsidian-850/80 border border-white/10 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
                <p className="text-sm font-semibold text-white">All Clear</p>
                <p className="text-xs text-gray-400">
                  {statusParam !== 'all'
                    ? `No emergency SOS alerts matching filter '${statusParam}'.`
                    : 'No active emergency SOS alerts pending in the regional grid.'}
                </p>
              </div>
            )}

            {displayedAlerts.map((alert) => {
              const isSelected = selectedAlert?.id === alert.id;
              const isResolved = alert.status === 'resolved';
              const isAcknowledged = alert.status === 'acknowledged';
              const sourceBadge = getSourceBadge(alert.source, alert.isTest);

              return (
                <div
                  key={`alert-item-${alert.id}`}
                  onClick={() => {
                    pinnedResolvedIdRef.current = null;
                    unlockAudio();
                    stopLiveAudioPlayback();
                    stopSliceAudio();
                    setSelectedAlert(alert);
                  }}
                  className={`p-4 rounded-2xl cursor-pointer border transition-all ${
                    isSelected
                      ? 'bg-obsidian-700 border-red-500/60 shadow-lg shadow-red-950/30 ring-1 ring-red-500/40'
                      : isResolved
                      ? 'bg-obsidian-850/60 border-white/5 opacity-70 hover:opacity-100 hover:border-white/10'
                      : 'bg-obsidian-800/90 border-red-500/30 hover:border-red-500/50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          isResolved
                            ? 'bg-emerald-400'
                            : isAcknowledged
                            ? 'bg-amber-400'
                            : 'bg-red-500 animate-ping'
                        }`}
                      ></span>
                      <span className="font-bold text-sm text-white">
                        {alert.userName || 'Citizen Beacon'}
                      </span>
                      <span
                        className={`text-[10px] font-mono uppercase border px-1.5 py-0.5 rounded ${sourceBadge.cls}`}
                      >
                        {sourceBadge.label}
                      </span>
                    </div>
                    <Badge
                      variant={
                        isResolved
                          ? 'success'
                          : isAcknowledged
                          ? 'warning'
                          : 'danger'
                      }
                      size="sm"
                      pulse={alert.status === 'dispatched'}
                    >
                      {alert.status.toUpperCase()}
                    </Badge>
                  </div>

                  <p className="text-xs text-gray-300 mt-2 line-clamp-2">
                    {alert.isTest
                      ? 'System verification drill (isolated from operations).'
                      : alert.source === 'watchdog'
                      ? alert.escalationReason === 'lost_contact'
                        ? 'Automatic watchdog escalation: no phone update received for 12 minutes.'
                        : alert.escalationReason === 'overdue'
                        ? 'Automatic watchdog escalation: Safe Walk overdue 20+ minutes past ETA.'
                        : alert.escalationReason === 'checkin'
                        ? 'Automatic watchdog escalation: safety check-in timer missed.'
                        : 'Automatic watchdog escalation: safe walk route deviation unconfirmed after 60s.'
                      : alert.source === 'lockscreen_notification'
                      ? `SOS triggered via lock-screen notification at ${
                          isValidCoord(alert.latitude, alert.longitude)
                            ? `${Number(alert.latitude).toFixed(4)}, ${Number(alert.longitude).toFixed(4)}`
                            : 'unknown coordinates'
                        }.`
                      : `Emergency SOS triggered at coordinates ${
                          isValidCoord(alert.latitude, alert.longitude)
                            ? `${Number(alert.latitude).toFixed(4)}, ${Number(alert.longitude).toFixed(4)}`
                            : 'unknown coordinates'
                        }.`}
                  </p>

                  <div className="mt-3 flex items-center justify-between text-[11px] font-mono text-gray-400 pt-2 border-t border-white/5">
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3 text-gray-500" />
                      {alert.createdAt
                        ? formatSafeDate(alert.createdAt, {
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : 'Live'}
                    </span>
                    {alert.batteryPercentage != null && (
                      <span className="flex items-center gap-1 text-amber-400">
                        <Battery className="w-3 h-3" />
                        {alert.batteryPercentage}%
                      </span>
                    )}
                    {(() => {
                      const chunks = liveAudioChunksByAlert[String(alert.id)] || [];
                      const isStreamingNow = !alert.audioUrl && chunks.length > 0;
                      if (isStreamingNow) {
                        const lastChunk = chunks[chunks.length - 1];
                        const totalExpected = lastChunk.totalChunksExpected || 6;
                        return (
                          <span className="flex items-center gap-1 text-red-400 font-bold animate-pulse">
                            <Radio className="w-3 h-3" />
                            Live Audio ({lastChunk.seq}/{totalExpected})
                          </span>
                        );
                      }
                      if (alert.audioUrl) {
                        return (
                          <span className="flex items-center gap-1 text-indigo-400">
                            <Volume2 className="w-3 h-3" />
                            Audio Evidence
                          </span>
                        );
                      }
                      return null;
                    })()}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Selected Alert Details View (7 cols) */}
        <div className="lg:col-span-7">
          {selectedAlert ? (
            <div className="p-6 rounded-2xl bg-obsidian-850 border border-white/10 shadow-2xl space-y-6 max-h-[720px] overflow-y-auto custom-scrollbar">
              {/* Header Info */}
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono uppercase tracking-widest text-red-400 font-bold">
                      INCIDENT CASE #{selectedAlert.id}
                    </span>
                    <Badge
                      variant={
                        selectedAlert.status === 'resolved'
                          ? 'success'
                          : selectedAlert.status === 'acknowledged'
                          ? 'warning'
                          : 'danger'
                      }
                      pulse={selectedAlert.status === 'dispatched'}
                    >
                      {selectedAlert.status.toUpperCase()}
                    </Badge>
                    <Badge variant={getSourceBadge(selectedAlert.source, selectedAlert.isTest).variant}>
                      {getSourceBadge(selectedAlert.source, selectedAlert.isTest).label}
                    </Badge>
                  </div>
                  <h2 className="text-xl font-black text-white mt-1">
                    {selectedAlert.userName || 'Citizen Beacon'}
                  </h2>
                  {selectedAlert.userPhone && (
                    <p className="text-xs text-indigo-400 font-mono mt-0.5">
                      Phone Contact: {selectedAlert.userPhone}
                    </p>
                  )}
                  {selectedAlert.userEmail && (
                    <p className="text-xs text-gray-400 font-mono mt-0.5">
                      Email: {selectedAlert.userEmail}
                    </p>
                  )}
                  {selectedAlert.createdAt && (
                    <p className="text-xs text-gray-400 font-mono mt-1 flex items-center gap-1.5">
                      <Clock className="w-3 h-3 text-gray-500" />
                      <span>Triggered: {formatSafeDate(selectedAlert.createdAt)}</span>
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {canModifyAlertStatus(selectedAlert) ? (
                    <>
                      {selectedAlert.status === 'dispatched' && (
                        <button
                          disabled={updatingStatusId !== null}
                          onClick={() =>
                            handleUpdateStatus(selectedAlert.id, 'acknowledged')
                          }
                          className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs transition-colors shadow-lg disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <AlertCircle className="w-4 h-4" />
                          <span>{updatingStatusId === selectedAlert.id ? 'Updating...' : 'Acknowledge'}</span>
                        </button>
                      )}
                      {selectedAlert.status !== 'resolved' && (
                        <button
                          disabled={updatingStatusId !== null}
                          onClick={() =>
                            handleUpdateStatus(selectedAlert.id, 'resolved')
                          }
                          className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs transition-colors shadow-lg disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{updatingStatusId === selectedAlert.id ? 'Updating...' : 'Resolve'}</span>
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="text-[11px] font-mono text-gray-400 px-2.5 py-1.5 rounded-lg bg-obsidian-800 border border-white/10">
                      Other operator&apos;s drill
                    </span>
                  )}
                </div>
              </div>

              {/* Coordinates & Telemetry Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-4 rounded-xl bg-obsidian-800/80 border border-white/5 space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-gray-400 uppercase font-mono">
                    <MapPin className="w-3.5 h-3.5 text-indigo-400" />
                    <span>GPS Telemetry</span>
                  </div>
                  <div className="text-base font-mono font-bold text-white">
                    {isValidCoord(selectedAlert.latitude, selectedAlert.longitude)
                      ? `${Number(selectedAlert.latitude).toFixed(5)}, ${Number(selectedAlert.longitude).toFixed(5)}`
                      : 'N/A'}
                  </div>
                  {isValidCoord(selectedAlert.latitude, selectedAlert.longitude) ? (
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${Number(selectedAlert.latitude)},${Number(selectedAlert.longitude)}`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1 font-medium pt-1"
                    >
                      Open in External Maps <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : (
                    <span className="text-xs text-gray-500 font-mono block pt-1">
                      Coordinates unavailable
                    </span>
                  )}
                </div>

                <div className="p-4 rounded-xl bg-obsidian-800/80 border border-white/5 space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-gray-400 uppercase font-mono">
                    <Battery className="w-3.5 h-3.5 text-amber-400" />
                    <span>Device Battery Level</span>
                  </div>
                  <div className="text-base font-mono font-bold text-amber-400">
                    {selectedAlert.batteryPercentage != null
                      ? `${selectedAlert.batteryPercentage}% Remaining`
                      : 'N/A'}
                  </div>
                  <div className="text-xs text-gray-400">
                    Transmitted via SAFORA Safety Guard
                  </div>
                </div>
              </div>

              {/* Incident Details Card */}
              <div className="p-4 rounded-xl bg-obsidian-800/60 border border-white/5 space-y-2">
                <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-gray-400 font-semibold">
                  <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
                  <span>Incident Telemetry Details</span>
                </div>
                <p className="text-sm text-gray-200 leading-relaxed font-sans">
                  {selectedAlert.isTest
                    ? 'This is a verified test drill dispatched for operations team response training.'
                    : `Emergency signal dispatched by ${selectedAlert.userId != null ? `user #${selectedAlert.userId}` : 'a deleted account'}. Source: ${(selectedAlert.source || 'user').toUpperCase()}. Accuracy: ${selectedAlert.accuracy != null ? `±${selectedAlert.accuracy}m` : 'N/A'}. Journey ID: ${selectedAlert.journeyId || 'None (Direct SOS)'}.`}
                </p>
              </div>

              {/* TRK-11 Escalation Ladder & Delivery Status Card */}
              <div className="p-4 rounded-xl bg-obsidian-800/60 border border-white/5 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-gray-400 font-semibold">
                    <Radio className="w-3.5 h-3.5 text-indigo-400" />
                    <span>Escalation Ladder &amp; Deliveries</span>
                  </div>
                  {deliveryStatus?.escalationState && (
                    <div className="flex items-center gap-2">
                      <Badge variant="info" size="sm">
                        TIER {deliveryStatus.escalationState.currentTier}
                      </Badge>
                      {deliveryStatus.escalationState.ackedAt && (
                        <Badge variant="success" size="sm">
                          ACKED BY {deliveryStatus.escalationState.ackedByName || 'GUARDIAN'}
                        </Badge>
                      )}
                      {deliveryStatus.escalationState.allClearSentAt && (
                        <Badge variant="neutral" size="sm">
                          ALL-CLEAR SENT
                        </Badge>
                      )}
                    </div>
                  )}
                </div>

                {loadingDeliveries ? (
                  <p className="text-xs font-mono text-gray-500">
                    Loading delivery ledger...
                  </p>
                ) : deliveriesError ? (
                  <p className="text-xs font-mono text-red-400">
                    {deliveriesError}
                  </p>
                ) : !deliveryStatus || deliveryStatus.deliveries.length === 0 ? (
                  <p className="text-xs text-gray-500 font-mono">
                    No guardian delivery records yet (no verified guardians linked at trigger time or legacy alert).
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {deliveryStatus.deliveries.map((d) => (
                      <div
                        key={`del-${d.id}`}
                        className="px-3 py-2 rounded-lg bg-obsidian-900/70 border border-white/5 text-xs font-mono space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="px-1.5 py-0.5 rounded bg-indigo-950/70 border border-indigo-500/30 text-indigo-300 text-[10px]">
                              T{d.tier}
                            </span>
                            <span className="text-white truncate">
                              {d.contactName || (d.contactId ? `Contact #${d.contactId}` : 'Guardian')}
                            </span>
                            <span className="text-gray-500 uppercase text-[10px]">
                              {d.channel}
                            </span>
                          </div>
                          <Badge
                            size="sm"
                            variant={
                              d.status === 'acked' || d.status === 'delivered'
                                ? 'success'
                                : d.status === 'failed'
                                ? 'danger'
                                : 'warning'
                            }
                          >
                            {d.status.toUpperCase()}
                          </Badge>
                        </div>
                        {d.status === 'failed' && d.error && (
                          <p className="text-[10px] text-red-400 truncate">
                            Error: {d.error}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* MED-1: Audited Emergency Medical Card (active non-drill SOS only) */}
              {!selectedAlert.isTest && selectedAlert.status !== 'resolved' && selectedAlert.userId != null && (
                <div className="p-3 rounded-xl bg-obsidian-900/70 border border-sky-500/20 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-sky-300 font-semibold">
                      Emergency Medical Card (Audit-Logged)
                    </span>
                    <button
                      type="button"
                      disabled={Boolean(
                        medicalCardState?.loading &&
                          String(medicalCardState.alertId) === String(selectedAlert.id),
                      )}
                      onClick={() => {
                        const targetId = selectedAlert.id;
                        const confirmed = window.confirm(
                          'Viewing this encrypted medical card will be permanently recorded with your staff ID and timestamp in the audit log. Continue?',
                        );
                        if (!confirmed) return;
                        setMedicalCardState({
                          alertId: targetId,
                          loading: true,
                          error: null,
                          card: null,
                          loaded: false,
                        });
                        sosService
                          .getSosMedicalCard(targetId)
                          .then((res) => {
                            if (String(selectedAlertIdRef.current) !== String(targetId)) return;
                            setMedicalCardState({
                              alertId: targetId,
                              loading: false,
                              error: null,
                              card: res.card,
                              loaded: true,
                            });
                          })
                          .catch((err: any) => {
                            if (String(selectedAlertIdRef.current) !== String(targetId)) return;
                            setMedicalCardState({
                              alertId: targetId,
                              loading: false,
                              error:
                                err?.response?.data?.message ||
                                'Unable to load medical card.',
                              card: null,
                              loaded: false,
                            });
                          });
                      }}
                      className="px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-500/40 text-sky-300 hover:bg-sky-500/25 disabled:opacity-50 text-[11px] font-mono font-bold transition-colors"
                    >
                      {medicalCardState?.loading &&
                      String(medicalCardState.alertId) === String(selectedAlert.id)
                        ? 'Loading...'
                        : 'View Card'}
                    </button>
                  </div>
                  {medicalCardState &&
                    String(medicalCardState.alertId) === String(selectedAlert.id) && (
                      <div className="text-xs font-mono space-y-1 pt-1 border-t border-white/5">
                        {medicalCardState.loading ? (
                          <p className="text-gray-400">Decrypting &amp; logging access...</p>
                        ) : medicalCardState.error ? (
                          <p className="text-red-400">{medicalCardState.error}</p>
                        ) : !medicalCardState.card ? (
                          <p className="text-gray-400">
                            No encrypted medical card configured by this user.
                          </p>
                        ) : (
                          <div className="text-gray-200 space-y-0.5">
                            {medicalCardState.card.bloodGroup && (
                              <p><span className="text-gray-400">Blood:</span> {medicalCardState.card.bloodGroup}</p>
                            )}
                            {medicalCardState.card.allergies && (
                              <p><span className="text-gray-400">Allergies:</span> {medicalCardState.card.allergies}</p>
                            )}
                            {medicalCardState.card.conditions && (
                              <p><span className="text-gray-400">Conditions:</span> {medicalCardState.card.conditions}</p>
                            )}
                            {medicalCardState.card.medications && (
                              <p><span className="text-gray-400">Medications:</span> {medicalCardState.card.medications}</p>
                            )}
                            {medicalCardState.card.notes && (
                              <p><span className="text-gray-400">Notes:</span> {medicalCardState.card.notes}</p>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                </div>
              )}

              {/* ADM-1 & ADM-4: Dispatch Operations Panel (operational non-drill alerts only) */}
              {!selectedAlert.isTest && (
                <div className="p-4 rounded-xl bg-obsidian-800/70 border border-indigo-500/20 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-indigo-300 font-semibold">
                      <ShieldAlert className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Dispatch Operations Panel</span>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {selectedAlert.assignedResponderName && (
                        <Badge variant="info" size="sm">
                          ASSIGNED: {selectedAlert.assignedResponderName}
                        </Badge>
                      )}
                      {selectedAlert.isFalseAlarm && (
                        <Badge variant="warning" size="sm">
                          FALSE ALARM
                        </Badge>
                      )}
                    </div>
                  </div>

                  {/* Assign Responder */}
                  <form onSubmit={handleAssignResponder} className="space-y-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-mono text-gray-400 uppercase">
                      <UserPlus className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Assign Responder</span>
                      {selectedAlert.status === 'resolved' && (
                        <span className="text-gray-500 normal-case ml-1">(disabled on resolved alert)</span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <input
                        type="text"
                        required
                        minLength={2}
                        disabled={selectedAlert.status === 'resolved' || opsSubmitting === 'assign'}
                        value={responderName}
                        onChange={(e) => setResponderName(e.target.value)}
                        placeholder="Responder name"
                        className="sm:col-span-5 px-3 py-1.5 rounded-lg bg-obsidian-900 border border-white/10 focus:border-indigo-500 text-xs text-white outline-none disabled:opacity-50"
                      />
                      <input
                        type="text"
                        required
                        disabled={selectedAlert.status === 'resolved' || opsSubmitting === 'assign'}
                        value={responderPhone}
                        onChange={(e) => setResponderPhone(e.target.value)}
                        placeholder="+91 9876543210"
                        className="sm:col-span-4 px-3 py-1.5 rounded-lg bg-obsidian-900 border border-white/10 focus:border-indigo-500 text-xs text-white font-mono outline-none disabled:opacity-50"
                      />
                      <button
                        type="submit"
                        disabled={selectedAlert.status === 'resolved' || opsSubmitting === 'assign'}
                        className="sm:col-span-3 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {opsSubmitting === 'assign' ? 'Saving...' : 'Assign'}
                      </button>
                    </div>
                  </form>

                  {/* Dispatch Note Composer */}
                  <form onSubmit={handleAddNote} className="space-y-2 pt-2 border-t border-white/5">
                    <div className="flex items-center gap-1.5 text-[11px] font-mono text-gray-400 uppercase">
                      <MessageSquarePlus className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Dispatch Note</span>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        required
                        maxLength={1000}
                        disabled={opsSubmitting === 'note'}
                        value={dispatchNote}
                        onChange={(e) => setDispatchNote(e.target.value)}
                        placeholder="Log operational update, patrol ETA, or dispatch directive..."
                        className="flex-1 px-3 py-1.5 rounded-lg bg-obsidian-900 border border-white/10 focus:border-emerald-500 text-xs text-white outline-none disabled:opacity-50"
                      />
                      <button
                        type="submit"
                        disabled={opsSubmitting === 'note' || !dispatchNote.trim()}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600/80 hover:bg-emerald-600 text-white text-xs font-semibold transition-colors disabled:opacity-40 shrink-0"
                      >
                        {opsSubmitting === 'note' ? 'Posting...' : 'Add Note'}
                      </button>
                    </div>
                  </form>

                  {/* Callback Logger */}
                  <form onSubmit={handleLogCallback} className="space-y-2 pt-2 border-t border-white/5">
                    <div className="flex items-center gap-1.5 text-[11px] font-mono text-gray-400 uppercase">
                      <PhoneCall className="w-3.5 h-3.5 text-amber-400" />
                      <span>Callback Logger</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <select
                        value={callbackOutcome}
                        onChange={(e) => setCallbackOutcome(e.target.value as SosCallbackOutcome)}
                        disabled={opsSubmitting === 'callback'}
                        className="sm:col-span-4 px-2.5 py-1.5 rounded-lg bg-obsidian-900 border border-white/10 text-xs text-white font-mono outline-none"
                      >
                        <option value="answered">Answered</option>
                        <option value="no_answer">No Answer</option>
                        <option value="busy">Busy</option>
                        <option value="unreachable">Unreachable</option>
                      </select>
                      <input
                        type="text"
                        maxLength={500}
                        disabled={opsSubmitting === 'callback'}
                        value={callbackNote}
                        onChange={(e) => setCallbackNote(e.target.value)}
                        placeholder="Optional callback note..."
                        className="sm:col-span-5 px-3 py-1.5 rounded-lg bg-obsidian-900 border border-white/10 focus:border-amber-500 text-xs text-white outline-none"
                      />
                      <button
                        type="submit"
                        disabled={opsSubmitting === 'callback'}
                        className="sm:col-span-3 px-3 py-1.5 rounded-lg bg-amber-600/80 hover:bg-amber-600 text-white text-xs font-semibold transition-colors disabled:opacity-40"
                      >
                        {opsSubmitting === 'callback' ? 'Logging...' : 'Log Call'}
                      </button>
                    </div>
                  </form>

                  {/* False Alarm & Evidence Packet */}
                  <div className="pt-3 border-t border-white/5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <input
                        type="text"
                        maxLength={500}
                        disabled={selectedAlert.isFalseAlarm || opsSubmitting === 'false_alarm'}
                        value={falseAlarmReason}
                        onChange={(e) => setFalseAlarmReason(e.target.value)}
                        placeholder="Optional reason for false alarm (min 3 chars)..."
                        className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-obsidian-900 border border-white/10 text-xs text-white outline-none disabled:opacity-40"
                      />
                      <button
                        type="button"
                        onClick={handleMarkFalseAlarm}
                        disabled={Boolean(selectedAlert.isFalseAlarm) || opsSubmitting === 'false_alarm'}
                        className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600/20 hover:bg-red-600/35 border border-red-500/40 text-red-300 text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                      >
                        <Flag className="w-3.5 h-3.5" />
                        <span>
                          {selectedAlert.isFalseAlarm
                            ? 'Marked False Alarm'
                            : opsSubmitting === 'false_alarm'
                            ? 'Marking...'
                            : 'Mark False Alarm'}
                        </span>
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleDownloadEvidence('json')}
                          disabled={evidenceDownloading !== null}
                          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-obsidian-900 hover:bg-obsidian-700 border border-white/15 text-indigo-300 text-[11px] font-mono font-semibold transition-colors disabled:opacity-50"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                          <span>{evidenceDownloading === 'json' ? 'Exporting...' : 'Download JSON'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadEvidence('pdf')}
                          disabled={evidenceDownloading !== null}
                          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-obsidian-900 hover:bg-obsidian-700 border border-white/15 text-cyan-300 text-[11px] font-mono font-semibold transition-colors disabled:opacity-50"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                          <span>{evidenceDownloading === 'pdf' ? 'Exporting...' : 'Download PDF'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadCapXml}
                          disabled={evidenceDownloading !== null}
                          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-obsidian-900 hover:bg-obsidian-700 border border-white/15 text-amber-300 text-[11px] font-mono font-semibold transition-colors disabled:opacity-50"
                          title="Manual OASIS CAP 1.2 XML export (not connected to live 112 ERSS)"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                          <span>{evidenceDownloading === 'cap' ? 'Exporting...' : 'CAP XML'}</span>
                        </button>
                      </div>
                      <span className="text-[10px] font-mono text-gray-500">
                        Not certified evidence &bull; Exports are audit-logged
                      </span>
                    </div>
                  </div>

                  {/* Live Chronological Timeline */}
                  <div className="pt-3 border-t border-white/5 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-[11px] font-mono text-gray-400 uppercase font-semibold">
                        <History className="w-3.5 h-3.5 text-indigo-400" />
                        <span>Chronological Dispatch Timeline ({timeline.length})</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => fetchTimelineForAlert(selectedAlert.id)}
                        disabled={loadingTimeline}
                        className="text-[10px] font-mono text-indigo-400 hover:text-indigo-300 disabled:opacity-50"
                      >
                        {loadingTimeline ? 'Refreshing...' : 'Refresh'}
                      </button>
                    </div>

                    {timelineError ? (
                      <p className="text-xs font-mono text-red-400">{timelineError}</p>
                    ) : loadingTimeline && timeline.length === 0 ? (
                      <p className="text-xs font-mono text-gray-500">Loading timeline events...</p>
                    ) : timeline.length === 0 ? (
                      <p className="text-xs font-mono text-gray-500">
                        No dispatch timeline events logged yet.
                      </p>
                    ) : (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                        {timeline.map((ev) => (
                          <div
                            key={`tl-${ev.id}`}
                            className="p-2.5 rounded-lg bg-obsidian-900/80 border border-white/5 text-xs font-mono flex flex-col gap-0.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <Badge
                                  size="sm"
                                  variant={
                                    ev.eventType === 'false_alarm'
                                      ? 'warning'
                                      : ev.eventType === 'assigned'
                                      ? 'info'
                                      : ev.eventType === 'callback_attempt'
                                      ? 'neutral'
                                      : 'success'
                                  }
                                >
                                  {ev.eventType.replace(/_/g, ' ').toUpperCase()}
                                </Badge>
                                <span className="text-gray-300 truncate">
                                  {ev.actorName || 'System'}
                                </span>
                              </div>
                              <span className="text-[10px] text-gray-500 shrink-0">
                                {formatSafeDate(ev.createdAt)}
                              </span>
                            </div>
                            {ev.note && (
                              <p className="text-gray-200 font-sans text-xs pl-0.5">
                                {ev.note}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Ambient Audio Evidence (Live Streaming Slices or Final Master Recording) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono uppercase tracking-wider text-gray-400 font-semibold flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5 text-red-400" />
                    Ambient Audio Evidence
                  </span>

                  {(() => {
                    const alertChunks = liveAudioChunksByAlert[String(selectedAlert.id)] || [];
                    const isStreaming = !selectedAlert.audioUrl && (
                      (latestLiveAudioChunk && String(latestLiveAudioChunk.alertId) === String(selectedAlert.id)) ||
                      alertChunks.length > 0
                    );
                    const currentSeq = alertChunks.length > 0
                      ? alertChunks[alertChunks.length - 1].seq
                      : (latestLiveAudioChunk?.seq || 1);
                    const totalExpected = alertChunks.length > 0
                      ? alertChunks[alertChunks.length - 1].totalChunksExpected || 6
                      : latestLiveAudioChunk?.totalChunksExpected || 6;

                    if (isStreaming) {
                      return (
                        <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-red-950/80 border border-red-500/50 text-[11px] font-bold text-red-200 shadow-md">
                          <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
                          LIVE STREAMING CHUNK #{currentSeq}/{totalExpected}
                        </span>
                      );
                    }
                    if (selectedAlert.audioUrl) {
                      return (
                        <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-950/60 border border-emerald-500/40 text-[10px] font-mono text-emerald-300 font-bold">
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                          30s Master Archival Complete
                        </span>
                      );
                    }
                    return null;
                  })()}
                </div>

                {/* Live 5-Second Slices Player (Visible during real-time emergency) */}
                {(() => {
                  const alertChunks = liveAudioChunksByAlert[String(selectedAlert.id)] || [];
                  const isLiveStreamActive = !selectedAlert.audioUrl && (
                    (latestLiveAudioChunk && String(latestLiveAudioChunk.alertId) === String(selectedAlert.id)) ||
                    alertChunks.length > 0
                  );

                  if (!isLiveStreamActive && !selectedAlert.audioUrl) {
                    return (
                      <AudioPlayer
                        audioUrl={undefined}
                        title={`SOS Ambient Recording — ${selectedAlert.userName || 'Citizen'}`}
                      />
                    );
                  }

                  if (isLiveStreamActive && !selectedAlert.audioUrl) {
                    const expectedTotalChunks =
                      alertChunks.length > 0
                        ? alertChunks[alertChunks.length - 1].totalChunksExpected || 6
                        : 6;
                    const expectedDurationSec = alertChunks.reduce(
                      (max, c) => {
                        const d = Number(c.durationSec);
                        const total = Number(c.totalChunksExpected);
                        return Number.isFinite(d) && d > 0 && Number.isFinite(total) && total > 0
                          ? Math.max(max, d * total)
                          : max;
                      },
                      expectedTotalChunks * 5
                    );
                    const totalBufferedRaw = alertChunks.reduce(
                      (sum, c) => sum + (Number.isFinite(Number(c.durationSec)) && Number(c.durationSec) > 0 ? Number(c.durationSec) : 5),
                      0
                    );
                    const bufferedSec = Math.min(expectedDurationSec, Math.round(totalBufferedRaw));
                    const progressPercent =
                      expectedDurationSec > 0
                        ? Math.min(100, Math.round((bufferedSec / expectedDurationSec) * 100))
                        : 0;

                    return (
                      <div className="p-4 rounded-xl bg-red-950/30 border border-red-500/30 space-y-3 shadow-xl">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <Volume2 className="w-4 h-4 text-red-400 animate-pulse" />
                            <span className="text-xs font-bold text-red-200">
                              Real-Time 5s Ambient Audio Streaming
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setSliceMuted((prev) => !prev)}
                              className="px-2 py-1 rounded-lg bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-[10px] font-mono text-gray-300"
                              title={sliceMuted ? 'Unmute live slices' : 'Mute live slices'}
                            >
                              {sliceMuted ? 'Muted' : `${Math.round(sliceVolume * 100)}%`}
                            </button>
                            <input
                              type="range"
                              min="0"
                              max="1"
                              step="0.05"
                              value={sliceMuted ? 0 : sliceVolume}
                              onChange={(e) => {
                                const v = parseFloat(e.target.value);
                                setSliceVolume(v);
                                setSliceMuted(v === 0);
                              }}
                              aria-label="Live audio slice volume"
                              className="w-16 accent-red-500"
                            />
                            <button
                              onClick={() => {
                                unlockAudio();
                                stopLiveAudioPlayback();
                                if (playingChunkSeq !== null) {
                                  stopSliceAudio();
                                } else if (alertChunks.length > 0) {
                                  playChunk(alertChunks[0], true, selectedAlert.id);
                                }
                              }}
                              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-white text-[11px] font-bold transition-all shadow-md active:scale-95 ${
                                playingChunkSeq !== null
                                  ? 'bg-amber-600 hover:bg-amber-500'
                                  : 'bg-red-600 hover:bg-red-500'
                              }`}
                            >
                              {playingChunkSeq !== null ? (
                                <>
                                  <Pause className="w-3.5 h-3.5" />
                                  <span>Pause Feed (Slice #{playingChunkSeq})</span>
                                </>
                              ) : (
                                <>
                                  <Volume2 className="w-3.5 h-3.5" />
                                  <span>Listen Live Feed ({alertChunks.length} slices)</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>

                        {/* Real-time buffer bar */}
                        <div className="space-y-1">
                          <div className="flex justify-between text-[10px] font-mono text-red-300">
                            <span>Live Ingested Buffer: {bufferedSec}s / {expectedDurationSec}s</span>
                            <span>{progressPercent}% Complete</span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-black/50 overflow-hidden border border-white/5">
                            <div
                              className="h-full bg-gradient-to-r from-red-600 to-amber-500 transition-all duration-500"
                              style={{ width: `${progressPercent}%` }}
                            />
                          </div>
                        </div>

                        {/* Interactive Slices Pills: Allows Dispatcher to play each 5-second slice individually */}
                        {alertChunks.length > 0 && (
                          <div className="pt-1">
                            <div className="text-[10px] font-mono text-gray-400 mb-1.5 uppercase tracking-wider">
                              Received 5s Audio Slices (Click to listen):
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {(() => {
                                const isZeroBasedSeq = alertChunks.some((c) => c.seq === 0);
                                return alertChunks.map((chunk) => {
                                  const isCurrentlyPlaying = playingChunkSeq === chunk.seq;
                                  const startSec = isZeroBasedSeq
                                    ? chunk.seq * 5
                                    : Math.max(0, (chunk.seq - 1) * 5);
                                  const endSec = isZeroBasedSeq
                                    ? (chunk.seq + 1) * 5
                                    : Math.max(5, chunk.seq * 5);
                                  return (
                                    <button
                                      key={chunk.seq}
                                      onClick={() => playChunk(chunk, false, selectedAlert.id)}
                                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono font-semibold transition-all border ${
                                        isCurrentlyPlaying
                                          ? 'bg-red-600 text-white border-red-400 shadow-md animate-pulse'
                                          : 'bg-obsidian-800 hover:bg-obsidian-700 text-red-200 border-red-500/20'
                                      }`}
                                    >
                                      {isCurrentlyPlaying ? (
                                        <Pause className="w-3 h-3 text-white" />
                                      ) : (
                                        <Play className="w-3 h-3 text-red-400" />
                                      )}
                                      <span>
                                        Slice #{chunk.seq} ({startSec}-{endSec}s)
                                      </span>
                                    </button>
                                  );
                                });
                              })()}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  }

                  return (
                    <AudioPlayer
                      key={`${selectedAlert.id}:${selectedAlert.audioUrl || ''}`}
                      audioUrl={selectedAlert.audioUrl || undefined}
                      title={`SOS Ambient Recording — ${selectedAlert.userName || 'Citizen'}`}
                    />
                  );
                })()}
              </div>
            </div>
          ) : (
            <div className="h-full flex items-center justify-center p-12 rounded-2xl bg-obsidian-850/50 border border-white/5 text-center text-gray-400">
              Select an alert from the queue to view telemetry and listen to audio evidence.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
