import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  StatusBar,
  Alert,
  Linking,
  RefreshControl,
  Platform,
  TextInput,
  Image,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useNavigation } from '@react-navigation/native';
import { useAuthStore } from '../store/authStore';
import { AuthService } from '../services/authService';
import {
  formatDeletionDate,
  pickAvatarFromLibrary,
} from '../utils/avatarPicker';
import { EditProfileModal } from '../components/profile/EditProfileModal';
import {
  ContactModal,
  EditableContact,
} from '../components/emergency/ContactModal';
import { MedicalNotesCard } from '../components/profile/MedicalNotesCard';
import { MedicalCardModal } from '../components/profile/MedicalCardModal';
import { MedicalCardService } from '../services/medicalCardService';
import { MedicalCardData } from '@safora/shared-types';
import { HelplinesSection } from '../components/profile/HelplinesSection';
import { ContactsModal } from '../components/chat/ContactsModal';
import { useTheme } from '../theme/ThemeContext';
import { useLanguage } from '../i18n/LanguageContext';
import { SosService } from '../services/sosService';
import { getCurrentCoordinates } from '../services/locationService';
import {
  mapEligibleSmsContacts,
  syncNativeSosConfig,
} from '../services/nativeTriggersService';
import { Feather } from '../components/common/Icon';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';

interface Contact {
  id: string;
  name: string;
  relationship: string;
  phone: string;
  email?: string;
  hasSaforaAccount?: boolean;
  status?: 'pending' | 'accepted' | 'declined' | 'revoked';
  guardianUserId?: string | number | null;
  priorityTier?: 1 | 2 | 3;
  isHelpline?: boolean;
}

const CONTACTS_STORAGE_KEY = '@safora_custom_emergency_contacts';

