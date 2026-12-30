import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChatContact } from '@safora/shared-types';
import { useTheme } from '../theme/ThemeContext';
import { useLanguage } from '../i18n/LanguageContext';
import { useAuthStore } from '../store/authStore';
import { Feather } from '../components/common/Icon';
import { ChatService } from '../services/chatService';
import { ChatThreadModal } from '../components/chat/ChatThreadModal';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';

interface ChatScreenProps {
  isFocused?: boolean;
  incomingThread?: {
    threadId?: string;
    kind?: string;
    refId?: number;
    peerUserId?: number;
    senderName?: string;
    navSeq: number;
  };
}

export const ChatScreen: React.FC<ChatScreenProps> = ({
  isFocused = true,
  incomingThread,
}) => {
  const { colors, isDark } = useTheme();
  const { t } = useLanguage();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const { isGuest } = useAuthStore();

  const [contacts, setContacts] = useState<ChatContact[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const loadReqIdRef = useRef(0);
  const [chatPeer, setChatPeer] = useState<{
    threadId?: string;
    userId?: number;
    kind: 'direct' | 'journey' | 'sos';
    refId?: number;
    name: string;
  } | null>(null);
  const lastIncomingChatSeqRef = useRef<number | null>(null);

  useEffect(() => {
    if (!incomingThread?.navSeq || incomingThread.navSeq === lastIncomingChatSeqRef.current) {
      return;
    }
    const k = incomingThread.kind === 'journey' || incomingThread.kind === 'sos'
      ? incomingThread.kind
      : 'direct';
    if (k === 'direct' && incomingThread.peerUserId) {
      lastIncomingChatSeqRef.current = incomingThread.navSeq;
      const match = contacts.find(c => Number(c.userId) === Number(incomingThread.peerUserId));
      setChatPeer({
        threadId: incomingThread.threadId,
        kind: 'direct',
        userId: Number(incomingThread.peerUserId),
        name: match?.name || incomingThread.senderName || 'Chat',
      });
    } else if ((k === 'journey' || k === 'sos') && incomingThread.refId) {
      lastIncomingChatSeqRef.current = incomingThread.navSeq;
      setChatPeer({
        threadId: incomingThread.threadId,
        kind: k,
        refId: Number(incomingThread.refId),
        name: incomingThread.senderName || (k === 'journey' ? 'Safe Walk Chat' : 'SOS Chat'),
      });
    } else if (incomingThread.threadId) {
      lastIncomingChatSeqRef.current = incomingThread.navSeq;
      setChatPeer({
        threadId: String(incomingThread.threadId),
        kind: k,
        name:
          incomingThread.senderName ||
          (k === 'journey' ? 'Safe Walk Chat' : k === 'sos' ? 'SOS Chat' : 'Chat'),
      });
    }
  }, [incomingThread, contacts]);

  const loadContacts = useCallback(
    async (isPull = false) => {
      if (isGuest) {
        loadReqIdRef.current += 1;
        setContacts([]);
        setError(null);
        return;
      }
      const reqId = ++loadReqIdRef.current;
      if (isPull) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const list = await ChatService.listContacts();
        if (reqId === loadReqIdRef.current) {
          setContacts(list);
        }
      } catch {
        if (reqId === loadReqIdRef.current) {
          setError('Unable to load contacts right now.');
        }
      } finally {
        if (reqId === loadReqIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [isGuest],
  );

  useEffect(() => {
    if (isFocused && !isGuest) {
      loadContacts();
    }
  }, [isFocused, isGuest, loadContacts]);

  const handleAccept = async (contact: ChatContact) => {
    setBusyId(contact.userId);
    try {
      await ChatService.acceptContact(contact.userId);
      await loadContacts(true);
    } catch (err: any) {
      Alert.alert(
        'Could Not Accept',
        err?.response?.data?.message || 'Please try again.',
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleBlock = (contact: ChatContact) => {
    Alert.alert(
      'Block Contact?',
      `Block ${contact.name} from messaging you?`,
      [
        { text: t('common_cancel'), style: 'cancel' },
        {
          text: 'Block',
          style: 'destructive',
          onPress: async () => {
            setBusyId(contact.userId);
            try {
              await ChatService.blockContact(contact.userId);
              await loadContacts(true);
            } catch (err: any) {
              Alert.alert(
                'Could Not Block',
                err?.response?.data?.message || 'Please try again.',
              );
            } finally {
              setBusyId(null);
            }
          },
        },
      ],
    );
  };

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      c =>
        c.name.toLowerCase().includes(q) ||
        (c.email && c.email.toLowerCase().includes(q)),
    );
  }, [contacts, searchQuery]);

  const mutualContacts = filteredContacts.filter(c => c.isMutual);
  const pendingIncoming = filteredContacts.filter(
    c => !c.isMutual && c.incomingStatus === 'pending',
  );
  const pendingOutgoing = filteredContacts.filter(
    c =>
      !c.isMutual &&
      c.outgoingStatus === 'pending' &&
      c.incomingStatus !== 'pending',
  );

  const getInitials = (name: string) => {
    const parts = (name || '?').trim().split(/\s+/);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return (parts[0]?.[0] || '?').toUpperCase();
  };

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.background,
          paddingTop: Math.max(insets.top, 12),
        },
      ]}
    >
      {/* Header */}
      <View
        style={[
          styles.header,
          { borderBottomColor: colors.border },
        ]}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            style={[styles.title, { color: colors.textPrimary }]}
            numberOfLines={1}
          >
            {t('chat_title')}
          </Text>
          <Text
            style={[styles.subtitle, { color: colors.textSecondary }]}
            numberOfLines={1}
          >
            {t('chat_subtitle')}
          </Text>
        </View>
        {!isGuest && (
          <TouchableOpacity
            style={[
              styles.refreshBtn,
              {
                backgroundColor: colors.backgroundCard,
                borderColor: colors.border,
              },
            ]}
            onPress={() => loadContacts(true)}
            disabled={loading || refreshing}
            accessibilityLabel="Refresh chats"
          >
            <Feather
              name="refresh-cw"
              size={16}
              color={colors.textPrimary}
            />
          </TouchableOpacity>
        )}
      </View>

      {isGuest ? (
        <View style={styles.centerBox}>
          <View
            style={[
              styles.emptyIconCircle,
              {
                backgroundColor: 'rgba(56, 189, 248, 0.12)',
                borderColor: 'rgba(56, 189, 248, 0.3)',
              },
            ]}
          >
            <Feather name="message-circle" size={28} color="#38BDF8" />
          </View>
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
            {t('chat_sign_in_title')}
          </Text>
          <Text style={[styles.emptyDesc, { color: colors.textSecondary }]}>
            {t('chat_sign_in_desc')}
          </Text>
          <TouchableOpacity
            style={[
              styles.guestCtaBtn,
              { backgroundColor: colors.primary },
            ]}
            onPress={() => {
              const nav: any = require('../navigation/RootNavigator').navigationRef;
              if (nav?.isReady?.()) {
                nav.navigate('AccountSelect');
              }
            }}
            activeOpacity={0.85}
          >
            <Text style={styles.guestCtaBtnText}>{t('chat_sign_in_btn')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          {/* Privacy Notice */}
          <View
            style={[
              styles.noticeBanner,
              {
                backgroundColor: 'rgba(79, 70, 229, 0.1)',
                borderColor: 'rgba(79, 70, 229, 0.28)',
              },
            ]}
          >
            <Feather name="shield" size={13} color={colors.accent} />
            <Text
              style={[styles.noticeText, { color: colors.textSecondary }]}
              numberOfLines={2}
            >
              {t('chat_not_e2ee')}
            </Text>
          </View>

          {/* Search Bar */}
          <View
            style={[
              styles.searchWrap,
              {
                backgroundColor: colors.backgroundCard,
                borderColor: colors.border,
              },
            ]}
          >
            <Feather name="search" size={15} color={colors.textMuted} />
            <TextInput
              style={[styles.searchInput, { color: colors.textPrimary }]}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={t('chat_search_placeholder')}
              placeholderTextColor={colors.textMuted}
              returnKeyType="search"
              autoCorrect={false}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity
                onPress={() => setSearchQuery('')}
                accessibilityLabel="Clear chat search"
              >
                <Feather name="x" size={15} color={colors.textMuted} />
              </TouchableOpacity>
            )}
          </View>

          {error && (
            <View style={styles.errorBanner}>
              <Text
                style={[
                  styles.errorText,
                  { color: isDark ? '#FCA5A5' : '#991B1B' },
                ]}
                numberOfLines={2}
              >
                {error}
              </Text>
              <TouchableOpacity
                onPress={() => loadContacts()}
                style={styles.retryBtn}
              >
                <Text style={styles.retryText}>{t('common_retry')}</Text>
              </TouchableOpacity>
            </View>
          )}

          {loading && contacts.length === 0 ? (
            <View style={styles.centerBox}>
              <ActivityIndicator color={colors.accent} size="large" />
            </View>
          ) : (
            <ScrollView
              contentContainerStyle={[
                styles.scrollContent,
                {
                  paddingBottom:
                    28 + (Platform.OS === 'android' ? keyboardHeight : 0),
                },
              ]}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => loadContacts(true)}
                  tintColor={colors.accent}
                />
              }
            >
              {/* Pending Incoming Requests */}
              {pendingIncoming.length > 0 && (
                <View style={styles.section}>
                  <Text style={[styles.sectionTitle, { color: '#F59E0B' }]}>
                    PENDING REQUESTS ({pendingIncoming.length})
                  </Text>
                  {pendingIncoming.map(c => (
                    <View
                      key={`in-${c.userId}`}
                      style={[
                        styles.rowCard,
                        {
                          backgroundColor: colors.backgroundCard,
                          borderColor: 'rgba(245, 158, 11, 0.4)',
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.avatarCircle,
                          { backgroundColor: 'rgba(245, 158, 11, 0.18)' },
                        ]}
                      >
                        <Text style={[styles.avatarText, { color: '#F59E0B' }]}>
                          {getInitials(c.name)}
                        </Text>
                      </View>
                      <View style={styles.rowInfo}>
                        <Text
                          style={[styles.rowName, { color: colors.textPrimary }]}
                          numberOfLines={1}
                        >
                          {c.name}
                        </Text>
                        {c.email ? (
                          <Text
                            style={[
                              styles.rowSub,
                              { color: colors.textSecondary },
                            ]}
                            numberOfLines={1}
                          >
                            {c.email}
                          </Text>
                        ) : null}
                      </View>
                      <View style={styles.rowActions}>
                        <TouchableOpacity
                          style={[
                            styles.pillBtn,
                            { backgroundColor: '#10B981' },
                          ]}
                          disabled={busyId === c.userId}
                          onPress={() => handleAccept(c)}
                        >
                          <Text style={styles.pillBtnText}>Accept</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            styles.iconActionBtn,
                            {
                              borderColor: 'rgba(239, 68, 68, 0.4)',
                              backgroundColor: 'rgba(239, 68, 68, 0.12)',
                            },
                          ]}
                          disabled={busyId === c.userId}
                          onPress={() => handleBlock(c)}
                          accessibilityLabel={`Block ${c.name}`}
                        >
                          <Feather name="slash" size={14} color="#EF4444" />
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}
                </View>
              )}

              {/* Mutual Contacts */}
              <View style={styles.section}>
                <Text
                  style={[
                    styles.sectionTitle,
                    { color: colors.textSecondary },
                  ]}
                >
                  CONVERSATIONS ({mutualContacts.length})
                </Text>
                {mutualContacts.length === 0 ? (
                  <View
                    style={[
                      styles.emptyCard,
                      {
                        backgroundColor: colors.backgroundCard,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Feather
                      name="users"
                      size={22}
                      color={colors.textMuted}
                    />
                    <Text
                      style={[
                        styles.emptyCardTitle,
                        { color: colors.textPrimary },
                      ]}
                    >
                      No conversations yet
                    </Text>
                    <Text
                      style={[
                        styles.emptyCardDesc,
                        { color: colors.textSecondary },
                      ]}
                    >
                      {searchQuery.trim()
                        ? 'No mutual contacts match your search.'
                        : 'Add and verify guardians in Profile. Once both sides accept, 1:1 safety chat appears here.'}
                    </Text>
                  </View>
                ) : (
                  mutualContacts.map(c => (
                    <TouchableOpacity
                      key={`m-${c.userId}`}
                      style={[
                        styles.rowCard,
                        {
                          backgroundColor: colors.backgroundCard,
                          borderColor: colors.border,
                        },
                      ]}
                      activeOpacity={0.8}
                      onPress={() =>
                        setChatPeer({ kind: 'direct', userId: c.userId, name: c.name })
                      }
                    >
                      <View
                        style={[
                          styles.avatarCircle,
                          { backgroundColor: 'rgba(56, 189, 248, 0.16)' },
                        ]}
                      >
                        <Text style={[styles.avatarText, { color: '#38BDF8' }]}>
                          {getInitials(c.name)}
                        </Text>
                      </View>
                      <View style={styles.rowInfo}>
                        <Text
                          style={[styles.rowName, { color: colors.textPrimary }]}
                          numberOfLines={1}
                        >
                          {c.name}
                        </Text>
                        <Text
                          style={[
                            styles.rowSub,
                            { color: colors.textSecondary },
                          ]}
                          numberOfLines={1}
                        >
                          {c.email || 'Tap to open direct safety chat'}
                        </Text>
                      </View>
                      <View style={styles.rowActions}>
                        <View
                          style={[
                            styles.pillBtn,
                            { backgroundColor: colors.primary },
                          ]}
                        >
                          <Feather
                            name="message-circle"
                            size={12}
                            color="#FFFFFF"
                          />
                          <Text style={styles.pillBtnText}>
                            {t('safe_walk_chat')}
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={[
                            styles.iconActionBtn,
                            {
                              borderColor: 'rgba(239, 68, 68, 0.3)',
                              backgroundColor: 'rgba(239, 68, 68, 0.08)',
                              opacity: busyId === c.userId ? 0.5 : 1,
                            },
                          ]}
                          disabled={busyId === c.userId}
                          onPress={() => handleBlock(c)}
                          accessibilityLabel={`Block ${c.name}`}
                        >
                          <Feather name="slash" size={14} color="#EF4444" />
                        </TouchableOpacity>
                      </View>
                    </TouchableOpacity>
                  ))
                )}
              </View>

              {/* Sent Requests */}
              {pendingOutgoing.length > 0 && (
                <View style={styles.section}>
                  <Text
                    style={[styles.sectionTitle, { color: colors.textMuted }]}
                  >
                    SENT REQUESTS ({pendingOutgoing.length})
                  </Text>
                  {pendingOutgoing.map(c => (
                    <View
                      key={`out-${c.userId}`}
                      style={[
                        styles.rowCard,
                        {
                          backgroundColor: colors.backgroundCard,
                          borderColor: colors.border,
                          opacity: 0.78,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.avatarCircle,
                          { backgroundColor: 'rgba(148, 163, 184, 0.16)' },
                        ]}
                      >
                        <Text
                          style={[
                            styles.avatarText,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {getInitials(c.name)}
                        </Text>
                      </View>
                      <View style={styles.rowInfo}>
                        <Text
                          style={[styles.rowName, { color: colors.textPrimary }]}
                          numberOfLines={1}
                        >
                          {c.name}
                        </Text>
                        <Text
                          style={[styles.rowSub, { color: colors.textMuted }]}
                          numberOfLines={1}
                        >
                          Awaiting acceptance
                        </Text>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </ScrollView>
          )}
        </>
      )}

      {chatPeer && (
        <ChatThreadModal
          visible={Boolean(chatPeer)}
          threadId={chatPeer.threadId}
          kind={chatPeer.kind}
          peerUserId={chatPeer.kind === 'direct' ? chatPeer.userId : undefined}
          refId={chatPeer.kind !== 'direct' ? chatPeer.refId : undefined}
          title={chatPeer.name}
          onClose={() => setChatPeer(null)}
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  title: { fontSize: 20, fontWeight: '900' },
  subtitle: { fontSize: 12, marginTop: 2 },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  noticeText: { flex: 1, fontSize: 11, fontWeight: '600' },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 6,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    height: 42,
  },
  searchInput: { flex: 1, fontSize: 13.5, paddingVertical: 0 },
  errorBanner: {
    marginHorizontal: 16,
    marginVertical: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  errorText: { flex: 1, color: '#FCA5A5', fontSize: 12, fontWeight: '600' },
  retryBtn: {
    backgroundColor: '#EF4444',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  retryText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  guestCtaBtn: {
    marginTop: 14,
    paddingHorizontal: 26,
    paddingVertical: 12,
    borderRadius: 12,
  },
  guestCtaBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  scrollContent: { padding: 16, gap: 16, paddingBottom: 28 },
  section: { gap: 8 },
  sectionTitle: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 2,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  avatarCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarText: { fontSize: 13, fontWeight: '900' },
  rowInfo: { flex: 1, minWidth: 0 },
  rowName: { fontSize: 14, fontWeight: '800' },
  rowSub: { fontSize: 11.5, marginTop: 1 },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  pillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  pillBtnText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' },
  iconActionBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: { fontSize: 17, fontWeight: '800', marginBottom: 6 },
  emptyDesc: { fontSize: 13, textAlign: 'center', lineHeight: 19 },
  emptyCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 20,
    alignItems: 'center',
    gap: 6,
  },
  emptyCardTitle: { fontSize: 14, fontWeight: '800', marginTop: 4 },
  emptyCardDesc: { fontSize: 12, textAlign: 'center', lineHeight: 17 },
});

export default ChatScreen;
