import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TextInput,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
  Image,
} from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '../../store/authStore';
import { AuthService } from '../../services/authService';
import { pickAvatarFromLibrary } from '../../utils/avatarPicker';
import { Feather } from '../common/Icon';

interface EditProfileModalProps {
  visible: boolean;
  onClose: () => void;
}


export const EditProfileModal: React.FC<EditProfileModalProps> = ({
  visible,
  onClose,
}) => {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const {
    user,
    isGuest,
    updateProfile,
    setUser,
    isLoading,
    error,
    clearError,
  } = useAuthStore();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isUpdatingAvatar, setIsUpdatingAvatar] = useState(false);
  const [avatarLoadError, setAvatarLoadError] = useState(false);

  // Sync state whenever modal opens or user changes
  useEffect(() => {
    if (visible && user) {
      setName(user.name || '');
      setEmail(user.email || '');
      setPhone(user.phone || '');
      setFormError(null);
      setAvatarLoadError(false);
      clearError();
    }
  }, [visible, user]);

  useEffect(() => {
    setAvatarLoadError(false);
  }, [user?.avatarUrl]);

  const handleChangePhoto = async () => {
    if (!user || isGuest) {
      Alert.alert(
        'Sign In Required',
        'Please sign in with a citizen account to upload a profile photo.',
      );
      return;
    }
    setFormError(null);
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
    } catch (err: any) {
      setFormError(err?.message || 'Could not upload profile photo.');
    } finally {
      setIsUpdatingAvatar(false);
    }
  };

  const handleRemovePhoto = () => {
    if (!user || isGuest || !user.avatarUrl) return;
    Alert.alert(
      'Remove Profile Photo',
      'Remove your current profile photo and revert to initials?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            setIsUpdatingAvatar(true);
            setFormError(null);
            try {
              const res = await AuthService.removeAvatar();
              await setUser({
                ...user,
                ...(res.user || {}),
                avatarUrl: undefined,
                avatar_url: null,
              });
            } catch (err: any) {
              setFormError(err?.message || 'Could not remove profile photo.');
            } finally {
              setIsUpdatingAvatar(false);
            }
          },
        },
      ],
    );
  };

  const validateEmail = (val: string): boolean => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(val.trim());
  };

  const handleSave = async () => {
    setFormError(null);

    // Validation
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length < 2) {
      setFormError('Full name must be at least 2 characters long.');
      return;
    }

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !validateEmail(trimmedEmail)) {
      setFormError('Please enter a valid email address.');
      return;
    }

    const trimmedPhone = phone.trim();
    if (trimmedPhone && trimmedPhone.replace(/[^0-9]/g, '').length < 10) {
      setFormError('Phone number should have at least 10 digits.');
      return;
    }

    const success = await updateProfile({
      name: trimmedName,
      email: trimmedEmail,
      phone: trimmedPhone || undefined,
    });

    if (success) {
      Alert.alert(
        'Profile Updated',
        isGuest
          ? 'Guest profile details updated locally.'
          : 'Your personal and emergency credentials have been successfully updated.',
      );
      onClose();
    } else if (error) {
      setFormError(error);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={true}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[
          styles.modalOverlay,
          {
            backgroundColor: isDark
              ? 'rgba(5, 8, 15, 0.85)'
              : 'rgba(15, 23, 42, 0.6)',
          },
        ]}
      >
        <View
          style={[
            styles.modalContainer,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
              paddingBottom: Math.max(insets.bottom, 16) + 12,
            },
          ]}
        >
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            <View>
              <Text style={[styles.title, { color: colors.textPrimary }]}>
                Edit Profile
              </Text>
              <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
                Update personal info & emergency medical details
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={[
                styles.closeBtn,
                { backgroundColor: colors.backgroundInput },
              ]}
              accessibilityLabel="Close"
            >
              <Feather name="x" size={18} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {/* Guest Notice */}
          {isGuest && (
            <View
              style={[
                styles.guestNotice,
                { flexDirection: 'row', alignItems: 'center', gap: 6 },
              ]}
            >
              <Feather name="info" size={13} color="#F59E0B" />
              <Text style={styles.guestNoticeText}>
                Guest Mode: Changes are saved locally on this device.
              </Text>
            </View>
          )}

          {/* Error Banner */}
          {(formError || error) && (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{formError || error}</Text>
            </View>
          )}

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.scrollContent}
          >
            {/* Avatar Picker Header */}
            <View style={styles.avatarSection}>
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={handleChangePhoto}
                disabled={isUpdatingAvatar || isGuest}
                style={styles.avatarWrapper}
                accessibilityRole="button"
                accessibilityLabel="Change profile photo"
              >
                <View
                  style={[
                    styles.avatarPreview,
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
                    <Feather name="user" size={30} color="#FFFFFF" />
                  ) : (
                    <Text style={styles.avatarInitial}>
                      {(user?.name?.charAt(0) || 'U').toUpperCase()}
                    </Text>
                  )}
                </View>

                {!isGuest && (
                  <View
                    style={[
                      styles.avatarBadge,
                      {
                        backgroundColor: colors.primary,
                        borderColor: colors.backgroundCard,
                      },
                    ]}
                  >
                    {isUpdatingAvatar ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Feather name="camera" size={12} color="#FFFFFF" />
                    )}
                  </View>
                )}
              </TouchableOpacity>

              <View style={styles.avatarActions}>
                <TouchableOpacity
                  style={[
                    styles.photoActionBtn,
                    {
                      backgroundColor: colors.backgroundInput,
                      borderColor: colors.border,
                      opacity: isGuest || isUpdatingAvatar ? 0.6 : 1,
                    },
                  ]}
                  onPress={handleChangePhoto}
                  disabled={isGuest || isUpdatingAvatar}
                >
                  <Feather name="camera" size={13} color={colors.primary} />
                  <Text
                    style={[
                      styles.photoActionText,
                      { color: colors.textPrimary },
                    ]}
                  >
                    {isUpdatingAvatar
                      ? 'Updating...'
                      : user?.avatarUrl
                        ? 'Change Photo'
                        : 'Add Photo'}
                  </Text>
                </TouchableOpacity>

                {!isGuest && Boolean(user?.avatarUrl) && (
                  <TouchableOpacity
                    style={[
                      styles.photoActionBtn,
                      {
                        backgroundColor: 'rgba(239, 68, 68, 0.08)',
                        borderColor: 'rgba(239, 68, 68, 0.3)',
                        opacity: isUpdatingAvatar ? 0.6 : 1,
                      },
                    ]}
                    onPress={handleRemovePhoto}
                    disabled={isUpdatingAvatar}
                  >
                    <Feather name="trash-2" size={12} color="#EF4444" />
                    <Text style={[styles.photoActionText, { color: '#EF4444' }]}>
                      Remove
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>

            {/* Full Name */}
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>
                Full Name <Text style={styles.required}>*</Text>
              </Text>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.backgroundInput,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
                value={name}
                onChangeText={setName}
                placeholder="e.g. Aditi Verma"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="words"
              />
            </View>

            {/* Email Address */}
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>
                Email Address <Text style={styles.required}>*</Text>
              </Text>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.backgroundInput,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
                value={email}
                onChangeText={setEmail}
                placeholder="e.g. aditi@example.com"
                placeholderTextColor={colors.textMuted}
                keyboardType="email-address"
                autoCapitalize="none"
              />
            </View>

            {/* Phone Number */}
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>
                Emergency Phone Number
              </Text>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.backgroundInput,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
                value={phone}
                onChangeText={setPhone}
                placeholder="e.g. +91 98765 43210"
                placeholderTextColor={colors.textMuted}
                keyboardType="phone-pad"
              />
            </View>

            {/* Encrypted Medical Card notice (replaces legacy plaintext fields) */}
            <View
              style={{
                backgroundColor: 'rgba(16, 185, 129, 0.08)',
                borderColor: 'rgba(16, 185, 129, 0.3)',
                borderWidth: 1,
                borderRadius: 12,
                padding: 12,
                marginTop: 6,
              }}
            >
              <Text
                style={{
                  color: '#10B981',
                  fontSize: 12,
                  fontWeight: '800',
                  marginBottom: 4,
                }}
              >
                Medical Info Moved to Encrypted Card
              </Text>
              <Text
                style={{
                  color: colors.textSecondary,
                  fontSize: 11.5,
                  lineHeight: 16,
                }}
              >
                Manage your blood group, allergies, conditions, and medications
                from the Emergency Medical Card on your Profile screen (AES-256-GCM
                encrypted).
              </Text>
            </View>
          </ScrollView>

          {/* Action Footer */}
          <View style={styles.footer}>
            <TouchableOpacity
              style={[
                styles.cancelBtn,
                {
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                },
              ]}
              onPress={onClose}
              disabled={isLoading}
            >
              <Text
                style={[styles.cancelBtnText, { color: colors.textSecondary }]}
              >
                Cancel
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.saveBtn,
                { backgroundColor: colors.primary },
                isLoading && styles.saveBtnDisabled,
              ]}
              onPress={handleSave}
              disabled={isLoading}
            >
              {isLoading ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.saveBtnText}>Save Changes</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: { flex: 1, justifyContent: 'flex-end' },
  modalContainer: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    maxHeight: '88%',
    paddingBottom: Platform.OS === 'ios' ? 34 : 20,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  title: { fontSize: 20, fontWeight: '800' },
  subtitle: { fontSize: 12, marginTop: 2 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: { fontSize: 14, fontWeight: '700' },
  guestNotice: {
    marginHorizontal: 20,
    marginTop: 12,
    padding: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(245, 158, 11, 0.1)',
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  guestNoticeText: { color: '#F59E0B', fontSize: 11, fontWeight: '600' },
  errorBanner: {
    marginHorizontal: 20,
    marginTop: 12,
    padding: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderWidth: 1,
    borderColor: '#EF4444',
  },
  errorText: { color: '#EF4444', fontSize: 12, fontWeight: '600' },
  scrollContent: { padding: 20, gap: 16 },
  avatarSection: {
    alignItems: 'center',
    paddingVertical: 6,
    gap: 12,
  },
  avatarWrapper: {
    position: 'relative',
  },
  avatarPreview: {
    width: 78,
    height: 78,
    borderRadius: 39,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: 78,
    height: 78,
    borderRadius: 39,
  },
  avatarInitial: {
    color: '#FFFFFF',
    fontSize: 30,
    fontWeight: '800',
  },
  avatarBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  photoActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    minHeight: 34,
  },
  photoActionText: {
    fontSize: 12,
    fontWeight: '700',
  },
  inputGroup: { gap: 6 },
  inputLabel: { fontSize: 13, fontWeight: '700' },
  required: { color: '#EF4444' },
  optional: { fontSize: 11, fontWeight: '400' },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
  },
  textArea: { height: 80, paddingTop: 12 },
  chipsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  chip: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontWeight: '700' },
  footer: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    paddingTop: 12,
    gap: 12,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: { fontSize: 14, fontWeight: '700' },
  saveBtn: {
    flex: 2,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnDisabled: { opacity: 0.6 },
  saveBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});

export default EditProfileModal;