interface ProfileScreenProps {
  isFocused?: boolean;
  initialGuardianTab?: 'guardians' | 'escorting';
  guardianTabSeq?: number;
}

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  isFocused = true,
  initialGuardianTab,
  guardianTabSeq,
}) => {
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? StatusBar.currentHeight || 28 : 0,
  );
  const navigation = useNavigation<any>();
  const { user, isGuest, logout, setUser } = useAuthStore();
  const { colors, isDark } = useTheme();
  const { t } = useLanguage();

  const [showEditModal, setShowEditModal] = useState(false);
  const [isUpdatingAvatar, setIsUpdatingAvatar] = useState(false);
  const [avatarLoadError, setAvatarLoadError] = useState(false);
  const [isCancellingDeletion, setIsCancellingDeletion] = useState(false);
  const [showMedicalModal, setShowMedicalModal] = useState(false);
  const [medicalCard, setMedicalCard] = useState<MedicalCardData | null>(null);
  const [showContactModal, setShowContactModal] = useState(false);
  const [showMutualContactsModal, setShowMutualContactsModal] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [editingContact, setEditingContact] = useState<EditableContact | null>(
    null,
  );
  const [customContacts, setCustomContacts] = useState<Contact[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState<number>(0);
  const [activeGuardianTab, setActiveGuardianTab] = useState<
    'guardians' | 'escorting'
  >('guardians');

  useEffect(() => {
    if (!guardianTabSeq || !initialGuardianTab) return;
    setActiveGuardianTab(initialGuardianTab);
  }, [initialGuardianTab, guardianTabSeq]);
  const [pendingRequests, setPendingRequests] = useState<any[]>([]);
  const [escortWards, setEscortWards] = useState<any[]>([]);
  const [isRespondingRequest, setIsRespondingRequest] = useState<
    string | number | null
  >(null);
  const [inviteCodeInput, setInviteCodeInput] = useState('');
  const [isAcceptingInvite, setIsAcceptingInvite] = useState(false);
  const [resendingInviteId, setResendingInviteId] = useState<string | null>(
    null,
  );

  const fetchHandshakeData = async () => {
    if (isGuest || !user) return;
    const expectedUserId = String(user.id);
    try {
      const [reqs, wards] = await Promise.all([
        SosService.getPendingRequests(),
        SosService.getWards(),
      ]);
      const currentUserId = useAuthStore.getState().user?.id;
      if (!currentUserId || String(currentUserId) !== expectedUserId) return;
      setPendingRequests(reqs);
      setEscortWards(wards);
    } catch {}
  };

  const syncContactsNative = (list: Contact[]) => {
    const { token, user: activeUser } = useAuthStore.getState();
    if (!token || isGuest) return;
    syncNativeSosConfig({
      token,
      userName: activeUser?.name ?? null,
      contacts: mapEligibleSmsContacts(list),
    }).catch(() => {});
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      if (isGuest || !user) {
        setUnreadNotifications(0);
        return;
      }
      const expectedUserId = String(user.id);
      const isSameUser = () => {
        const currentUserId = useAuthStore.getState().user?.id;
        return Boolean(
          currentUserId && String(currentUserId) === expectedUserId,
        );
      };
      const notifs = await SosService.getNotifications();
      if (!isSameUser()) return;
      setUnreadNotifications(notifs.filter(n => !n.isRead).length);
      MedicalCardService.getMyCard()
        .then(card => {
          if (isSameUser()) setMedicalCard(card);
        })
        .catch(() => {});
      await fetchHandshakeData();
      if (!isSameUser()) return;
      const dbContacts = await SosService.getContacts();
      if (!isSameUser()) return;
      const userOnly = dbContacts.filter(
        c =>
          !String(c.id).startsWith('police-') &&
          !String(c.id).startsWith('ambulance-'),
      );
      if (userOnly.length > 0) {
        const mapped: Contact[] = userOnly.map(c => ({
          id: String(c.id),
          name: c.name,
          phone: c.phone,
          email: c.email,
          hasSaforaAccount: c.hasSaforaAccount,
          status: c.status,
          guardianUserId: c.guardianUserId,
          priorityTier: c.priorityTier || 1,
          relationship: c.relationship || 'Guardian',
          isHelpline: false,
        }));
        setCustomContacts(mapped);
        syncContactsNative(mapped);
        await AsyncStorage.setItem(
          CONTACTS_STORAGE_KEY,
          JSON.stringify(mapped),
        );
      } else {
        setCustomContacts([]);
        syncContactsNative([]);
        await AsyncStorage.removeItem(CONTACTS_STORAGE_KEY);
      }
    } catch {
      // Preserve cached contacts on network/API failure
    } finally {
      setRefreshing(false);
    }
  };

  // Monitor unread safety notifications for bell counter badge (stack focus + tab focus)
  useEffect(() => {
    const fetchUnread = async () => {
      if (isGuest || !user) {
        setUnreadNotifications(0);
        return;
      }
      try {
        const notifs = await SosService.getNotifications();
        const unread = notifs.filter(n => !n.isRead).length;
        setUnreadNotifications(unread);
      } catch {}
    };
    if (isFocused) {
      fetchUnread();
    }
    const unsub = navigation.addListener('focus', fetchUnread);
    return unsub;
  }, [navigation, isGuest, user, isFocused]);

  useEffect(() => {
    setMedicalCard(null);
    if (isGuest || !user) {
      return;
    }
    let cancelled = false;
    MedicalCardService.getMyCard()
      .then(card => {
        if (!cancelled) setMedicalCard(card);
      })
      .catch(err => {
        if (!cancelled) {
          console.warn('[Profile] Failed loading medical card:', err?.message || err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id, isGuest]);

  // Load custom contacts from persistent storage and sync from database
  useEffect(() => {
    let cancelled = false;
    const expectedUserId = user?.id != null ? String(user.id) : null;
    const isStale = () => {
      if (cancelled) return true;
      const currentUserId = useAuthStore.getState().user?.id;
      return String(currentUserId ?? '') !== String(expectedUserId ?? '');
    };

    const loadAndSyncContacts = async () => {
      if (isGuest || !user) {
        setCustomContacts([]);
        setPendingRequests([]);
        setEscortWards([]);
        return;
      }

      try {
        const stored = await AsyncStorage.getItem(CONTACTS_STORAGE_KEY);
        if (isStale()) return;
        if (stored !== null) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed)) {
            setCustomContacts(parsed);
          }
        } else {
          setCustomContacts([]);
        }
      } catch {
        if (!isStale()) {
          setCustomContacts([]);
        }
      } finally {
        // Done loading contacts
      }

      // If logged in, sync with PostgreSQL database
      if (!isGuest && user && !isStale()) {
        try {
          fetchHandshakeData();
          const dbContacts = await SosService.getContacts();
          if (isStale()) return;
          const userOnly = dbContacts.filter(
            c =>
              !String(c.id).startsWith('police-') &&
              !String(c.id).startsWith('ambulance-'),
          );
          if (userOnly.length > 0) {
            const mapped: Contact[] = userOnly.map(c => ({
              id: String(c.id),
              name: c.name,
              phone: c.phone,
              email: c.email,
              hasSaforaAccount: c.hasSaforaAccount,
              status: c.status,
              guardianUserId: c.guardianUserId,
              priorityTier: c.priorityTier || 1,
              relationship: c.relationship || 'Guardian',
              isHelpline: false,
            }));
            setCustomContacts(mapped);
            syncContactsNative(mapped);
            await AsyncStorage.setItem(
              CONTACTS_STORAGE_KEY,
              JSON.stringify(mapped),
            );
          } else {
            setCustomContacts([]);
            syncContactsNative([]);
            await AsyncStorage.removeItem(CONTACTS_STORAGE_KEY);
          }
        } catch {
          // Keep local list if offline
        }
      }
    };

    loadAndSyncContacts();
    return () => {
      cancelled = true;
    };
  }, [user?.id, isGuest]);

  const saveCustomContacts = async (updated: Contact[]) => {
    setCustomContacts(updated);
    try {
      await AsyncStorage.setItem(CONTACTS_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // Ignore storage error
    }
    syncContactsNative(updated);
  };

  const handleRespondRequest = async (
    requestId: string | number,
    action: 'accept' | 'decline',
    wardName: string,
  ) => {
    setIsRespondingRequest(requestId);
    try {
      const result = await SosService.respondToRequest(requestId, action);
      if (result.ok) {
        Alert.alert(
          action === 'accept'
            ? 'Guardian Request Accepted'
            : 'Request Declined',
          action === 'accept'
            ? `You are now an active Safety Guardian for ${wardName}. You will receive their live Safe Walk escorts and emergency alerts.`
            : `Guardian request from ${wardName} was declined.`,
        );
        fetchHandshakeData();
      } else if (result.status === 403 && action === 'accept') {
        Alert.alert(
          'Verify Your Email First',
          result.message ||
            'Please verify your email address before accepting a guardian invitation.',
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Verify Email',
              onPress: () => navigation.navigate('VerifyEmail'),
            },
          ],
        );
      } else {
        Alert.alert(
          'Request Failed',
          result.message ||
            `Could not ${action} the guardian request from ${wardName}. Please try again.`,
        );
      }
    } catch {
      Alert.alert(
        'Error',
        'Failed to update request. Please check connection.',
      );
    } finally {
      setIsRespondingRequest(null);
    }
  };

  const handleBlockRequest = (requestId: string | number, wardName: string) => {
    Alert.alert(
      "I Don't Know This Person",
      `Revoke this request and block future guardian invitations from ${wardName}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block Sender',
          style: 'destructive',
          onPress: async () => {
            setIsRespondingRequest(requestId);
            try {
              await SosService.blockGuardianLink(requestId);
              Alert.alert(
                'Sender Blocked',
                `${wardName} can no longer send you guardian invitations.`,
              );
              fetchHandshakeData();
            } catch (err: any) {
              Alert.alert(
                'Error',
                err?.response?.data?.message || 'Could not block sender.',
              );
            } finally {
              setIsRespondingRequest(null);
            }
          },
        },
      ],
    );
  };

  const handleLeaveWard = (linkId: string | number, wardName: string) => {
    Alert.alert(
      'Step Down as Guardian',
      `Stop receiving Safe Walk updates and SOS alerts from ${wardName}? They will be notified.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Leave',
          style: 'destructive',
          onPress: async () => {
            setIsRespondingRequest(linkId);
            try {
              await SosService.leaveGuardianLink(linkId);
              fetchHandshakeData();
            } catch (err: any) {
              Alert.alert(
                'Error',
                err?.response?.data?.message ||
                  'Could not leave this guardian link.',
              );
            } finally {
              setIsRespondingRequest(null);
            }
          },
        },
      ],
    );
  };

  const handleResendInvite = async (contact: Contact) => {
    if (resendingInviteId === contact.id) return;
    setResendingInviteId(contact.id);
    try {
      const res = await SosService.resendContactInvite(contact.id);
      Alert.alert(
        'Invitation Resent',
        res.message || `Reminder sent to ${contact.name}.`,
      );
    } catch (err: any) {
      Alert.alert(
        'Cannot Resend Yet',
        err?.response?.data?.message ||
          err?.message ||
          'Please wait before resending this invitation.',
      );
    } finally {
      setResendingInviteId(prev => (prev === contact.id ? null : prev));
    }
  };

  const handleAcceptInviteCode = async () => {
    const trimmed = inviteCodeInput.trim();
    if (!trimmed) {
      Alert.alert('Missing Code', 'Paste the invite code from your email.');
      return;
    }
    setIsAcceptingInvite(true);
    try {
      const res = await SosService.acceptGuardianInvite(trimmed);
      setInviteCodeInput('');
      Alert.alert(
        'Invitation Accepted',
        res.message || 'You are now an active Safety Guardian.',
      );
      fetchHandshakeData();
    } catch (err: any) {
      const status = err?.response?.status;
      const msg =
        err?.response?.data?.message ||
        'Could not accept invite code. Please check it and try again.';
      if (status === 403) {
        Alert.alert('Verify Your Email First', msg, [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Verify Email',
            onPress: () => navigation.navigate('VerifyEmail'),
          },
        ]);
      } else {
        Alert.alert('Invite Error', msg);
      }
    } finally {
      setIsAcceptingInvite(false);
    }
  };

  const handleOpenAddModal = () => {
    if (isGuest) {
      Alert.alert(
        'Sign In Required',
        'To save personal emergency guardians and activate family tracking loops, please sign in or register an account.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Sign In / Switch Account',
            onPress: () => (navigation as any).navigate('AccountSelect'),
          },
        ],
      );
      return;
    }
    setEditingContact(null);
    setShowContactModal(true);
  };

  const handleOpenEditModal = (contact: Contact) => {
    if (isGuest) {
      Alert.alert(
        'Sign In Required',
        'Emergency guardian settings are available for registered accounts.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Sign In / Switch Account',
            onPress: () => (navigation as any).navigate('AccountSelect'),
          },
        ],
      );
      return;
    }
    setEditingContact(contact);
    setShowContactModal(true);
  };

  const handleDeleteContact = (contact: Contact) => {
    Alert.alert(
      'Delete Emergency Contact',
      `Are you sure you want to permanently delete ${contact.name}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            // If real contact exists in DB, delete from backend first so failures don't desync silently
            if (
              !isGuest &&
              user &&
              !contact.id.startsWith('family-') &&
              !contact.id.startsWith('custom-')
            ) {
              try {
                await SosService.deleteContact(contact.id);
              } catch (err: any) {
                Alert.alert(
                  'Delete Failed',
                  err?.response?.data?.message ||
                    err?.message ||
                    `Could not remove ${contact.name} from the server. Please check your connection and try again.`,
                );
                return;
              }
            }

            const updated = customContacts.filter(c => c.id !== contact.id);
            await saveCustomContacts(updated);

            Alert.alert(
              'Contact Removed',
              `${contact.name} was permanently removed.`,
            );
          },
        },
      ],
    );
  };

  const handleSaveContact = async (savedData: {
    id?: string;
    name: string;
    phone: string;
    email?: string;
    relationship: string;
    priorityTier?: 1 | 2 | 3;
  }) => {
    let hasAccount = false;
    if (savedData.email) {
      const checkRes = await SosService.checkGuardian(savedData.email);
      hasAccount = !checkRes.error && checkRes.exists;
    }

    if (savedData.id) {
      // Edit existing
      let assignedId = savedData.id;
      let dbContactResult: any = null;
      if (
        !isGuest &&
        user &&
        !savedData.id.startsWith('family-') &&
        !savedData.id.startsWith('custom-')
      ) {
        try {
          const dbContact = await SosService.updateContact(savedData.id, {
            name: savedData.name,
            phone: savedData.phone,
            email: savedData.email,
            relationship: savedData.relationship,
            priorityTier: savedData.priorityTier,
          });
          dbContactResult = dbContact;
          if (dbContact && dbContact.hasSaforaAccount !== undefined) {
            hasAccount = dbContact.hasSaforaAccount;
          }
        } catch (err: any) {
          const msg =
            err?.response?.data?.message ||
            err?.message ||
            'Could not update contact on the server. Please check your connection and try again.';
          Alert.alert('Update Failed', msg);
          throw new Error(msg);
        }
      } else if (
        !isGuest &&
        user &&
        (savedData.id.startsWith('family-') ||
          savedData.id.startsWith('custom-'))
      ) {
        // Upgrade local fallback contact to persistent PostgreSQL contact
        try {
          const dbContact = await SosService.addContact({
            name: savedData.name,
            phone: savedData.phone,
            email: savedData.email,
            relationship: savedData.relationship,
            priorityTier: savedData.priorityTier,
          });
          if (!dbContact || !dbContact.id) {
            throw new Error('Server did not return a saved contact record.');
          }
          dbContactResult = dbContact;
          assignedId = String(dbContact.id);
          if (dbContact.hasSaforaAccount !== undefined) {
            hasAccount = dbContact.hasSaforaAccount;
          }
        } catch (err: any) {
          const msg =
            err?.response?.data?.message ||
            err?.message ||
            'Could not save contact to the server. Please check your connection and try again.';
          Alert.alert('Save Failed', msg);
          throw new Error(msg);
        }
      }

      const updated = customContacts.map(c =>
        c.id === savedData.id
          ? {
              ...c,
              id: assignedId,
              name: savedData.name,
              phone: savedData.phone,
              email: savedData.email,
              hasSaforaAccount:
                dbContactResult?.hasSaforaAccount !== undefined
                  ? dbContactResult.hasSaforaAccount
                  : hasAccount,
              status:
                dbContactResult && 'status' in dbContactResult
                  ? dbContactResult.status
                  : c.status,
              guardianUserId:
                dbContactResult && 'guardianUserId' in dbContactResult
                  ? dbContactResult.guardianUserId
                  : c.guardianUserId,
              priorityTier:
                dbContactResult?.priorityTier ??
                savedData.priorityTier ??
                c.priorityTier ??
                1,
              relationship: savedData.relationship,
            }
          : c,
      );
      await saveCustomContacts(updated);
      Alert.alert(
        'Contact Updated',
        `${savedData.name}'s details have been saved.${
          dbContactResult?.status === 'accepted'
            ? '\n\nAccepted verified guardian — in-app alerts are active.'
            : hasAccount
              ? '\n\nVerified Safora account found! Invitation sent — live alerts activate once they accept.'
              : '\n\nGuardian can be alerted via manual SMS composer (email invite sent if email was provided).'
        }`,
      );
    } else {
      // Add new contact - save to PostgreSQL database if logged in
      let assignedId = `custom-${Date.now()}`;
      let dbContactResult: any = null;
      if (!isGuest && user) {
        try {
          const dbContact = await SosService.addContact({
            name: savedData.name,
            phone: savedData.phone,
            email: savedData.email,
            relationship: savedData.relationship,
            priorityTier: savedData.priorityTier,
          });
          if (!dbContact || !dbContact.id) {
            throw new Error('Server did not return a saved contact record.');
          }
          dbContactResult = dbContact;
          assignedId = String(dbContact.id);
          if (dbContact.hasSaforaAccount !== undefined) {
            hasAccount = dbContact.hasSaforaAccount;
          }
        } catch (err: any) {
          const msg =
            err?.response?.data?.message ||
            err?.message ||
            'Could not save guardian to the server. Please check your connection and try again.';
          Alert.alert('Add Contact Failed', msg);
          throw new Error(msg);
        }
      }

      const newContact: Contact = {
        id: assignedId,
        name: savedData.name,
        phone: savedData.phone,
        email: savedData.email,
        hasSaforaAccount:
          dbContactResult?.hasSaforaAccount !== undefined
            ? dbContactResult.hasSaforaAccount
            : hasAccount,
        status: dbContactResult?.status,
        guardianUserId: dbContactResult?.guardianUserId,
        priorityTier:
          dbContactResult?.priorityTier ?? savedData.priorityTier ?? 1,
        relationship: savedData.relationship,
        isHelpline: false,
      };
      const updated = [...customContacts, newContact];
      await saveCustomContacts(updated);
      Alert.alert(
        'Guardian Added',
        `${savedData.name} has been added to your emergency network.${
          hasAccount
            ? '\n\nVerified Safora account found! Invitation sent — live alerts activate once they accept.'
            : '\n\nManual SMS composer only until they join Safora with a verified email and accept your invite.'
        }`,
      );
    }
  };

  const testAlert = async (contact: Contact) => {
    if (contact.isHelpline) {
      Alert.alert(
        `Direct Call: ${contact.name}`,
        `Emergency helpline: ${contact.phone}\nWould you like to dial this number now?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Call Now',
            onPress: () => Linking.openURL(`tel:${contact.phone}`),
          },
        ],
      );
      return;
    }

    const cleanPhone = contact.phone
      ? contact.phone.replace(/[^\d+]/g, '')
      : '';
    let locationText = 'Location unavailable (enable GPS)';
    try {
      const liveCoords = await Promise.race([
        getCurrentCoordinates({ skipGeocode: true }),
        new Promise<null>(resolve => setTimeout(() => resolve(null), 3500)),
      ]);
      if (
        liveCoords &&
        liveCoords.isLive &&
        Number.isFinite(liveCoords.latitude) &&
        Number.isFinite(liveCoords.longitude)
      ) {
        locationText = `https://maps.google.com/?q=${liveCoords.latitude.toFixed(5)},${liveCoords.longitude.toFixed(5)}`;
      }
    } catch {}
    const drillMsg = `[SAFORA SAFETY DRILL] Test SOS alert from your emergency contact. All safe! Live GPS: ${locationText} - Sent via SAFORA`;

    // If contact has a registered Safora account/email, dispatch in-app push drill first
    if (contact.hasSaforaAccount || contact.email) {
      try {
        const res = await SosService.testGuardian({
          contactId: contact.id,
        });

        if (res.deliveredToApp) {
          Alert.alert(
            'Safety Drill Dispatched',
            `${res.message}\n\nWould you also like to open your SMS app to send a test message to ${contact.name} (${contact.phone})?`,
            [
              { text: 'Done', style: 'cancel' },
              {
                text: 'Test SMS Too',
                onPress: () => {
                  if (cleanPhone) {
                    Linking.openURL(
                      `sms:${cleanPhone}?body=${encodeURIComponent(drillMsg)}`,
                    ).catch(() => {
                      Linking.openURL(
                        `sms:?body=${encodeURIComponent(drillMsg)}`,
                      );
                    });
                  }
                },
              },
            ],
          );
          return;
        }
      } catch {
        // Fall through to SMS test
      }
    }

    // Direct Cellular SMS Test for personal contacts
    Alert.alert(
      'Send Test SOS SMS',
      `Ready to test SOS delivery to ${contact.name} (${contact.phone}).\n\nThis will open your SMS messaging app with a pre-filled safety drill alert with live coordinates.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Send Test SMS',
          onPress: () => {
            if (cleanPhone) {
              Linking.openURL(
                `sms:${cleanPhone}?body=${encodeURIComponent(drillMsg)}`,
              ).catch(() => {
                Linking.openURL(`sms:?body=${encodeURIComponent(drillMsg)}`);
              });
            } else {
              Alert.alert(
                'Missing Phone Number',
                'Please update this contact with a valid phone number.',
              );
            }
          },
        },
      ],
    );
  };

  useEffect(() => {
    setAvatarLoadError(false);
  }, [user?.avatarUrl]);

  const handleUploadNewAvatar = async () => {
    if (!user || isGuest) return;
    const pick = await pickAvatarFromLibrary();
    if (pick.status === 'cancelled') return;
    if (pick.status === 'error') {
      Alert.alert('Photo Selection', pick.message);
      return;
    }
    setIsUpdatingAvatar(true);
    try {
      const res = await AuthService.uploadAvatar(pick.asset);
      await setUser({
        ...user,
        ...(res.user || {}),
        avatarUrl: res.avatarUrl,
      });
      setAvatarLoadError(false);
      Alert.alert('Photo Updated', 'Your profile photo has been updated.');
    } catch (err: any) {
      Alert.alert(
        'Upload Failed',
        err?.message || 'Could not upload profile photo. Please try again.',
      );
    } finally {
      setIsUpdatingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!user || isGuest || !user.avatarUrl) return;
    setIsUpdatingAvatar(true);
    try {
      const res = await AuthService.removeAvatar();
      await setUser({
        ...user,
        ...(res.user || {}),
        avatarUrl: undefined,
        avatar_url: null,
      });
      Alert.alert('Photo Removed', 'Your profile photo has been removed.');
    } catch (err: any) {
      Alert.alert(
        'Remove Failed',
        err?.message || 'Could not remove profile photo. Please try again.',
      );
    } finally {
      setIsUpdatingAvatar(false);
    }
  };

  const handleAvatarPress = () => {
    if (isGuest || !user) {
      Alert.alert(
        'Sign In Required',
        'Please sign in with a citizen account to set a profile photo.',
      );
      return;
    }
    if (user.avatarUrl) {
      Alert.alert('Profile Photo', 'Update or remove your profile photo.', [
        { text: 'Change Photo', onPress: () => handleUploadNewAvatar() },
        {
          text: 'Remove Photo',
          style: 'destructive',
          onPress: () => handleRemoveAvatar(),
        },
        { text: 'Cancel', style: 'cancel' },
      ]);
    } else {
      handleUploadNewAvatar();
    }
  };

  const handleCancelDeletionRequest = async () => {
    if (!user || isGuest) return;
    setIsCancellingDeletion(true);
    try {
      const res = await AuthService.cancelAccountDeletion();
      await setUser({
        ...user,
        ...(res.user || {}),
        deletionStatus: 'none',
        deletion_status: 'none',
        deletionScheduledFor: null,
        deletion_scheduled_for: null,
        deletionRequestedAt: null,
        deletion_requested_at: null,
      });
      Alert.alert(
        'Deletion Cancelled',
        res.message || 'Your account is active and will not be deleted.',
      );
    } catch (err: any) {
      Alert.alert(
        'Could Not Cancel',
        err?.message ||
          'Failed to cancel deletion request. Please try again.',
      );
    } finally {
      setIsCancellingDeletion(false);
    }
  };

  const handleLogout = () => {
    Alert.alert('Sign Out', 'Are you sure you want to sign out of SAFORA?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: async () => {
          await logout();
        },
      },
    ]);
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {/* Top Header with Dedicated Settings Button */}
      <View
        style={[
          styles.header,
          {
            backgroundColor: colors.backgroundCard,
            borderBottomColor: colors.border,
            paddingTop: topInset + 10,
          },
        ]}
      >
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
            {t('profile_title')}
          </Text>
          <Text
            style={[styles.headerSubtitle, { color: colors.textSecondary }]}
          >
            {t('profile_subtitle')}
          </Text>
        </View>

        {/* Header Action Buttons: Notifications Bell & Settings */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {/* Notification Bell Button */}
          <TouchableOpacity
            style={[
              styles.settingsIconBtn,
              {
                backgroundColor: colors.backgroundInput,
                borderColor:
                  unreadNotifications > 0 ? '#EF4444' : colors.border,
                position: 'relative',
              },
            ]}
            onPress={() => {
              if (isGuest) {
                Alert.alert(
                  'Sign In Required',
                  'Sign in to receive SOS notifications and safety alerts from your trusted circle.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Sign In',
                      onPress: () => navigation.navigate('AccountSelect'),
                    },
                  ],
                );
                return;
              }
              navigation.navigate('Notifications');
            }}
            activeOpacity={0.8}
          >
            <Feather name="bell" size={18} color={colors.textPrimary} />
            {unreadNotifications > 0 && (
              <View style={styles.bellBadge}>
                <Text style={styles.bellBadgeText}>
                  {unreadNotifications > 9 ? '9+' : unreadNotifications}
                </Text>
              </View>
            )}
          </TouchableOpacity>

          {/* Dedicated Settings Button */}
          <TouchableOpacity
            style={[
              styles.settingsIconBtn,
              {
                backgroundColor: colors.backgroundInput,
                borderColor: colors.border,
              },
            ]}
            onPress={() => navigation.navigate('Settings')}
            activeOpacity={0.8}
          >
            <Feather name="settings" size={18} color={colors.textPrimary} />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingBottom:
              40 + (Platform.OS === 'android' ? keyboardHeight : 0),
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
      >
        {/* Pending 7-Day Account Deletion Banner */}
        {!isGuest && user?.deletionStatus === 'pending_review' && (
          <View
            style={[
              styles.deletionBanner,
              {
                backgroundColor: isDark
                  ? 'rgba(245, 158, 11, 0.14)'
                  : 'rgba(245, 158, 11, 0.12)',
                borderColor: 'rgba(245, 158, 11, 0.5)',
              },
            ]}
          >
            <View style={styles.deletionBannerHeader}>
              <Feather name="alert-triangle" size={16} color="#F59E0B" />
              <Text style={styles.deletionBannerTitle}>
                Deletion Request Pending Review
              </Text>
            </View>
            <Text
              style={[
                styles.deletionBannerBody,
                { color: colors.textSecondary },
              ]}
            >
              Scheduled for {formatDeletionDate(user.deletionScheduledFor)}{' '}
              (7-day grace period). You can cancel anytime before an admin
              approves permanent deletion.
            </Text>
            <TouchableOpacity
              style={[
                styles.deletionCancelBtn,
                { opacity: isCancellingDeletion ? 0.65 : 1 },
              ]}
              onPress={handleCancelDeletionRequest}
              disabled={isCancellingDeletion}
              activeOpacity={0.85}
            >
              {isCancellingDeletion ? (
                <ActivityIndicator size="small" color="#0F172A" />
              ) : (
                <Text style={styles.deletionCancelBtnText}>
                  Cancel Deletion Request
                </Text>
              )}
            </TouchableOpacity>
          </View>
        )}

        {/* Verify Email Banner (ACC-2) */}
        {!isGuest &&
          user &&
          !user.emailVerified &&
          !user.emailVerifiedAt && (
            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                backgroundColor: 'rgba(245, 158, 11, 0.14)',
                borderWidth: 1,
                borderColor: 'rgba(245, 158, 11, 0.4)',
                borderRadius: 14,
                padding: 12,
                marginBottom: 14,
              }}
              onPress={() => navigation.navigate('VerifyEmail')}
              activeOpacity={0.8}
            >
              <Feather name="mail" size={18} color="#F59E0B" />
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    color: isDark ? '#FBBF24' : '#B45309',
                    fontSize: 13,
                    fontWeight: '800',
                  }}
                >
                  Verify your email address
                </Text>
                <Text
                  style={{
                    color: colors.textSecondary,
                    fontSize: 11,
                    marginTop: 2,
                  }}
                >
                  Required for password recovery and guardian invitations. Tap
                  to enter your 6-digit code.
                </Text>
              </View>
              <Feather name="chevron-right" size={18} color="#F59E0B" />
            </TouchableOpacity>
          )}

        {/* Profile Card */}
        <View
          style={[
            styles.profileCard,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          <TouchableOpacity
            style={styles.avatarTouchWrap}
            onPress={handleAvatarPress}
            disabled={isUpdatingAvatar || isGuest}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Change profile photo"
          >
            <View
              style={[
                styles.avatarCircle,
                { backgroundColor: isGuest ? '#F59E0B' : colors.primary },
              ]}
            >
              {user?.avatarUrl && !avatarLoadError ? (
                <Image
                  source={{ uri: user.avatarUrl }}
                  style={styles.avatarImage}
                  onError={() => setAvatarLoadError(true)}
                />
              ) : isGuest ? (
                <Feather name="user" size={24} color="#FFFFFF" />
              ) : (
                <Text style={styles.avatarText}>
                  {(user?.name?.charAt(0) || 'U').toUpperCase()}
                </Text>
              )}
            </View>
            {!isGuest && (
              <View
                style={[
                  styles.avatarCameraBadge,
                  {
                    backgroundColor: colors.primary,
                    borderColor: colors.backgroundCard,
                  },
                ]}
              >
                {isUpdatingAvatar ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Feather name="camera" size={11} color="#FFFFFF" />
                )}
              </View>
            )}
          </TouchableOpacity>

          <View style={styles.profileInfo}>
            <Text style={[styles.userName, { color: colors.textPrimary }]}>
              {user?.name || 'Guest Explorer'}
            </Text>
            <Text style={[styles.userEmail, { color: colors.textSecondary }]}>
              {user?.email || 'guest@safora.app'}
            </Text>
            {user?.phone ? (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  marginTop: 2,
                }}
              >
                <Feather name="phone" size={11} color={colors.primary} />
                <Text style={[styles.userPhoneText, { color: colors.primary }]}>
                  {user.phone}
                </Text>
              </View>
            ) : null}

            <View
              style={[
                styles.badge,
                isGuest ? styles.guestBadge : styles.memberBadge,
              ]}
            >
              <Text
                style={[
                  styles.badgeText,
                  isGuest && { color: isDark ? '#F59E0B' : '#B45309' },
                ]}
              >
                {isGuest ? 'GUEST CITIZEN' : 'VERIFIED SAFORA CITIZEN'}
              </Text>
            </View>
          </View>

          <TouchableOpacity
            style={[
              styles.editBtn,
              {
                backgroundColor: colors.backgroundInput,
                borderColor: colors.border,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
              },
            ]}
            onPress={() => setShowEditModal(true)}
          >
            <Feather name="edit-2" size={12} color={colors.textPrimary} />
            <Text style={[styles.editBtnText, { color: colors.textPrimary }]}>
              {t('profile_edit')}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Emergency Medical Credentials Card (MED-1 encrypted only — no plaintext fallback) */}
        <MedicalNotesCard
          bloodGroup={medicalCard?.bloodGroup || null}
          allergies={medicalCard?.allergies || null}
          emergencyNotes={medicalCard?.notes || null}
          isEncrypted={Boolean(medicalCard)}
          onPressUpdate={() => {
            if (isGuest) {
              Alert.alert(
                'Feature Locked in Guest Mode',
                'Sign in to save an encrypted emergency medical card.',
              );
              return;
            }
            setShowMedicalModal(true);
          }}
        />
        <MedicalCardModal
          visible={showMedicalModal}
          initialCard={medicalCard}
          onClose={() => setShowMedicalModal(false)}
          onSaved={card => setMedicalCard(card)}
        />

        {/* Guest Mode Banner */}
        {isGuest && (
          <View
            style={[
              styles.guestWarningCard,
              {
                backgroundColor: 'rgba(245, 158, 11, 0.08)',
                borderColor: 'rgba(245, 158, 11, 0.25)',
              },
            ]}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                marginBottom: 4,
              }}
            >
              <Feather name="user" size={14} color="#F59E0B" />
              <Text style={styles.guestWarningTitle}>
                You are currently in Guest Mode
              </Text>
            </View>
            <Text
              style={[styles.guestWarningDesc, { color: colors.textSecondary }]}
            >
              Guest mode allows viewing community safety heatmaps. To save
              emergency contacts, enable family push loops, and report hazards,
              create a verified account.
            </Text>
            <TouchableOpacity
              style={styles.guestSwitchBtn}
              onPress={() => navigation.navigate('AccountSelect')}
            >
              <Text style={[styles.guestSwitchText, { color: colors.primary }]}>
                Sign In / Switch to User Account →
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Custom Emergency Family & Friends Contacts Header */}
        <View style={styles.sectionHeader}>
          <View style={styles.sectionTitleWrap}>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              {t('profile_guardians_title')}
            </Text>
            <Text style={[styles.sectionSub, { color: colors.textSecondary }]}>
              Two-way safety network for live walk tracking & emergency alerts
            </Text>
          </View>
          {activeGuardianTab === 'guardians' && (
            <TouchableOpacity
              onPress={handleOpenAddModal}
              style={[styles.addBtn, { backgroundColor: colors.primary }]}
              activeOpacity={0.8}
            >
              <Text style={styles.addBtnText}>{t('profile_add_contact')}</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Guardian Tabs: My Guardians vs People I Escort */}
        <View style={styles.guardianTabsRow}>
          <TouchableOpacity
            style={[
              styles.guardianTabBtn,
              activeGuardianTab === 'guardians' && styles.guardianTabBtnActive,
            ]}
            onPress={() => setActiveGuardianTab('guardians')}
            activeOpacity={0.8}
          >
            <Text
              style={[
                styles.guardianTabBtnText,
                activeGuardianTab === 'guardians' &&
                  styles.guardianTabBtnTextActive,
              ]}
            >
              {t('profile_my_guardians')} ({customContacts.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.guardianTabBtn,
              activeGuardianTab === 'escorting' && styles.guardianTabBtnActive,
            ]}
            onPress={() => setActiveGuardianTab('escorting')}
            activeOpacity={0.8}
          >
            <Text
              style={[
                styles.guardianTabBtnText,
                activeGuardianTab === 'escorting' &&
                  styles.guardianTabBtnTextActive,
              ]}
            >
              People I Escort{' '}
              {pendingRequests.length > 0
                ? `(${pendingRequests.length} Pending)`
                : `(${escortWards.length})`}
            </Text>
          </TouchableOpacity>
        </View>

        {/* TAB 1: My Guardians */}
        {activeGuardianTab === 'guardians' && (
          <>
            {customContacts.length === 0 ? (
              <View
                style={[
                  styles.emptyCard,
                  {
                    backgroundColor: colors.backgroundCard,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={{ alignItems: 'center', marginBottom: 12 }}>
                  <Feather name="users" size={36} color="#64748B" />
                </View>
                <Text
                  style={[styles.emptyTitle, { color: colors.textPrimary }]}
                >
                  No Personal Guardians Added Yet
                </Text>
                <Text
                  style={[styles.emptySub, { color: colors.textSecondary }]}
                >
                  Add trusted family members or friends who should be notified
                  when you trigger SOS or Safe Walk alerts.
                </Text>
                <TouchableOpacity
                  style={[
                    styles.addFirstBtn,
                    { backgroundColor: colors.primary },
                  ]}
                  onPress={handleOpenAddModal}
                >
                  <Text style={styles.addFirstBtnText}>
                    + Add First Guardian
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.contactsList}>
                {customContacts.map(contact => (
                  <View
                    key={contact.id}
                    style={[
                      styles.contactItem,
                      {
                        backgroundColor: colors.backgroundCard,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.contactIconCircle,
                        { backgroundColor: 'rgba(56, 189, 248, 0.12)' },
                      ]}
                    >
                      <Feather name="user" size={18} color="#38BDF8" />
                    </View>

                    <View style={styles.contactDetails}>
                      <Text
                        style={[
                          styles.contactName,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {contact.name}
                      </Text>
                      <Text
                        style={[styles.contactRel, { color: colors.textMuted }]}
                      >
                        {contact.relationship} • Tier {contact.priorityTier || 1}
                      </Text>
                      <Text
                        style={[styles.contactPhone, { color: colors.primary }]}
                      >
                        {contact.phone}
                      </Text>
                      {contact.email ? (
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 4,
                            marginTop: 1,
                          }}
                        >
                          <Feather
                            name="mail"
                            size={11}
                            color={colors.textSecondary}
                          />
                          <Text
                            style={[
                              styles.contactEmail,
                              { color: colors.textSecondary },
                            ]}
                          >
                            {contact.email}
                          </Text>
                        </View>
                      ) : null}

                      {/* Safora App Registration & Acceptance Status Badge */}
                      <View style={styles.badgeRow}>
                        {contact.status === 'accepted' ? (
                          <View
                            style={[
                              styles.badgeSaforaActive,
                              {
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 4,
                              },
                            ]}
                          >
                            <Feather
                              name="check-circle"
                              size={10}
                              color="#10B981"
                            />
                            <Text style={styles.badgeSaforaActiveText}>
                              Accepted Guardian (Live Escort Active)
                            </Text>
                          </View>
                        ) : contact.status === 'pending' ? (
                          <View
                            style={[
                              styles.badgePending,
                              {
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 4,
                              },
                            ]}
                          >
                            <Feather name="clock" size={10} color="#F59E0B" />
                            <Text style={styles.badgePendingText}>
                              Request Pending Guardian Acceptance
                            </Text>
                          </View>
                        ) : contact.status === 'declined' ? (
                          <View
                            style={[
                              styles.badgeDeclined,
                              {
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 4,
                              },
                            ]}
                          >
                            <Feather
                              name="x-circle"
                              size={10}
                              color="#EF4444"
                            />
                            <Text style={styles.badgeDeclinedText}>
                              Request Declined (SMS Only)
                            </Text>
                          </View>
                        ) : (
                          <View
                            style={[
                              styles.badgeNeutral,
                              {
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 4,
                              },
                            ]}
                          >
                            <Feather
                              name="message-square"
                              size={10}
                              color="#94A3B8"
                            />
                            <Text style={styles.badgeNeutralText}>
                              Manual SMS Fallback
                            </Text>
                          </View>
                        )}
                      </View>
                    </View>

                    {/* Edit, Delete & Test Actions */}
                    <View style={styles.contactActionsCol}>
                      <TouchableOpacity
                        style={[
                          styles.actionPill,
                          {
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 3,
                          },
                        ]}
                        hitSlop={6}
                        onPress={() => handleOpenEditModal(contact)}
                      >
                        <Feather
                          name="edit-2"
                          size={11}
                          color={colors.textPrimary}
                        />
                        <Text style={styles.actionPillText}>Edit</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.actionPill,
                          styles.deletePill,
                          {
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 3,
                          },
                        ]}
                        hitSlop={6}
                        onPress={() => handleDeleteContact(contact)}
                      >
                        <Feather name="trash-2" size={11} color="#EF4444" />
                        <Text
                          style={[styles.actionPillText, { color: '#EF4444' }]}
                        >
                          Delete
                        </Text>
                      </TouchableOpacity>

                      {contact.status === 'pending' &&
                        !contact.id.startsWith('custom-') &&
                        !contact.id.startsWith('family-') && (
                          <TouchableOpacity
                            style={[
                              styles.actionPill,
                              {
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 3,
                                backgroundColor: colors.backgroundInput,
                                opacity:
                                  resendingInviteId === contact.id ? 0.5 : 1,
                              },
                            ]}
                            hitSlop={6}
                            disabled={resendingInviteId === contact.id}
                            onPress={() => handleResendInvite(contact)}
                          >
                            <Feather name="send" size={10} color="#F59E0B" />
                            <Text
                              style={[
                                styles.actionPillText,
                                { color: '#F59E0B' },
                              ]}
                            >
                              {resendingInviteId === contact.id
                                ? 'Sending...'
                                : 'Resend'}
                            </Text>
                          </TouchableOpacity>
                        )}

                      <TouchableOpacity
                        style={[
                          styles.testBtn,
                          contact.hasSaforaAccount &&
                            contact.status === 'accepted' &&
                            styles.testBtnSafora,
                        ]}
                        hitSlop={6}
                        onPress={() => testAlert(contact)}
                      >
                        <Text
                          style={[
                            styles.testBtnText,
                            contact.hasSaforaAccount &&
                              contact.status === 'accepted' &&
                              styles.testBtnSaforaText,
                          ]}
                        >
                          {contact.hasSaforaAccount &&
                          contact.status === 'accepted'
                            ? 'Test Drill'
                            : 'Test SOS'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </>
        )}

        {/* TAB 2: People I Escort */}
        {activeGuardianTab === 'escorting' && (
          <View style={styles.contactsList}>
            {/* Accept Email Invite Code */}
            {!isGuest && (
              <View
                style={[
                  styles.contactItem,
                  {
                    backgroundColor: colors.backgroundCard,
                    borderColor: colors.border,
                    flexDirection: 'column',
                    alignItems: 'stretch',
                    gap: 8,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.contactName,
                    { color: colors.textPrimary, fontSize: 13 },
                  ]}
                >
                  Have an invite code from email?
                </Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput
                    style={{
                      flex: 1,
                      backgroundColor: colors.backgroundInput,
                      borderWidth: 1,
                      borderColor: colors.border,
                      borderRadius: 10,
                      paddingHorizontal: 10,
                      paddingVertical: 8,
                      color: colors.textPrimary,
                      fontSize: 12,
                    }}
                    placeholder="Paste invite code"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    value={inviteCodeInput}
                    onChangeText={setInviteCodeInput}
                  />
                  <TouchableOpacity
                    style={[
                      styles.respondBtn,
                      styles.acceptBtn,
                      {
                        flex: 0,
                        paddingHorizontal: 14,
                        justifyContent: 'center',
                        opacity: isAcceptingInvite ? 0.6 : 1,
                      },
                    ]}
                    onPress={handleAcceptInviteCode}
                    disabled={isAcceptingInvite}
                  >
                    <Text style={styles.acceptBtnText}>
                      {isAcceptingInvite ? '...' : 'Accept'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* Pending Incoming Requests */}
            {pendingRequests.length > 0 && (
              <View style={styles.pendingSection}>
                <Text
                  style={[
                    styles.subSectionTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  Incoming Guardian Requests ({pendingRequests.length})
                </Text>
                {pendingRequests.map(req => (
                  <View
                    key={String(req.id)}
                    style={[
                      styles.pendingRequestCard,
                      {
                        backgroundColor: colors.backgroundCard,
                        borderColor: '#F59E0B',
                      },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.contactName,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {req.ward_name}
                      </Text>
                      <Text
                        style={[styles.contactRel, { color: colors.textMuted }]}
                      >
                        Role: {req.relationship || 'Guardian'}
                      </Text>
                      <Text
                        style={[styles.contactPhone, { color: colors.primary }]}
                      >
                        {req.ward_phone || req.ward_email}
                      </Text>
                      <Text
                        style={[
                          styles.pendingCardNotice,
                          { color: colors.textSecondary },
                        ]}
                      >
                        Wants you as their Safety Guardian for live Safe Walk
                        escorts & emergency SOS alerts.
                      </Text>
                    </View>

                    <View style={styles.requestActionsRow}>
                      <TouchableOpacity
                        style={[
                          styles.respondBtn,
                          styles.acceptBtn,
                          {
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 4,
                          },
                          isRespondingRequest === req.id && { opacity: 0.5 },
                        ]}
                        onPress={() =>
                          handleRespondRequest(req.id, 'accept', req.ward_name)
                        }
                        disabled={isRespondingRequest === req.id}
                      >
                        <Feather name="check" size={13} color="#FFFFFF" />
                        <Text style={styles.acceptBtnText}>Accept</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.respondBtn,
                          styles.declineBtn,
                          {
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 4,
                          },
                          isRespondingRequest === req.id && { opacity: 0.5 },
                        ]}
                        onPress={() =>
                          handleRespondRequest(req.id, 'decline', req.ward_name)
                        }
                        disabled={isRespondingRequest === req.id}
                      >
                        <Feather
                          name="x"
                          size={13}
                          color="#EF4444"
                        />
                        <Text style={styles.declineBtnText}>Decline</Text>
                      </TouchableOpacity>
                    </View>
                    <TouchableOpacity
                      style={{ alignSelf: 'flex-start', marginTop: 6 }}
                      onPress={() =>
                        handleBlockRequest(req.id, req.ward_name || 'this user')
                      }
                      disabled={isRespondingRequest === req.id}
                    >
                      <Text
                        style={{
                          color: '#F87171',
                          fontSize: 11,
                          fontWeight: '700',
                        }}
                      >
                        I don&apos;t know this person (block)
                      </Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}

            {/* Confirmed People You Protect */}
            {escortWards.length > 0 ? (
              <View style={{ gap: 10 }}>
                {pendingRequests.length > 0 && (
                  <Text
                    style={[
                      styles.subSectionTitle,
                      { color: colors.textPrimary, marginTop: 10 },
                    ]}
                  >
                    People You Protect ({escortWards.length})
                  </Text>
                )}
                {escortWards.map(ward => (
                  <View
                    key={String(ward.id)}
                    style={[
                      styles.contactItem,
                      {
                        backgroundColor: colors.backgroundCard,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.contactIconCircle,
                        { backgroundColor: 'rgba(16, 185, 129, 0.12)' },
                      ]}
                    >
                      <Feather name="shield" size={18} color="#10B981" />
                    </View>

                    <View style={styles.contactDetails}>
                      <Text
                        style={[
                          styles.contactName,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {ward.ward_name}
                      </Text>
                      <Text
                        style={[styles.contactRel, { color: colors.textMuted }]}
                      >
                        Relationship: {ward.relationship || 'Companion'}
                      </Text>
                      <Text
                        style={[styles.contactPhone, { color: colors.primary }]}
                      >
                        {ward.ward_phone || ward.ward_email}
                      </Text>
                      <View style={styles.badgeRow}>
                        <View
                          style={[
                            styles.badgeSaforaActive,
                            {
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 4,
                            },
                          ]}
                        >
                          <Feather name="shield" size={10} color="#10B981" />
                          <Text style={styles.badgeSaforaActiveText}>
                            Active (You Receive Their Live Escorts)
                          </Text>
                        </View>
                      </View>
                    </View>

                    <TouchableOpacity
                      style={[
                        styles.actionPill,
                        styles.deletePill,
                        {
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 3,
                        },
                      ]}
                      onPress={() =>
                        handleLeaveWard(ward.id, ward.ward_name || 'this user')
                      }
                      disabled={isRespondingRequest === ward.id}
                    >
                      <Feather name="log-out" size={11} color="#EF4444" />
                      <Text
                        style={[styles.actionPillText, { color: '#EF4444' }]}
                      >
                        Leave
                      </Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            ) : (
              pendingRequests.length === 0 && (
                <View
                  style={[
                    styles.emptyCard,
                    {
                      backgroundColor: colors.backgroundCard,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <View style={{ alignItems: 'center', marginBottom: 12 }}>
                    <Feather name="shield" size={36} color="#64748B" />
                  </View>
                  <Text
                    style={[styles.emptyTitle, { color: colors.textPrimary }]}
                  >
                    No Companions Added Yet
                  </Text>
                  <Text
                    style={[styles.emptySub, { color: colors.textSecondary }]}
                  >
                    When family members or friends add you as their Safety
                    Guardian on Safora, their live Safe Walks and emergency
                    alerts will appear here.
                  </Text>
                </View>
              )
            )}
          </View>
        )}

        {/* CHT-2: Mutual Contacts Shortcut */}
        <TouchableOpacity
          style={[
            styles.settingsShortcutCard,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
          onPress={() => {
            if (isGuest) {
              Alert.alert(
                'Sign In Required',
                'Sign in to manage mutual contacts and start 1:1 chats.',
              );
              return;
            }
            setShowMutualContactsModal(true);
          }}
          activeOpacity={0.8}
        >
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: 'rgba(56, 189, 248, 0.14)',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Feather name="message-circle" size={18} color="#38BDF8" />
          </View>
          <View style={{ flex: 1 }}>
            <Text
              style={[
                styles.settingsShortcutTitle,
                { color: colors.textPrimary },
              ]}
            >
              Mutual Contacts
            </Text>
            <Text
              style={[
                styles.settingsShortcutDesc,
                { color: colors.textSecondary },
              ]}
            >
              Manage accepted connections &amp; 1:1 safety chats
            </Text>
          </View>
          <Text
            style={[styles.settingsShortcutArrow, { color: colors.textMuted }]}
          >
            ›
          </Text>
        </TouchableOpacity>

        {/* Pinned Universal National Helplines */}
        <HelplinesSection onCall={testAlert} />

        {/* Quick Settings Shortcut */}
        <TouchableOpacity
          style={[
            styles.settingsShortcutCard,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
          onPress={() => navigation.navigate('Settings')}
          activeOpacity={0.8}
        >
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: isDark
                ? 'rgba(255, 255, 255, 0.06)'
                : 'rgba(15, 23, 42, 0.06)',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Feather name="settings" size={18} color={colors.textPrimary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text
              style={[
                styles.settingsShortcutTitle,
                { color: colors.textPrimary },
              ]}
            >
              App Preferences & Security Settings
            </Text>
            <Text
              style={[
                styles.settingsShortcutDesc,
                { color: colors.textSecondary },
              ]}
            >
              Vibration, Siren SOS, Offline map cache, Theme switcher
            </Text>
          </View>
          <Text
            style={[styles.settingsShortcutArrow, { color: colors.textMuted }]}
          >
            ›
          </Text>
        </TouchableOpacity>

        {/* Sign Out or Sign In / Switch Account Button */}
        {isGuest ? (
          <TouchableOpacity
            style={[
              styles.logoutBtn,
              {
                borderColor: colors.primary,
                backgroundColor: colors.backgroundCard,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              },
            ]}
            onPress={() => (navigation as any).navigate('AccountSelect')}
            activeOpacity={0.8}
          >
            <Feather name="log-in" size={15} color={colors.primary} />
            <Text style={[styles.logoutBtnText, { color: colors.primary }]}>
              Sign In / Switch Account
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[
              styles.logoutBtn,
              {
                borderColor: colors.border,
                backgroundColor: colors.backgroundCard,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              },
            ]}
            onPress={handleLogout}
            activeOpacity={0.8}
          >
            <Feather name="log-out" size={15} color="#EF4444" />
            <Text style={styles.logoutBtnText}>{t('profile_sign_out')}</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* Edit Profile Modal */}
      <EditProfileModal
        visible={showEditModal}
        onClose={() => setShowEditModal(false)}
      />

      {/* Add / Edit Real Emergency Contact Modal */}
      <ContactModal
        visible={showContactModal}
        onClose={() => setShowContactModal(false)}
        onSave={handleSaveContact}
        initialData={editingContact}
      />

      {/* CHT-2: Mutual Contacts & Direct Chat Modal */}
      <ContactsModal
        visible={showMutualContactsModal}
        onClose={() => setShowMutualContactsModal(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  headerTitle: { fontSize: 20, fontWeight: '900' },
  headerSubtitle: { fontSize: 11, marginTop: 2 },
  settingsIconBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsIconEmoji: { fontSize: 20 },
  content: { padding: 20, paddingBottom: 40, gap: 16 },
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 18,
    borderWidth: 1,
    gap: 14,
  },
  avatarTouchWrap: {
    position: 'relative',
  },
  avatarCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: 60,
    height: 60,
    borderRadius: 30,
  },
  avatarCameraBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 24, fontWeight: '800', color: '#FFFFFF' },
  deletionBanner: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  deletionBannerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  deletionBannerTitle: {
    color: '#F59E0B',
    fontSize: 13.5,
    fontWeight: '800',
    flex: 1,
  },
  deletionBannerBody: {
    fontSize: 12,
    lineHeight: 17,
  },
  deletionCancelBtn: {
    marginTop: 2,
    backgroundColor: '#F59E0B',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 40,
  },
  deletionCancelBtnText: {
    color: '#0F172A',
    fontSize: 12.5,
    fontWeight: '800',
  },
  profileInfo: { flex: 1 },
  userName: { fontSize: 16, fontWeight: '800', marginBottom: 2 },
  userEmail: { fontSize: 12, marginBottom: 4 },
  userPhoneText: { fontSize: 11, fontWeight: '600', marginBottom: 6 },
  badge: {
    alignSelf: 'flex-start',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  guestBadge: {
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
  },
  memberBadge: {
    backgroundColor: 'rgba(56, 189, 248, 0.15)',
  },
  badgeText: { fontSize: 9, fontWeight: '800', color: '#38BDF8' },
  editBtn: {
    borderWidth: 1,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 10,
    minHeight: 34,
    justifyContent: 'center',
  },
  editBtnText: { fontSize: 11, fontWeight: '700' },
  medicalCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  medicalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  medicalTitle: { fontSize: 14, fontWeight: '800', color: '#EF4444' },
  medicalActionText: { fontSize: 12, fontWeight: '700' },
  medicalContent: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bloodChip: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  bloodChipText: { color: '#EF4444', fontSize: 11, fontWeight: '800' },
  medicalNotes: { flex: 1, fontSize: 11 },
  guestWarningCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  guestWarningTitle: { color: '#F59E0B', fontSize: 13, fontWeight: '800' },
  guestWarningDesc: { fontSize: 11, lineHeight: 16 },
  guestSwitchBtn: { marginTop: 4 },
  guestSwitchText: { fontSize: 12, fontWeight: '700' },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
    gap: 10,
  },
  sectionTitleWrap: {
    flex: 1,
  },
  sectionTitle: { fontSize: 14, fontWeight: '800', letterSpacing: 0.5 },
  sectionSub: { fontSize: 11, marginTop: 1, lineHeight: 15 },
  addBtn: {
    paddingVertical: 8,
    paddingHorizontal: 13,
    borderRadius: 12,
    minHeight: 34,
    justifyContent: 'center',
    flexShrink: 0,
  },
  addBtnText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  emptyCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  emptyEmoji: { fontSize: 32, marginBottom: 4 },
  emptyTitle: { fontSize: 14, fontWeight: '800' },
  emptySub: {
    fontSize: 11,
    textAlign: 'center',
    lineHeight: 16,
    marginBottom: 8,
  },
  addFirstBtn: {
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 12,
  },
  addFirstBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 12 },
  contactsList: { gap: 10 },
  contactItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
  },
  contactIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contactIcon: { fontSize: 20 },
  bellBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: '#EF4444',
    borderRadius: 9,
    paddingHorizontal: 5,
    paddingVertical: 1,
    minWidth: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellBadgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
  contactDetails: { flex: 1 },
  contactName: { fontSize: 14, fontWeight: '800', marginBottom: 2 },
  contactRel: { fontSize: 11, marginBottom: 3 },
  contactPhone: { fontSize: 12, fontWeight: '700' },
  contactEmail: { fontSize: 11, marginTop: 2 },
  badgeRow: { flexDirection: 'row', marginTop: 4 },
  badgeSaforaActive: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.3)',
  },
  badgeSaforaActiveText: {
    color: '#10B981',
    fontSize: 9,
    fontWeight: '700',
  },
  badgeSmsOnly: {
    backgroundColor: 'rgba(245, 158, 11, 0.1)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.3)',
  },
  badgeSmsOnlyText: {
    color: '#F59E0B',
    fontSize: 9,
    fontWeight: '700',
  },
  contactActionsCol: {
    alignItems: 'flex-end',
    gap: 6,
  },
  actionPill: {
    paddingVertical: 6,
    paddingHorizontal: 9,
    borderRadius: 6,
    backgroundColor: 'rgba(148, 163, 184, 0.14)',
  },
  deletePill: {
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
  },
  actionPillText: { fontSize: 10, fontWeight: '700', color: '#64748B' },
  testBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: 'rgba(56, 189, 248, 0.1)',
  },
  testBtnSafora: {
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.4)',
  },
  testBtnSaforaText: {
    color: '#10B981',
  },
  testBtnCall: {
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  testBtnText: { color: '#38BDF8', fontSize: 11, fontWeight: '700' },
  settingsShortcutCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
  },
  settingsShortcutEmoji: { fontSize: 22 },
  settingsShortcutTitle: { fontSize: 13, fontWeight: '800' },
  settingsShortcutDesc: { fontSize: 10, marginTop: 2 },
  settingsShortcutArrow: { fontSize: 18, fontWeight: '800' },
  logoutBtn: {
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    marginTop: 8,
  },
  logoutBtnText: { color: '#EF4444', fontWeight: '800', fontSize: 13 },

  // Guardian Handshake Subtabs & Cards
  guardianTabsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 6,
  },
  guardianTabBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: 'rgba(148, 163, 184, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  guardianTabBtnActive: {
    backgroundColor: 'rgba(56, 189, 248, 0.15)',
    borderColor: '#38BDF8',
  },
  guardianTabBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
  },
  guardianTabBtnTextActive: {
    color: '#38BDF8',
    fontWeight: '800',
  },
  badgePending: {
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  badgePendingText: {
    color: '#F59E0B',
    fontSize: 9,
    fontWeight: '700',
  },
  badgeDeclined: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.35)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  badgeDeclinedText: {
    color: '#EF4444',
    fontSize: 9,
    fontWeight: '700',
  },
  badgeNeutral: {
    backgroundColor: 'rgba(148, 163, 184, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.35)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  badgeNeutralText: {
    color: '#94A3B8',
    fontSize: 9,
    fontWeight: '700',
  },
  pendingSection: {
    gap: 8,
    marginBottom: 10,
  },
  subSectionTitle: {
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 4,
  },
  pendingRequestCard: {
    padding: 14,
    borderRadius: 16,
    borderWidth: 1.5,
    gap: 10,
  },
  pendingCardNotice: {
    fontSize: 11,
    lineHeight: 15,
    marginTop: 4,
  },
  requestActionsRow: {
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'flex-end',
  },
  respondBtn: {
    paddingVertical: 7,
    paddingHorizontal: 16,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  acceptBtn: {
    backgroundColor: '#10B981',
  },
  acceptBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  declineBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
  },
  declineBtnText: {
    color: '#EF4444',
    fontSize: 12,
    fontWeight: '700',
  },
});
