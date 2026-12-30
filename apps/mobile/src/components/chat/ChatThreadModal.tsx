import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Modal,
  PermissionsAndroid,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChatMessage, ChatThread, ChatThreadKind } from '@safora/shared-types';
import { useTheme } from '../../theme/ThemeContext';
import { useAuthStore } from '../../store/authStore';
import { Feather, Ionicons } from '../common/Icon';
import {
  ChatService,
  generateClientUuid,
  validateChatMediaAsset,
} from '../../services/chatService';
import { matchesDuressCodeword } from '../../services/duressCodewordService';
import { SosService } from '../../services/sosService';
import { AudioRecorderService } from '../../services/audioRecorderService';
import { guardianSosService } from '../../services/guardianSosService';
import { getCurrentCoordinates } from '../../services/locationService';
import {
  joinChatThreadRoom,
  leaveChatThreadRoom,
  onChatDeleted,
  onChatMessage,
  onChatRead,
} from '../../services/socketService';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';

const QUICK_REPLIES = [
  'On my way',
  'Call me',
  'Share ETA',
  "I'm safe",
  'Need help',
];

const MAX_VOICE_DURATION_SEC = 120;

function getNitroSound(): any | null {
  try {
    const mod = require('react-native-nitro-sound');
    return mod?.Sound || mod?.default || null;
  } catch {
    return null;
  }
}

