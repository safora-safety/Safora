import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { MedicalCardData } from '@safora/shared-types';
import { useTheme } from '../../theme/ThemeContext';
import { Feather } from '../common/Icon';
import { MedicalCardService } from '../../services/medicalCardService';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

interface MedicalCardModalProps {
  visible: boolean;
  initialCard: MedicalCardData | null;
  onClose: () => void;
  onSaved: (card: MedicalCardData | null) => void;
}

export const MedicalCardModal: React.FC<MedicalCardModalProps> = ({
  visible,
  initialCard,
  onClose,
  onSaved,
}) => {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const [bloodGroup, setBloodGroup] = useState('');
  const [allergies, setAllergies] = useState('');
  const [conditions, setConditions] = useState('');
  const [medications, setMedications] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setBloodGroup(initialCard?.bloodGroup || '');
    setAllergies(initialCard?.allergies || '');
    setConditions(initialCard?.conditions || '');
    setMedications(initialCard?.medications || '');
    setNotes(initialCard?.notes || '');
  }, [visible, initialCard]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await MedicalCardService.saveMyCard({
        bloodGroup: bloodGroup.trim() || null,
        allergies: allergies.trim() || null,
        conditions: conditions.trim() || null,
        medications: medications.trim() || null,
        notes: notes.trim() || null,
      });
      onSaved(saved);
      onClose();
    } catch (err: any) {
      Alert.alert(
        'Save Failed',
        err?.response?.data?.message ||
          err?.message ||
          'Unable to save medical card.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = () => {
    Alert.alert(
      'Delete Medical Card?',
      'Your medical details will be permanently removed from Safora.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setSaving(true);
            try {
              await MedicalCardService.deleteMyCard();
              onSaved(null);
              onClose();
            } catch (err: any) {
              Alert.alert(
                'Delete Failed',
                err?.response?.data?.message || 'Unable to delete medical card.',
              );
            } finally {
              setSaving(false);
            }
          },
        },
      ],
    );
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (!saving) onClose();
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
              paddingBottom:
                keyboardHeight > 0 ? 12 : Math.max(insets.bottom, 20),
            },
          ]}
        >
          <View style={styles.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Feather name="lock" size={16} color="#10B981" />
              <Text style={[styles.title, { color: colors.textPrimary }]}>
                Emergency Medical Card
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} disabled={saving}>
              <Feather name="x" size={20} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.privacyNote, { color: colors.textSecondary }]}>
            Kept private and secure. Shared only with your guardians and
            emergency responders if you trigger an SOS.
          </Text>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: 12 }}
          >
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              Blood Group
            </Text>
            <View style={styles.chipRow}>
              {BLOOD_GROUPS.map(bg => {
                const active = bloodGroup === bg;
                return (
                  <TouchableOpacity
                    key={bg}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active
                          ? 'rgba(239,68,68,0.2)'
                          : colors.backgroundInput,
                        borderColor: active ? '#EF4444' : colors.border,
                      },
                    ]}
                    onPress={() => setBloodGroup(active ? '' : bg)}
                  >
                    <Text
                      style={{
                        color: active ? '#EF4444' : colors.textSecondary,
                        fontSize: 12,
                        fontWeight: '800',
                      }}
                    >
                      {bg}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[styles.label, { color: colors.textSecondary }]}>
              Allergies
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
              placeholder="e.g. Penicillin, peanuts"
              placeholderTextColor={colors.textMuted}
              value={allergies}
              onChangeText={setAllergies}
              maxLength={400}
            />

            <Text style={[styles.label, { color: colors.textSecondary }]}>
              Medical Conditions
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
              placeholder="e.g. Asthma, diabetes"
              placeholderTextColor={colors.textMuted}
              value={conditions}
              onChangeText={setConditions}
              maxLength={400}
            />

            <Text style={[styles.label, { color: colors.textSecondary }]}>
              Current Medications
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
              placeholder="e.g. Salbutamol inhaler"
              placeholderTextColor={colors.textMuted}
              value={medications}
              onChangeText={setMedications}
              maxLength={400}
            />

            <Text style={[styles.label, { color: colors.textSecondary }]}>
              Emergency Responder Notes
            </Text>
            <TextInput
              style={[
                styles.input,
                styles.multiline,
                {
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                },
              ]}
              placeholder="Important instructions for first responders"
              placeholderTextColor={colors.textMuted}
              value={notes}
              onChangeText={setNotes}
              multiline
              maxLength={500}
            />
          </ScrollView>

          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.saveBtn, saving && { opacity: 0.6 }]}
              onPress={handleSave}
              disabled={saving}
            >
              {saving ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.saveText}>Save Medical Card</Text>
              )}
            </TouchableOpacity>
            {initialCard && (
              <TouchableOpacity
                style={styles.deleteBtn}
                onPress={handleDelete}
                disabled={saving}
              >
                <Text style={styles.deleteText}>Delete Medical Card</Text>
              </TouchableOpacity>
            )}
          </View>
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
    padding: 20,
    maxHeight: '88%',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  title: { fontSize: 17, fontWeight: '900' },
  privacyNote: {
    fontSize: 11.5,
    lineHeight: 17,
    marginBottom: 12,
  },
  label: { fontSize: 12, fontWeight: '700', marginTop: 10, marginBottom: 6 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  multiline: { minHeight: 72, textAlignVertical: 'top' },
  actions: { gap: 8, marginTop: 16 },
  saveBtn: {
    backgroundColor: '#10B981',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  saveText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  deleteBtn: {
    backgroundColor: 'rgba(239,68,68,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.35)',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  deleteText: { color: '#EF4444', fontSize: 13, fontWeight: '700' },
});
