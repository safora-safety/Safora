import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChatContact } from '@safora/shared-types';
import { useTheme } from '../../theme/ThemeContext';
import { Feather } from '../common/Icon';
import { ChatService } from '../../services/chatService';
import { ChatThreadModal } from './ChatThreadModal';

interface ContactsModalProps {
  visible: boolean;
  onClose: () => void;
}

export const ContactsModal: React.FC<ContactsModalProps> = ({
  visible,
  onClose,
}) => {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [contacts, setContacts] = useState<ChatContact[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [chatPeer, setChatPeer] = useState<{
    userId: number;
    name: string;
  } | null>(null);

  const loadContacts = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await ChatService.listContacts();
      setContacts(list);
    } catch (err: any) {
      setLoadError(
        err?.response?.data?.message ||
          'Could not load contacts. Check your connection and try again.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (visible) {
      loadContacts();
    }
  }, [visible]);

  const handleAccept = async (contact: ChatContact) => {
    setBusyId(contact.userId);
    try {
      await ChatService.acceptContact(contact.userId);
      await loadContacts();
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
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block',
          style: 'destructive',
          onPress: async () => {
            setBusyId(contact.userId);
            try {
              await ChatService.blockContact(contact.userId);
              await loadContacts();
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

  const mutualContacts = contacts.filter(c => c.isMutual);
  const pendingIncoming = contacts.filter(
    c => !c.isMutual && c.incomingStatus === 'pending',
  );
  const pendingOutgoing = contacts.filter(
    c => !c.isMutual && c.outgoingStatus === 'pending' && c.incomingStatus !== 'pending',
  );

  return (
    <>
      <Modal
        visible={visible}
        transparent
        animationType="slide"
        onRequestClose={onClose}
      >
        <View style={styles.backdrop}>
          <View
            style={[
              styles.sheet,
              {
                backgroundColor: colors.backgroundCard,
                borderColor: colors.border,
                paddingBottom: Math.max(insets.bottom, 16),
              },
            ]}
          >
            <View style={styles.header}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.title, { color: colors.textPrimary }]}>
                  Mutual Contacts
                </Text>
                <Text style={{ fontSize: 11, color: colors.textSecondary }}>
                  1:1 messaging unlocks once both users accept
                </Text>
              </View>
              <TouchableOpacity onPress={onClose} accessibilityLabel="Close contacts modal">
                <Feather name="x" size={20} color={colors.textMuted} />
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
                  style={[styles.btn, { backgroundColor: colors.primary }]}
                  onPress={loadContacts}
                >
                  <Feather name="refresh-cw" size={13} color="#FFFFFF" />
                  <Text style={styles.btnText}>Retry</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ gap: 10, paddingBottom: 12 }}
              >
                {pendingIncoming.length > 0 && (
                  <>
                    <Text style={[styles.sectionTitle, { color: '#F59E0B' }]}>
                      PENDING REQUESTS ({pendingIncoming.length})
                    </Text>
                    {pendingIncoming.map(c => (
                      <View
                        key={`in-${c.userId}`}
                        style={[
                          styles.row,
                          {
                            backgroundColor: colors.backgroundInput,
                            borderColor: 'rgba(245, 158, 11, 0.45)',
                          },
                        ]}
                      >
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 14 }} numberOfLines={1}>
                            {c.name}
                          </Text>
                          {c.email ? (
                            <Text style={{ color: colors.textSecondary, fontSize: 11 }} numberOfLines={1}>
                              {c.email}
                            </Text>
                          ) : null}
                        </View>
                        <TouchableOpacity
                          style={[styles.btn, { backgroundColor: '#10B981' }]}
                          disabled={busyId === c.userId}
                          onPress={() => handleAccept(c)}
                        >
                          <Text style={styles.btnText}>Accept</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            styles.btn,
                            {
                              backgroundColor: 'rgba(239, 68, 68, 0.14)',
                              borderColor: 'rgba(239, 68, 68, 0.4)',
                              borderWidth: 1,
                            },
                          ]}
                          disabled={busyId === c.userId}
                          onPress={() => handleBlock(c)}
                        >
                          <Text style={[styles.btnText, { color: '#EF4444' }]}>
                            Block
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                  </>
                )}

                <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                  CONNECTED ({mutualContacts.length})
                </Text>
                {mutualContacts.length === 0 ? (
                  <Text
                    style={{
                      color: colors.textMuted,
                      fontSize: 12.5,
                      textAlign: 'center',
                      paddingVertical: 14,
                    }}
                  >
                    No mutual contacts yet. Accepted guardians appear here once
                    both sides connect.
                  </Text>
                ) : (
                  mutualContacts.map(c => (
                    <View
                      key={`m-${c.userId}`}
                      style={[
                        styles.row,
                        {
                          backgroundColor: colors.backgroundInput,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ color: colors.textPrimary, fontWeight: '800', fontSize: 14 }} numberOfLines={1}>
                          {c.name}
                        </Text>
                        {c.email ? (
                          <Text style={{ color: colors.textSecondary, fontSize: 11 }} numberOfLines={1}>
                            {c.email}
                          </Text>
                        ) : null}
                      </View>
                      <TouchableOpacity
                        style={[styles.btn, { backgroundColor: colors.primary }]}
                        onPress={() => setChatPeer({ userId: c.userId, name: c.name })}
                      >
                        <Feather name="message-circle" size={13} color="#FFFFFF" />
                        <Text style={styles.btnText}>Chat</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={{ padding: 6 }}
                        onPress={() => handleBlock(c)}
                        accessibilityLabel={`Block ${c.name}`}
                      >
                        <Feather name="slash" size={15} color="#EF4444" />
                      </TouchableOpacity>
                    </View>
                  ))
                )}

                {pendingOutgoing.length > 0 && (
                  <>
                    <Text style={[styles.sectionTitle, { color: colors.textMuted }]}>
                      SENT REQUESTS ({pendingOutgoing.length})
                    </Text>
                    {pendingOutgoing.map(c => (
                      <View
                        key={`out-${c.userId}`}
                        style={[
                          styles.row,
                          {
                            backgroundColor: colors.backgroundInput,
                            borderColor: colors.border,
                            opacity: 0.75,
                          },
                        ]}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={{ color: colors.textPrimary, fontWeight: '700', fontSize: 13 }}>
                            {c.name}
                          </Text>
                          <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                            Awaiting acceptance
                          </Text>
                        </View>
                      </View>
                    ))}
                  </>
                )}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {chatPeer && (
        <ChatThreadModal
          visible={Boolean(chatPeer)}
          kind="direct"
          peerUserId={chatPeer.userId}
          title={chatPeer.name}
          onClose={() => setChatPeer(null)}
        />
      )}
    </>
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
    maxHeight: '82%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  title: { fontSize: 17, fontWeight: '800' },
  center: { paddingVertical: 40, alignItems: 'center' },
  sectionTitle: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginTop: 6,
  },
  row: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  btnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
});

export default ContactsModal;