function formatSeconds(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatDateLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  if (sameDay(d, now)) return 'Today';
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (sameDay(d, yest)) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

function isSameCalendarDay(aIso: string, bIso: string): boolean {
  const a = new Date(aIso);
  const b = new Date(bIso);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return false;
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

interface ChatThreadModalProps {
  visible: boolean;
  threadId?: string;
  kind: ChatThreadKind;
  refId?: number;
  peerUserId?: number;
  title: string;
  onClose: () => void;
}

export const ChatThreadModal: React.FC<ChatThreadModalProps> = ({
  visible,
  threadId,
  kind,
  refId,
  peerUserId,
  title,
  onClose,
}) => {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const { user } = useAuthStore();
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [clockTick, setClockTick] = useState(0);
  const [pendingOfflineClientIds, setPendingOfflineClientIds] = useState<Set<string>>(() => new Set());
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [playingMessageId, setPlayingMessageId] = useState<number | null>(null);
  const [isPreviewingVoice, setIsPreviewingVoice] = useState(false);
  const [pendingMedia, setPendingMedia] = useState<{
    uri: string;
    mimeType: string;
    fileName?: string;
    bytes: number;
    seconds?: number;
  } | null>(null);
  const [failedMedia, setFailedMedia] = useState<{
    uri: string;
    mimeType: string;
    fileName?: string;
    bytes: number;
    seconds?: number;
    error: string;
  } | null>(null);
  const listRef = useRef<FlatList<ChatMessage> | null>(null);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordingStartMsRef = useRef<number>(0);
  const isStoppingVoiceRef = useRef<boolean>(false);
  const isChatRecordingRef = useRef<boolean>(false);
  const sendingMediaRef = useRef<boolean>(false);
  const codewordSosCooldownRef = useRef<number>(0);
  const isMountedRef = useRef<boolean>(true);
  const activeThreadRef = useRef<ChatThread | null>(null);
  activeThreadRef.current = thread;

  const scheduleScrollToEnd = (delay = 60) => {
    if (scrollTimerRef.current) {
      clearTimeout(scrollTimerRef.current);
    }
    scrollTimerRef.current = setTimeout(() => {
      scrollTimerRef.current = null;
      listRef.current?.scrollToEnd({ animated: true });
    }, delay);
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
    };
  }, []);

  // Open thread, fetch history, flush offline queue, and attach live Socket.IO room
  useEffect(() => {
    if (!visible) {
      setInput('');
      setFailedMedia(null);
      setPendingMedia(null);
      setIsPreviewingVoice(false);
      setPendingOfflineClientIds(new Set());
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
      return;
    }
    let cancelled = false;
    let activeThreadId: string | null = null;
    setLoading(true);
    setErrorMsg(null);
    setMessages([]);
    setThread(null);
    setInput('');
    setFailedMedia(null);
    setPendingMedia(null);
    setIsPreviewingVoice(false);

    ChatService.flushOfflineQueue().catch(() => {});

    const openPromise: Promise<ChatThread> =
      threadId && !peerUserId && !refId
        ? Promise.resolve({
            id: threadId,
            kind,
            createdAt: new Date().toISOString(),
            isMuted: false,
            closedAt: null,
          })
        : ChatService.openThread({ kind, refId, peerUserId });

    openPromise
      .then(async t => {
        if (cancelled) return;
        activeThreadId = t.id;
        setThread(t);
        joinChatThreadRoom(t.id);
        const list = await ChatService.getMessages(t.id);
        if (cancelled) return;
        const loadedClientIds = new Set(
          list.map(m => m.clientId).filter((id): id is string => Boolean(id)),
        );
        if (loadedClientIds.size > 0) {
          setPendingOfflineClientIds(prev => {
            if (prev.size === 0) return prev;
            const next = new Set(prev);
            let changed = false;
            for (const cid of loadedClientIds) {
              if (next.delete(cid)) changed = true;
            }
            return changed ? next : prev;
          });
        }
        setMessages(prev => {
          const merged = [...list];
          for (const live of prev) {
            if (
              !merged.some(
                m =>
                  m.id === live.id ||
                  (live.clientId && m.clientId === live.clientId),
              )
            ) {
              merged.push(live);
            }
          }
          return merged;
        });
        ChatService.markRead(t.id);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setErrorMsg(
            err?.response?.data?.message ||
              'Unable to open this chat thread right now.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    const unsubMsg = onChatMessage(payload => {
      if (!activeThreadId || payload.threadId !== activeThreadId) return;
      const incoming = payload.message as ChatMessage;
      if (!incoming) return;
      setMessages(prev => {
        if (prev.some(m => m.id === incoming.id)) return prev;
        if (incoming.clientId) {
          const placeholderIdx = prev.findIndex(
            m => m.clientId === incoming.clientId && m.id <= 0,
          );
          if (placeholderIdx !== -1) {
            const next = [...prev];
            next[placeholderIdx] = incoming;
            return next;
          }
          if (prev.some(m => m.clientId === incoming.clientId)) return prev;
        }
        return [...prev, incoming];
      });
      if (incoming.clientId) {
        setPendingOfflineClientIds(prev => {
          if (!prev.has(incoming.clientId)) return prev;
          const next = new Set(prev);
          next.delete(incoming.clientId);
          return next;
        });
      }
      if (user?.id != null && String(incoming.senderId) !== String(user.id)) {
        ChatService.markRead(activeThreadId);
      }
      scheduleScrollToEnd(60);
    });

    const unsubRead = onChatRead(payload => {
      if (!activeThreadId || payload.threadId !== activeThreadId) return;
      if (user?.id != null && String(payload.readerId) !== String(user.id)) {
        setMessages(prev =>
          prev.map(m =>
            String(m.senderId) === String(user.id) && !m.readAt
              ? { ...m, readAt: payload.readAt }
              : m,
          ),
        );
      }
    });

    const unsubDel = onChatDeleted(payload => {
      if (!activeThreadId || payload.threadId !== activeThreadId) return;
      setMessages(prev =>
        prev.map(m =>
          m.id === payload.messageId
            ? { ...m, body: '[Message deleted]', deletedAt: new Date().toISOString(), mediaUrl: null }
            : m,
        ),
      );
    });

    // Re-evaluate closedAt once per minute while modal stays open
    const timer = setInterval(() => setClockTick(x => x + 1), 60_000);

    return () => {
      cancelled = true;
      clearInterval(timer);
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
      unsubMsg();
      unsubRead();
      unsubDel();
      if (activeThreadId) leaveChatThreadRoom(activeThreadId);
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      const sound = getNitroSound();
      if (sound) {
        if (isChatRecordingRef.current) {
          isChatRecordingRef.current = false;
          try {
            sound.stopRecorder?.().catch?.(() => {});
          } catch {}
        }
        if (!guardianSosService.getState().isMasterPlaying) {
          try {
            sound.stopPlayer?.().catch?.(() => {});
          } catch {}
          try {
            sound.removePlayBackListener?.();
          } catch {}
        }
      }
      setIsRecordingVoice(false);
      setRecordingSeconds(0);
      setPlayingMessageId(null);
      setIsPreviewingVoice(false);
      setPendingMedia(null);
      setInput('');
      setFailedMedia(null);
    };
  }, [visible, threadId, kind, refId, peerUserId, user?.id, retryTick]);

  const triggerSilentCodewordSos = async () => {
    // CHT-4: ZERO visible confirmation, countdown, toast, vibration, or alert.
    const now = Date.now();
    if (now - codewordSosCooldownRef.current < 15000) {
      return;
    }
    codewordSosCooldownRef.current = now;
    let startedAudioHere = false;
    try {
      // Start silent 30s ambient audio immediately while app is in foreground
      // ONLY if RECORD_AUDIO is already granted (never pop up a permission dialog!).
      const hasMic = await AudioRecorderService.isPermissionGranted().catch(
        () => false,
      );
      if (hasMic && !AudioRecorderService.isCurrentlyRecording()) {
        startedAudioHere = await AudioRecorderService.startRecording(
          'sos_emergency',
          30,
        ).catch(() => false);
      }

      let lat: number | null = null;
      let lng: number | null = null;
      let accuracy: number | undefined;

      const coords = await getCurrentCoordinates({ skipGeocode: true }).catch(
        () => null,
      );
      if (
        coords &&
        Number.isFinite(coords.latitude) &&
        Number.isFinite(coords.longitude) &&
        (coords.latitude !== 0 || coords.longitude !== 0)
      ) {
        lat = coords.latitude;
        lng = coords.longitude;
        accuracy = coords.accuracy;
      } else {
        // Fall back to last-known cached location, then (0, 0) as last resort so distress alert is never dropped
        try {
          const cachedRaw = await AsyncStorage.getItem(
            '@safora_last_known_location',
          );
          if (cachedRaw) {
            const parsed = JSON.parse(cachedRaw);
            if (
              parsed &&
              Number.isFinite(parsed.latitude) &&
              Number.isFinite(parsed.longitude) &&
              (parsed.latitude !== 0 || parsed.longitude !== 0)
            ) {
              lat = parsed.latitude;
              lng = parsed.longitude;
              accuracy = parsed.accuracy;
            }
          }
        } catch {}
      }

      const sosResult = await SosService.triggerSOS({
        latitude: lat ?? 0,
        longitude: lng ?? 0,
        accuracy,
      });

      const realAlertId = sosResult?.alert?.id;
      if (startedAudioHere && realAlertId != null) {
        AudioRecorderService.setAlertId(realAlertId);
      } else if (startedAudioHere && realAlertId == null) {
        await AudioRecorderService.stopSilent().catch(() => {});
      }
    } catch {
      if (startedAudioHere) {
        await AudioRecorderService.stopSilent().catch(() => {});
      }
      // Silently ignore so screen appearance never betrays the user
    }
  };

  const handleSend = async (
    overrideText?: string,
    msgKind: 'text' | 'quick' = 'text',
  ) => {
    const text = (overrideText ?? input).trim();
    if (!text || !thread || sending) return;

    // Guard against double-tap BEFORE any async codeword/network call
    const targetThreadId = thread.id;
    setSending(true);
    const clientId = generateClientUuid();
    if (!overrideText) setInput('');

    try {
      // CHT-4: Check on-device duress codeword BEFORE sending — render local-only decoy bubble
      const isDuress = await matchesDuressCodeword(text);
      if (isDuress) {
        const decoyMsg: ChatMessage = {
          id: -Date.now(),
          threadId: targetThreadId,
          senderId: user?.id != null ? Number(user.id) : null,
          senderName: user?.name || null,
          clientId,
          kind: 'text',
          body: text,
          createdAt: new Date().toISOString(),
        };
        if (
          isMountedRef.current &&
          activeThreadRef.current?.id === targetThreadId
        ) {
          setMessages(prev => [...prev, decoyMsg]);
          scheduleScrollToEnd(60);
        }
        triggerSilentCodewordSos();
        return;
      }

      const sent = await ChatService.sendMessage({
        threadId: targetThreadId,
        body: text,
        kind: msgKind,
        clientId,
      });
      if (
        isMountedRef.current &&
        activeThreadRef.current?.id === targetThreadId
      ) {
        setMessages(prev => {
          if (prev.some(m => m.id === sent.id)) return prev;
          if (sent.clientId) {
            const placeholderIdx = prev.findIndex(
              m => m.clientId === sent.clientId && m.id <= 0,
            );
            if (placeholderIdx !== -1) {
              const next = [...prev];
              next[placeholderIdx] = sent;
              return next;
            }
            if (prev.some(m => m.clientId === sent.clientId)) return prev;
          }
          return [...prev, sent];
        });
        scheduleScrollToEnd(80);
      }
    } catch (err: any) {
      const status = err?.response?.status;
      if (!status || status >= 500) {
        const createdAt = new Date().toISOString();
        await ChatService.enqueueOffline({
          threadId: targetThreadId,
          clientId,
          kind: msgKind,
          body: text,
          createdAt,
        });
        const pendingMsg: ChatMessage = {
          id: -Date.now(),
          threadId: targetThreadId,
          senderId: user?.id != null ? Number(user.id) : null,
          senderName: user?.name || null,
          clientId,
          kind: msgKind,
          body: text,
          createdAt,
        };
        if (
          isMountedRef.current &&
          activeThreadRef.current?.id === targetThreadId
        ) {
          setPendingOfflineClientIds(prev => {
            const next = new Set(prev);
            next.add(clientId);
            return next;
          });
          setMessages(prev =>
            prev.some(m => m.clientId === clientId) ? prev : [...prev, pendingMsg],
          );
          scheduleScrollToEnd(60);
        }
        Alert.alert(
          'Queued Offline',
          'Your message was saved on this device and will send when reconnected.',
        );
      } else {
        if (
          !overrideText &&
          isMountedRef.current &&
          activeThreadRef.current?.id === targetThreadId
        ) {
          setInput(prev => (prev ? prev : text));
        }
        Alert.alert(
          'Could Not Send',
          err?.response?.data?.message || 'Unable to send message.',
        );
      }
    } finally {
      if (isMountedRef.current) {
        setSending(false);
      }
    }
  };

  const uploadMediaAssetWithRetryState = async (
    targetThreadId: string,
    asset: {
      uri: string;
      mimeType: string;
      fileName?: string;
      bytes: number;
      seconds?: number;
    },
  ) => {
    if (!Number.isFinite(asset.bytes) || asset.bytes <= 0) {
      Alert.alert(
        'Cannot Read File Size',
        'Could not determine the file size of this attachment. Please choose another file or record again.',
      );
      return;
    }

    setSending(true);
    try {
      const uploaded = await ChatService.uploadChatMedia(targetThreadId, asset);
      if (
        !isMountedRef.current ||
        activeThreadRef.current?.id !== targetThreadId
      ) {
        return;
      }
      setFailedMedia(null);
      setMessages(prev =>
        prev.some(m => m.id === uploaded.id || m.clientId === uploaded.clientId)
          ? prev
          : [...prev, uploaded],
      );
      scheduleScrollToEnd(80);
    } catch (err: any) {
      const errText =
        err?.response?.data?.message ||
        err?.message ||
        'Could not upload media.';
      if (
        isMountedRef.current &&
        activeThreadRef.current?.id === targetThreadId
      ) {
        setFailedMedia({ ...asset, error: errText });
      }
      Alert.alert(
        asset.mimeType.startsWith('audio/')
          ? 'Voice Note Failed'
          : 'Upload Failed',
        errText,
      );
    } finally {
      if (isMountedRef.current) {
        setSending(false);
      }
    }
  };

  const handleAttachMedia = async () => {
    if (!thread || sending) return;
    Keyboard.dismiss();
    // Try optional picker package gracefully without crashing if not installed
    let picker: any = null;
    try {
      picker = require('react-native-image-picker');
    } catch {
      picker = null;
    }
    if (!picker?.launchImageLibrary) {
      Alert.alert(
        'Media Attachment Unavailable',
        'To attach photos or voice notes, install the optional image/audio picker package. Images must be ≤500 KB (JPEG/PNG/WEBP) and voice notes ≤1 MB / 2 min.',
      );
      return;
    }

    try {
      const result = await picker.launchImageLibrary({
        mediaType: 'photo',
        quality: 0.6,
        maxWidth: 1024,
        maxHeight: 1024,
      });
      const asset = result?.assets?.[0];
      if (!asset?.uri) return;
      let fileSize = Number(asset.fileSize || 0);
      if (!Number.isFinite(fileSize) || fileSize <= 0) {
        try {
          const resp = await fetch(asset.uri);
          const blob = await resp.blob();
          if (blob && typeof blob.size === 'number') {
            fileSize = blob.size;
          }
        } catch {
          fileSize = 0;
        }
      }
      if (!Number.isFinite(fileSize) || fileSize <= 0) {
        Alert.alert(
          'Unreadable Photo Size',
          'Could not verify the size of this photo. Please choose another image (≤500 KB).',
        );
        return;
      }
      // Validate before staging so users get immediate feedback on oversized/unsupported images
      const validation = validateChatMediaAsset({
        mimeType: asset.type || 'image/jpeg',
        bytes: fileSize,
      });
      if (!validation.ok) {
        Alert.alert('Invalid Photo', validation.error || 'Please choose a JPEG/PNG/WEBP image ≤500 KB.');
        return;
      }
      // Stage photo for confirmation preview instead of uploading immediately
      setFailedMedia(null);
      setIsPreviewingVoice(false);
      setPendingMedia({
        uri: asset.uri,
        mimeType: asset.type || 'image/jpeg',
        fileName: asset.fileName,
        bytes: fileSize,
      });
    } catch (err: any) {
      Alert.alert(
        'Upload Failed',
        err?.response?.data?.message || err?.message || 'Could not upload media.',
      );
    }
  };

  const stopAndUploadVoiceNote = async () => {
    if (isStoppingVoiceRef.current) return;
    isStoppingVoiceRef.current = true;
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    const elapsedSec = Math.min(
      MAX_VOICE_DURATION_SEC,
      Math.max(1, Math.round((Date.now() - recordingStartMsRef.current) / 1000)),
    );
    if (isMountedRef.current) {
      setIsRecordingVoice(false);
      setRecordingSeconds(0);
    }

    const sound = getNitroSound();
    const activeThread = activeThreadRef.current;
    if (!sound?.stopRecorder || !activeThread) {
      isStoppingVoiceRef.current = false;
      return;
    }

    try {
      isChatRecordingRef.current = false;
      const rawUri: string | null = await sound.stopRecorder();
      if (!rawUri || !isMountedRef.current) return;
      const uri =
        Platform.OS === 'android' &&
        !rawUri.startsWith('file://') &&
        !rawUri.startsWith('content://')
          ? `file://${rawUri}`
          : rawUri;

      let fileSize = 0;
      try {
        const resp = await fetch(uri);
        const blob = await resp.blob();
        if (blob && typeof blob.size === 'number') {
          fileSize = blob.size;
        }
      } catch {
        fileSize = 0;
      }

      if (!isMountedRef.current) return;
      if (!Number.isFinite(fileSize) || fileSize <= 0) {
        Alert.alert(
          'Voice Note Unreadable',
          'Could not determine the recorded audio file size. Please try recording again.',
        );
        return;
      }

      // Validate recorded voice note before staging preview
      const validation = validateChatMediaAsset({
        mimeType: 'audio/mp4',
        bytes: fileSize,
        seconds: elapsedSec,
      });
      if (!validation.ok) {
        Alert.alert('Voice Note Too Large', validation.error || 'Voice notes must be ≤1 MB and ≤2 minutes.');
        return;
      }
      // Stage recorded voice note for preview + Send / Discard confirmation
      setFailedMedia(null);
      setIsPreviewingVoice(false);
      setPendingMedia({
        uri,
        mimeType: 'audio/mp4',
        fileName: `voice_${Date.now()}.m4a`,
        bytes: fileSize,
        seconds: elapsedSec,
      });
    } catch (err: any) {
      if (isMountedRef.current) {
        Alert.alert(
          'Voice Note Failed',
          err?.response?.data?.message ||
            err?.message ||
            'Could not upload voice note.',
        );
      }
    } finally {
      isStoppingVoiceRef.current = false;
    }
  };

  const handleDiscardPendingMedia = () => {
    if (isPreviewingVoice) {
      const sound = getNitroSound();
      try {
        sound?.stopPlayer?.().catch?.(() => {});
        sound?.removePlayBackListener?.();
      } catch {}
      setIsPreviewingVoice(false);
    }
    setPendingMedia(null);
  };

  const handleTogglePreviewVoice = async () => {
    if (!pendingMedia || !pendingMedia.mimeType.startsWith('audio/')) return;
    const sound = getNitroSound();
    if (!sound?.startPlayer) return;
    if (isPreviewingVoice) {
      setIsPreviewingVoice(false);
      try {
        await sound.stopPlayer?.();
        sound.removePlayBackListener?.();
      } catch {}
      return;
    }
    try {
      setPlayingMessageId(null);
      await sound.stopPlayer?.().catch?.(() => {});
      sound.removePlayBackListener?.();
      setIsPreviewingVoice(true);
      if (typeof sound.addPlayBackListener === 'function') {
        sound.addPlayBackListener((e: any) => {
          if (
            e?.duration > 0 &&
            e?.currentPosition != null &&
            e.currentPosition >= e.duration - 200
          ) {
            setIsPreviewingVoice(false);
            try {
              sound.stopPlayer?.().catch?.(() => {});
              sound.removePlayBackListener?.();
            } catch {}
          }
        });
      }
      await sound.startPlayer(pendingMedia.uri);
    } catch {
      setIsPreviewingVoice(false);
    }
  };

  const handleConfirmPendingMedia = async () => {
    if (!pendingMedia || !thread || sending || sendingMediaRef.current) return;
    sendingMediaRef.current = true;
    const toUpload = pendingMedia;
    setPendingMedia(null);
    setSending(true);
    try {
      if (isPreviewingVoice) {
        setIsPreviewingVoice(false);
        const sound = getNitroSound();
        try {
          await sound?.stopPlayer?.();
          sound?.removePlayBackListener?.();
        } catch {}
      }
      await uploadMediaAssetWithRetryState(thread.id, toUpload);
    } finally {
      sendingMediaRef.current = false;
    }
  };

  const handleToggleVoiceRecord = async () => {
    if (!thread || (sending && !isRecordingVoice)) return;
    Keyboard.dismiss();
    if (isRecordingVoice) {
      await stopAndUploadVoiceNote();
      return;
    }

    const sound = getNitroSound();
    if (!sound?.startRecorder) {
      Alert.alert(
        'Voice Recording Unavailable',
        'Audio recording module is not available on this device.',
      );
      return;
    }

    if (Platform.OS === 'android') {
      try {
        const already = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        );
        if (!already) {
          const granted = await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
            {
              title: 'Microphone Permission',
              message:
                'Safora needs microphone access to record voice notes in chat.',
              buttonNegative: 'Cancel',
              buttonPositive: 'Allow',
            },
          );
          if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
            Alert.alert(
              'Permission Needed',
              'Microphone permission is required to send voice notes.',
            );
            return;
          }
        }
      } catch {
        Alert.alert(
          'Permission Error',
          'Could not request microphone permission.',
        );
        return;
      }
    }

    try {
      await sound.startRecorder();
      isChatRecordingRef.current = true;
      recordingStartMsRef.current = Date.now();
      setIsRecordingVoice(true);
      setRecordingSeconds(0);
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
      }
      recordingTimerRef.current = setInterval(() => {
        const secs = Math.floor(
          (Date.now() - recordingStartMsRef.current) / 1000,
        );
        if (secs >= MAX_VOICE_DURATION_SEC) {
          stopAndUploadVoiceNote();
        } else {
          setRecordingSeconds(secs);
        }
      }, 1000);
    } catch (err: any) {
      isChatRecordingRef.current = false;
      setIsRecordingVoice(false);
      setRecordingSeconds(0);
      Alert.alert(
        'Recording Failed',
        err?.message || 'Unable to start voice recording.',
      );
    }
  };

  const handleToggleVoicePlayback = async (msg: ChatMessage) => {
    if (!msg.mediaUrl) return;
    const sound = getNitroSound();
    if (playingMessageId === msg.id) {
      setPlayingMessageId(null);
      try {
        await sound?.stopPlayer?.();
        sound?.removePlayBackListener?.();
      } catch {}
      return;
    }

    if (sound?.startPlayer) {
      try {
        setIsPreviewingVoice(false);
        await sound.stopPlayer?.().catch?.(() => {});
        sound.removePlayBackListener?.();
        setPlayingMessageId(msg.id);
        if (typeof sound.addPlayBackListener === 'function') {
          sound.addPlayBackListener((e: any) => {
            if (
              e?.duration > 0 &&
              e?.currentPosition != null &&
              e.currentPosition >= e.duration - 200
            ) {
              setPlayingMessageId(null);
              try {
                sound.stopPlayer?.().catch?.(() => {});
                sound.removePlayBackListener?.();
              } catch {}
            }
          });
        }
        await sound.startPlayer(msg.mediaUrl);
        return;
      } catch {
        setPlayingMessageId(null);
      }
    }

    Linking.openURL(msg.mediaUrl).catch(() => {
      Alert.alert(
        'Playback Unavailable',
        'Could not play this voice note on your device.',
      );
    });
  };

  const handleToggleMute = async () => {
    if (!thread) return;
    const prev = Boolean(thread.isMuted);
    const next = !prev;
    setThread({ ...thread, isMuted: next });
    try {
      await ChatService.setMuted(thread.id, next);
    } catch {
      setThread({ ...thread, isMuted: prev });
      Alert.alert('Mute Failed', 'Could not update notification preference.');
    }
  };

  const handleReportMessage = (msg: ChatMessage) => {
    Alert.alert(
      'Report Message',
      'Send this message to moderators for review?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Report',
          style: 'destructive',
          onPress: async () => {
            try {
              await ChatService.reportMessage(
                msg.id,
                'Reported from in-app chat thread',
              );
              Alert.alert('Reported', 'Message sent to moderation queue.');
            } catch (err: any) {
              Alert.alert(
                'Failed',
                err?.response?.data?.message || 'Could not report message.',
              );
            }
          },
        },
      ],
    );
  };

  const handleDeleteMessage = (msg: ChatMessage) => {
    Alert.alert(
      'Delete Message',
      'Delete this message for everyone in this thread?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await ChatService.deleteMessage(msg.id);
              if (isMountedRef.current) {
                setMessages(prev =>
                  prev.map(m =>
                    m.id === msg.id
                      ? {
                          ...m,
                          body: '[Message deleted]',
                          deletedAt: new Date().toISOString(),
                          mediaUrl: null,
                        }
                      : m,
                  ),
                );
              }
            } catch (err: any) {
              Alert.alert(
                'Could Not Delete',
                err?.response?.data?.message || 'Unable to delete message.',
              );
            }
          },
        },
      ],
    );
  };

  const isClosed = Boolean(
    clockTick >= 0 &&
      thread?.closedAt &&
      new Date(thread.closedAt).getTime() <= Date.now(),
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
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
              height:
                Platform.OS === 'android' && keyboardHeight > 0 ? '94%' : '78%',
              paddingBottom:
                keyboardHeight > 0 ? 10 : Math.max(insets.bottom, 14),
            },
          ]}
        >
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>
                {title}
              </Text>
              <Text style={{ fontSize: 10.5, color: colors.textMuted }}>
                Stored on Safora servers (not E2EE) · 30-day retention · Long-press to delete/report
              </Text>
            </View>
            {thread && (
              <TouchableOpacity
                onPress={handleToggleMute}
                style={{ paddingHorizontal: 10 }}
                hitSlop={8}
              >
                <Feather
                  name={thread.isMuted ? 'bell-off' : 'bell'}
                  size={17}
                  color={thread.isMuted ? '#F59E0B' : colors.textMuted}
                />
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={onClose} hitSlop={8}>
              <Feather name="x" size={20} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : errorMsg ? (
            <View style={[styles.center, { gap: 12, paddingHorizontal: 20 }]}>
              <Text
                style={{
                  color: '#EF4444',
                  fontSize: 13,
                  textAlign: 'center',
                }}
              >
                {errorMsg}
              </Text>
              <TouchableOpacity
                onPress={() => setRetryTick(x => x + 1)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  backgroundColor: colors.primary,
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: 10,
                }}
                hitSlop={6}
              >
                <Feather name="refresh-cw" size={13} color="#FFFFFF" />
                <Text style={{ color: '#FFFFFF', fontSize: 12.5, fontWeight: '700' }}>
                  Retry
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList
              ref={listRef}
              data={messages}
              keyExtractor={item => `${item.id}-${item.clientId}`}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingVertical: 10, gap: 8 }}
              ListEmptyComponent={
                <Text
                  style={{
                    color: colors.textMuted,
                    textAlign: 'center',
                    marginTop: 28,
                    fontSize: 12.5,
                  }}
                >
                  No messages yet. Use a quick reply or send a note below.
                </Text>
              }
              renderItem={({ item, index }) => {
                const mine =
                  user?.id != null &&
                  item.senderId != null &&
                  String(item.senderId) === String(user.id);
                const prevItem = index > 0 ? messages[index - 1] : null;
                const showDateHeader =
                  !prevItem || !isSameCalendarDay(prevItem.createdAt, item.createdAt);
                const dateLabel = showDateHeader
                  ? formatDateLabel(item.createdAt)
                  : '';
                return (
                  <View>
                    {showDateHeader && dateLabel ? (
                      <View style={styles.dateHeaderWrap}>
                        <Text
                          style={[
                            styles.dateHeaderText,
                            {
                              backgroundColor: colors.backgroundInput,
                              color: colors.textMuted,
                              borderColor: colors.border,
                            },
                          ]}
                        >
                          {dateLabel}
                        </Text>
                      </View>
                    ) : null}
                    <TouchableOpacity
                      activeOpacity={0.75}
                      onLongPress={() => {
                        if (item.deletedAt || item.id <= 0) return;
                        if (mine) {
                          handleDeleteMessage(item);
                        } else {
                          handleReportMessage(item);
                        }
                      }}
                      style={[
                        styles.bubble,
                        {
                          alignSelf: mine ? 'flex-end' : 'flex-start',
                          backgroundColor: mine
                            ? colors.primary
                            : colors.backgroundInput,
                          borderBottomRightRadius: mine ? 4 : 14,
                          borderBottomLeftRadius: mine ? 14 : 4,
                        },
                      ]}
                    >
                    {!mine && item.senderName ? (
                      <Text
                        style={{
                          fontSize: 10,
                          fontWeight: '700',
                          color: colors.textMuted,
                          marginBottom: 2,
                        }}
                      >
                        {item.senderName}
                      </Text>
                    ) : null}
                    {item.mediaUrl && !item.deletedAt ? (
                      item.kind === 'image' ? (
                        <Image
                          source={{ uri: item.mediaUrl }}
                          style={{
                            width: 190,
                            height: 140,
                            borderRadius: 10,
                            marginBottom: item.body ? 6 : 0,
                          }}
                          resizeMode="cover"
                        />
                      ) : (
                        <TouchableOpacity
                          style={[
                            styles.voiceBubble,
                            {
                              backgroundColor: mine
                                ? 'rgba(255,255,255,0.16)'
                                : colors.backgroundCard,
                              borderColor: mine
                                ? 'rgba(255,255,255,0.28)'
                                : colors.border,
                            },
                          ]}
                          onPress={() => handleToggleVoicePlayback(item)}
                          activeOpacity={0.8}
                          accessibilityRole="button"
                          accessibilityLabel={
                            playingMessageId === item.id
                              ? 'Stop voice note'
                              : 'Play voice note'
                          }
                        >
                          <View
                            style={[
                              styles.voicePlayCircle,
                              {
                                backgroundColor: mine
                                  ? '#FFFFFF'
                                  : colors.primary,
                              },
                            ]}
                          >
                            <Feather
                              name={
                                playingMessageId === item.id ? 'square' : 'play'
                              }
                              size={12}
                              color={mine ? colors.primary : '#FFFFFF'}
                            />
                          </View>
                          <Feather
                            name="mic"
                            size={13}
                            color={mine ? '#FFFFFF' : colors.primary}
                          />
                          <Text
                            style={{
                              color: mine ? '#FFFFFF' : colors.textPrimary,
                              fontSize: 12,
                              fontWeight: '700',
                            }}
                          >
                            Voice note
                            {item.mediaSeconds ? ` (${item.mediaSeconds}s)` : ''}
                          </Text>
                        </TouchableOpacity>
                      )
                    ) : null}
                    {item.body || (!item.mediaUrl && (item.kind === 'image' || item.kind === 'voice')) ? (
                      <Text
                        style={{
                          color: mine ? '#FFFFFF' : colors.textPrimary,
                          fontSize: 13.5,
                        }}
                      >
                        {item.body || (item.kind === 'image' ? 'Photo' : 'Voice note')}
                      </Text>
                    ) : null}
                    <View style={styles.msgMetaRow}>
                      <Text
                        style={{
                          fontSize: 9.5,
                          color: mine ? 'rgba(255,255,255,0.75)' : colors.textMuted,
                        }}
                      >
                        {(() => {
                          const d = new Date(item.createdAt);
                          return Number.isNaN(d.getTime())
                            ? ''
                            : d.toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              });
                        })()}
                      </Text>
                      {mine ? (
                        pendingOfflineClientIds.has(item.clientId) ? (
                          <Feather
                            name="clock"
                            size={11}
                            color="rgba(255,255,255,0.8)"
                            style={{ marginLeft: 4 }}
                          />
                        ) : (
                          <Ionicons
                            name="checkmark-done"
                            size={14}
                            color={
                              item.readAt
                                ? '#38BDF8'
                                : 'rgba(255,255,255,0.68)'
                            }
                            style={{ marginLeft: 3 }}
                          />
                        )
                      ) : null}
                    </View>
                  </TouchableOpacity>
                  </View>
                );
              }}
            />
          )}

          {!isClosed && !errorMsg && (kind === 'journey' || kind === 'sos') && (
            <ScrollView
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.quickRow}
            >
              {QUICK_REPLIES.map(reply => (
                <TouchableOpacity
                  key={reply}
                  disabled={sending}
                  style={[
                    styles.quickChip,
                    {
                      backgroundColor: colors.backgroundInput,
                      borderColor: colors.border,
                      opacity: sending ? 0.5 : 1,
                    },
                  ]}
                  onPress={() => handleSend(reply, 'quick')}
                >
                  <Text
                    style={{
                      color: colors.textPrimary,
                      fontSize: 11.5,
                      fontWeight: '700',
                    }}
                  >
                    {reply}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}

          {failedMedia && !isClosed && thread && (
            <View
              style={[
                styles.failedMediaBanner,
                {
                  backgroundColor: 'rgba(239, 68, 68, 0.12)',
                  borderColor: 'rgba(239, 68, 68, 0.38)',
                },
              ]}
            >
              {failedMedia.mimeType.startsWith('image/') ? (
                <Image
                  source={{ uri: failedMedia.uri }}
                  style={{ width: 38, height: 38, borderRadius: 6 }}
                  resizeMode="cover"
                />
              ) : (
                <Feather name="mic" size={18} color="#EF4444" />
              )}
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    color: isDark ? '#FCA5A5' : '#B91C1C',
                    fontSize: 11.5,
                    fontWeight: '700',
                  }}
                  numberOfLines={1}
                >
                  {failedMedia.mimeType.startsWith('image/')
                    ? 'Photo failed to send'
                    : `Voice note failed${failedMedia.seconds ? ` (${failedMedia.seconds}s)` : ''}`}
                </Text>
                <Text
                  style={{ color: colors.textMuted, fontSize: 10.5 }}
                  numberOfLines={1}
                >
                  {failedMedia.error}
                </Text>
              </View>
              <TouchableOpacity
                disabled={sending}
                onPress={() =>
                  uploadMediaAssetWithRetryState(thread.id, failedMedia)
                }
                style={{
                  backgroundColor: colors.primary,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 8,
                  opacity: sending ? 0.5 : 1,
                }}
              >
                <Text
                  style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '700' }}
                >
                  Retry
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setFailedMedia(null)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Feather name="x" size={15} color={colors.textMuted} />
              </TouchableOpacity>
            </View>
          )}

          {pendingMedia && !isClosed && thread ? (
            <View
              style={[
                styles.pendingMediaBar,
                {
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.primary,
                },
              ]}
            >
              <TouchableOpacity
                onPress={handleDiscardPendingMedia}
                disabled={sending}
                style={[styles.pendingIconBtn, { backgroundColor: 'rgba(239, 68, 68, 0.14)' }]}
                accessibilityLabel="Discard attachment"
              >
                <Feather name="trash-2" size={16} color="#EF4444" />
              </TouchableOpacity>

              {pendingMedia.mimeType.startsWith('image/') ? (
                <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Image
                    source={{ uri: pendingMedia.uri }}
                    style={{ width: 42, height: 42, borderRadius: 8 }}
                    resizeMode="cover"
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.textPrimary, fontSize: 12.5, fontWeight: '700' }}>
                      Send photo?
                    </Text>
                    <Text style={{ color: colors.textMuted, fontSize: 10.5 }}>
                      {Math.max(1, Math.round(pendingMedia.bytes / 1024))} KB
                    </Text>
                  </View>
                </View>
              ) : (
                <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <TouchableOpacity
                    onPress={handleTogglePreviewVoice}
                    style={[styles.voicePlayCircle, { backgroundColor: colors.primary }]}
                    accessibilityLabel={isPreviewingVoice ? 'Pause preview' : 'Play preview'}
                  >
                    <Feather
                      name={isPreviewingVoice ? 'pause' : 'play'}
                      size={13}
                      color="#FFFFFF"
                    />
                  </TouchableOpacity>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.textPrimary, fontSize: 12.5, fontWeight: '700' }}>
                      Voice note · {formatSeconds(pendingMedia.seconds || 1)}
                    </Text>
                    <Text style={{ color: colors.textMuted, fontSize: 10.5 }}>
                      Tap play to preview or send
                    </Text>
                  </View>
                </View>
              )}

              <TouchableOpacity
                onPress={handleConfirmPendingMedia}
                disabled={sending}
                style={[
                  styles.sendBtn,
                  { backgroundColor: '#10B981', opacity: sending ? 0.5 : 1 },
                ]}
                accessibilityLabel="Confirm send attachment"
              >
                {sending ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Feather name="send" size={16} color="#FFFFFF" />
                )}
              </TouchableOpacity>
            </View>
          ) : isClosed ? (
            <Text
              style={{
                color: colors.textMuted,
                textAlign: 'center',
                fontSize: 12,
                paddingVertical: 10,
              }}
            >
              This thread is closed (24 hours after the session ended).
            </Text>
          ) : (
            <View style={styles.inputRow}>
              <TouchableOpacity
                style={[
                  styles.attachBtn,
                  {
                    backgroundColor: colors.backgroundInput,
                    borderColor: colors.border,
                    opacity: sending || isRecordingVoice ? 0.5 : 1,
                  },
                ]}
                disabled={sending || isRecordingVoice}
                onPress={handleAttachMedia}
                accessibilityLabel="Attach media"
              >
                <Feather name="paperclip" size={16} color={colors.textSecondary} />
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.attachBtn,
                  {
                    backgroundColor: isRecordingVoice
                      ? 'rgba(239, 68, 68, 0.16)'
                      : colors.backgroundInput,
                    borderColor: isRecordingVoice ? '#EF4444' : colors.border,
                    opacity: sending && !isRecordingVoice ? 0.5 : 1,
                  },
                ]}
                disabled={sending && !isRecordingVoice}
                onPress={handleToggleVoiceRecord}
                accessibilityLabel={
                  isRecordingVoice ? 'Stop recording voice note' : 'Record voice note'
                }
              >
                <Feather
                  name={isRecordingVoice ? 'square' : 'mic'}
                  size={16}
                  color={isRecordingVoice ? '#EF4444' : colors.textSecondary}
                />
              </TouchableOpacity>
              {isRecordingVoice ? (
                <View
                  style={[
                    styles.recordingBar,
                    {
                      backgroundColor: 'rgba(239, 68, 68, 0.12)',
                      borderColor: '#EF4444',
                    },
                  ]}
                >
                  <View style={styles.recordingDot} />
                  <Text style={styles.recordingText}>
                    Recording {formatSeconds(recordingSeconds)} / 2:00
                  </Text>
                </View>
              ) : (
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.backgroundInput,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                    },
                  ]}
                  value={input}
                  onChangeText={setInput}
                  onFocus={() => scheduleScrollToEnd(120)}
                  placeholder="Type a message..."
                  placeholderTextColor={colors.textMuted}
                  maxLength={kind === 'direct' ? 2000 : 500}
                  multiline
                />
              )}
              <TouchableOpacity
                style={[
                  styles.sendBtn,
                  { backgroundColor: colors.primary },
                  (!input.trim() || sending || isRecordingVoice) && { opacity: 0.5 },
                ]}
                disabled={!input.trim() || sending || isRecordingVoice}
                onPress={() => handleSend()}
              >
                <Feather name="send" size={16} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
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
    padding: 16,
    height: '78%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(148,163,184,0.2)',
  },
  title: { fontSize: 16, fontWeight: '800' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  bubble: {
    maxWidth: '82%',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  quickRow: { gap: 8, paddingVertical: 8 },
  quickChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  attachBtn: {
    width: 40,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    maxHeight: 96,
  },
  msgMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginTop: 3,
  },
  dateHeaderWrap: {
    alignItems: 'center',
    marginVertical: 8,
  },
  dateHeaderText: {
    fontSize: 10.5,
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    overflow: 'hidden',
  },
  pendingMediaBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 6,
  },
  pendingIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  voicePlayCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordingBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 42,
  },
  recordingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EF4444',
  },
  recordingText: {
    color: '#EF4444',
    fontSize: 12.5,
    fontWeight: '700',
  },
  failedMediaBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 6,
  },
});
