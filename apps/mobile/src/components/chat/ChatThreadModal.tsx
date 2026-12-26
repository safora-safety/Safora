import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChatMessage, ChatThread, ChatThreadKind } from '@safora/shared-types';
import { useTheme } from '../../theme/ThemeContext';
import { useAuthStore } from '../../store/authStore';
import { Feather } from '../common/Icon';
import { ChatService, generateClientUuid } from '../../services/chatService';
import { matchesDuressCodeword } from '../../services/duressCodewordService';
import { SosService } from '../../services/sosService';
import { getCurrentCoordinates } from '../../services/locationService';
import {
  joinChatThreadRoom,
  leaveChatThreadRoom,
  onChatDeleted,
  onChatMessage,
  onChatRead,
} from '../../services/socketService';

const QUICK_REPLIES = [
  'On my way',
  'Call me',
  'Share ETA',
  "I'm safe",
  'Need help',
];

interface ChatThreadModalProps {
  visible: boolean;
  kind: ChatThreadKind;
  refId?: number;
  peerUserId?: number;
  title: string;
  onClose: () => void;
}

export const ChatThreadModal: React.FC<ChatThreadModalProps> = ({
  visible,
  kind,
  refId,
  peerUserId,
  title,
  onClose,
}) => {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuthStore();
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [clockTick, setClockTick] = useState(0);
  const listRef = useRef<FlatList<ChatMessage> | null>(null);

  // Open thread, fetch history, flush offline queue, and attach live Socket.IO room
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let activeThreadId: string | null = null;
    setLoading(true);
    setErrorMsg(null);
    setMessages([]);
    setThread(null);

    ChatService.flushOfflineQueue().catch(() => {});

    ChatService.openThread({ kind, refId, peerUserId })
      .then(async t => {
        if (cancelled) return;
        activeThreadId = t.id;
        setThread(t);
        joinChatThreadRoom(t.id);
        const list = await ChatService.getMessages(t.id);
        if (cancelled) return;
        setMessages(list);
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
      setMessages(prev =>
        prev.some(
          m => m.id === incoming.id || m.clientId === incoming.clientId,
        )
          ? prev
          : [...prev, incoming],
      );
      if (user?.id != null && String(incoming.senderId) !== String(user.id)) {
        ChatService.markRead(activeThreadId);
      }
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 60);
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
      unsubMsg();
      unsubRead();
      unsubDel();
      if (activeThreadId) leaveChatThreadRoom(activeThreadId);
    };
  }, [visible, kind, refId, peerUserId, user?.id]);

  const triggerSilentCodewordSos = async () => {
    // CHT-4: ZERO visible confirmation, countdown, toast, vibration, or alert.
    try {
      const coords = await getCurrentCoordinates().catch(() => null);
      await SosService.triggerSOS({
        latitude: coords?.latitude ?? 0,
        longitude: coords?.longitude ?? 0,
        accuracy: coords?.accuracy,
      });
    } catch {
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
    setSending(true);
    const clientId = generateClientUuid();
    if (!overrideText) setInput('');

    try {
      // CHT-4: Check on-device duress codeword BEFORE sending — render local-only decoy bubble
      const isDuress = await matchesDuressCodeword(text);
      if (isDuress) {
        const decoyMsg: ChatMessage = {
          id: -Date.now(),
          threadId: thread.id,
          senderId: user?.id != null ? Number(user.id) : null,
          senderName: user?.name || null,
          clientId,
          kind: 'text',
          body: text,
          createdAt: new Date().toISOString(),
        };
        setMessages(prev => [...prev, decoyMsg]);
        setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 60);
        triggerSilentCodewordSos();
        return;
      }

      const sent = await ChatService.sendMessage({
        threadId: thread.id,
        body: text,
        kind: msgKind,
        clientId,
      });
      setMessages(prev =>
        prev.some(m => m.id === sent.id || m.clientId === sent.clientId)
          ? prev
          : [...prev, sent],
      );
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (err: any) {
      const status = err?.response?.status;
      if (!status || status >= 500) {
        await ChatService.enqueueOffline({
          threadId: thread.id,
          clientId,
          kind: msgKind,
          body: text,
          createdAt: new Date().toISOString(),
        });
        Alert.alert(
          'Queued Offline',
          'Your message was saved on this device and will send when reconnected.',
        );
      } else {
        Alert.alert(
          'Could Not Send',
          err?.response?.data?.message || 'Unable to send message.',
        );
      }
    } finally {
      setSending(false);
    }
  };

  const handleAttachMedia = async () => {
    if (!thread || sending) return;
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
      setSending(true);
      const uploaded = await ChatService.uploadChatMedia(thread.id, {
        uri: asset.uri,
        mimeType: asset.type || 'image/jpeg',
        fileName: asset.fileName,
        bytes: Number(asset.fileSize || 0),
      });
      setMessages(prev =>
        prev.some(m => m.id === uploaded.id || m.clientId === uploaded.clientId)
          ? prev
          : [...prev, uploaded],
      );
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (err: any) {
      Alert.alert(
        'Upload Failed',
        err?.response?.data?.message || err?.message || 'Could not upload media.',
      );
    } finally {
      setSending(false);
    }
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
        style={styles.backdrop}
        behavior="padding"
      >
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
              paddingBottom: Math.max(insets.bottom, 14),
            },
          ]}
        >
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>
                {title}
              </Text>
              <Text style={{ fontSize: 10.5, color: colors.textMuted }}>
                Stored on Safora servers (not E2EE) · 30-day retention · Long-press to report
              </Text>
            </View>
            {thread && (
              <TouchableOpacity
                onPress={handleToggleMute}
                style={{ paddingHorizontal: 10 }}
              >
                <Feather
                  name={thread.isMuted ? 'bell-off' : 'bell'}
                  size={17}
                  color={thread.isMuted ? '#F59E0B' : colors.textMuted}
                />
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={onClose}>
              <Feather name="x" size={20} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : errorMsg ? (
            <View style={styles.center}>
              <Text
                style={{
                  color: '#EF4444',
                  fontSize: 13,
                  textAlign: 'center',
                }}
              >
                {errorMsg}
              </Text>
            </View>
          ) : (
            <FlatList
              ref={listRef}
              data={messages}
              keyExtractor={item => `${item.id}-${item.clientId}`}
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
              renderItem={({ item }) => {
                const mine =
                  user?.id != null &&
                  item.senderId != null &&
                  String(item.senderId) === String(user.id);
                return (
                  <TouchableOpacity
                    activeOpacity={mine ? 1 : 0.7}
                    onLongPress={() => {
                      if (!mine && !item.deletedAt && item.id > 0) {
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
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                            paddingVertical: 4,
                          }}
                        >
                          <Feather
                            name="mic"
                            size={14}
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
                        </View>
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
                    <Text
                      style={{
                        fontSize: 9.5,
                        color: mine ? 'rgba(255,255,255,0.75)' : colors.textMuted,
                        marginTop: 3,
                        textAlign: 'right',
                      }}
                    >
                      {new Date(item.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      {mine ? (item.readAt ? ' · Read' : ' · Sent') : ''}
                    </Text>
                  </TouchableOpacity>
                );
              }}
            />
          )}

          {!isClosed && !errorMsg && (kind === 'journey' || kind === 'sos') && (
            <ScrollView
              horizontal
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

          {isClosed ? (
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
                    opacity: sending ? 0.5 : 1,
                  },
                ]}
                disabled={sending}
                onPress={handleAttachMedia}
                accessibilityLabel="Attach media"
              >
                <Feather name="paperclip" size={16} color={colors.textSecondary} />
              </TouchableOpacity>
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
                placeholder="Type a message..."
                placeholderTextColor={colors.textMuted}
                maxLength={kind === 'direct' ? 2000 : 500}
              />
              <TouchableOpacity
                style={[
                  styles.sendBtn,
                  { backgroundColor: colors.primary },
                  (!input.trim() || sending) && { opacity: 0.5 },
                ]}
                disabled={!input.trim() || sending}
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
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
