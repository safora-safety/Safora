import React, { useState } from 'react';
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
import { useTheme } from '../../theme/ThemeContext';
import { Feather } from '../common/Icon';
import {
  EnvironmentService,
  PlaceAuditPayload,
} from '../../services/environmentService';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';

interface PlaceAuditModalProps {
  visible: boolean;
  coordinates: { latitude: number; longitude: number };
  onClose: () => void;
  onSubmitted?: () => void;
}

type AuditFactorKey = keyof Omit<
  PlaceAuditPayload,
  'latitude' | 'longitude' | 'note'
>;

const AUDIT_FACTORS: Array<{
  key: AuditFactorKey;
  label: string;
  hint: string;
}> = [
  { key: 'lighting', label: 'Lighting', hint: 'Street lamps & brightness' },
  { key: 'openness', label: 'Openness', hint: 'Open sightlines, no blind spots' },
  { key: 'visibility', label: 'Visibility', hint: 'Shops/windows facing street' },
  { key: 'crowd', label: 'Crowd', hint: 'People around' },
  { key: 'security', label: 'Security', hint: 'Police / guard presence' },
  { key: 'walkpath', label: 'Walkpath', hint: 'Footpath condition' },
  { key: 'public_transport', label: 'Public Transport', hint: 'Bus/auto/metro access' },
  { key: 'gender_usage', label: 'Gender Usage', hint: 'Women & diverse foot traffic' },
  { key: 'feeling', label: 'Overall Feeling', hint: 'How safe it feels right now' },
];

const INITIAL_SCORES: Record<AuditFactorKey, number> = {
  lighting: 3,
  openness: 3,
  visibility: 3,
  crowd: 3,
  security: 3,
  walkpath: 3,
  public_transport: 3,
  gender_usage: 3,
  feeling: 3,
};

export const PlaceAuditModal: React.FC<PlaceAuditModalProps> = ({
  visible,
  coordinates,
  onClose,
  onSubmitted,
}) => {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const [scores, setScores] = useState<Record<AuditFactorKey, number>>(INITIAL_SCORES);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      await EnvironmentService.submitPlaceAudit({
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
        ...scores,
        note: note.trim() || undefined,
      });
      Alert.alert(
        'Place Audit Submitted',
        'Thank you for rating this location! Your 9-factor audit helps improve community safety scores.',
      );
      setScores(INITIAL_SCORES);
      setNote('');
      onSubmitted?.();
      onClose();
    } catch (err: any) {
      Alert.alert(
        'Could Not Submit Audit',
        err?.response?.data?.message ||
          'Place audit could not be saved right now. Please try again later.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const avgScore = (
    AUDIT_FACTORS.reduce((sum, f) => sum + scores[f.key], 0) /
    AUDIT_FACTORS.length
  ).toFixed(1);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (!submitting) onClose();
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
                keyboardHeight > 0 ? 12 : Math.max(insets.bottom, 16),
            },
          ]}
        >
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>
                Rate Place Safety (9 Factors)
              </Text>
              <Text style={{ fontSize: 11, color: colors.textSecondary }}>
                Avg: {avgScore}/5 · {coordinates.latitude.toFixed(4)}°N,{' '}
                {coordinates.longitude.toFixed(4)}°E
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              disabled={submitting}
              style={submitting ? { opacity: 0.4 } : undefined}
              accessibilityLabel="Close place audit modal"
            >
              <Feather name="x" size={20} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 10, paddingBottom: 14 }}>
            {AUDIT_FACTORS.map(factor => {
              const current = scores[factor.key];
              return (
                <View
                  key={factor.key}
                  style={[
                    styles.factorRow,
                    {
                      backgroundColor: colors.backgroundInput,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.textPrimary, fontSize: 13, fontWeight: '700' }}>
                      {factor.label}
                    </Text>
                    <Text style={{ color: colors.textMuted, fontSize: 10.5 }}>
                      {factor.hint}
                    </Text>
                  </View>
                  <View style={styles.ratingRow}>
                    {[1, 2, 3, 4, 5].map(val => {
                      const active = current === val;
                      const bg = active
                        ? val <= 2
                          ? '#EF4444'
                          : val === 3
                            ? '#F59E0B'
                            : '#10B981'
                        : colors.backgroundCard;
                      return (
                        <TouchableOpacity
                          key={val}
                          style={[
                            styles.ratingDot,
                            {
                              backgroundColor: bg,
                              borderColor: active ? bg : colors.border,
                            },
                          ]}
                          onPress={() =>
                            setScores(prev => ({ ...prev, [factor.key]: val }))
                          }
                        >
                          <Text
                            style={{
                              color: active ? '#FFFFFF' : colors.textSecondary,
                              fontSize: 11.5,
                              fontWeight: '800',
                            }}
                          >
                            {val}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              );
            })}

            <TextInput
              style={[
                styles.noteInput,
                {
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                },
              ]}
              placeholder="Optional note (e.g., Dark stretch near bus stand)"
              placeholderTextColor={colors.textMuted}
              value={note}
              onChangeText={setNote}
              multiline
              maxLength={300}
            />
          </ScrollView>

          <TouchableOpacity
            style={[
              styles.submitBtn,
              { backgroundColor: colors.primary, opacity: submitting ? 0.6 : 1 },
            ]}
            disabled={submitting}
            onPress={handleSubmit}
          >
            {submitting ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <Feather name="check-circle" size={16} color="#FFFFFF" />
                <Text style={styles.submitBtnText}>Submit Safety Audit</Text>
              </>
            )}
          </TouchableOpacity>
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
    maxHeight: '88%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  title: { fontSize: 17, fontWeight: '800' },
  factorRow: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  ratingRow: { flexDirection: 'row', gap: 5 },
  ratingDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noteInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    minHeight: 64,
    textAlignVertical: 'top',
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 14,
    marginTop: 8,
  },
  submitBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});

export default PlaceAuditModal;
