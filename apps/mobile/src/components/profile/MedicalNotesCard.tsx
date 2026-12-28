import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { Feather } from '../common/Icon';

interface MedicalNotesCardProps {
  bloodGroup?: string | null;
  emergencyNotes?: string | null;
  isEncrypted?: boolean;
  allergies?: string | null;
  onPressUpdate: () => void;
}

export const MedicalNotesCard: React.FC<MedicalNotesCardProps> = ({
  bloodGroup,
  emergencyNotes,
  isEncrypted = false,
  allergies,
  onPressUpdate,
}) => {
  const { colors } = useTheme();

  return (
    <TouchableOpacity
      style={[
        styles.medicalCard,
        {
          backgroundColor: colors.backgroundCard,
          borderColor: colors.border,
        },
      ]}
      onPress={onPressUpdate}
      activeOpacity={0.8}
    >
      <View style={styles.medicalHeader}>
        <View style={styles.medicalHeaderLeft}>
          <Feather name="activity" size={15} color="#EF4444" />
          <Text
            style={styles.medicalTitle}
            numberOfLines={1}
          >
            Emergency Medical Card
          </Text>
          {isEncrypted && (
            <View
              style={{
                backgroundColor: 'rgba(16, 185, 129, 0.15)',
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 6,
                flexShrink: 0,
              }}
            >
              <Text
                style={{ color: '#10B981', fontSize: 9, fontWeight: '800' }}
              >
                PRIVATE
              </Text>
            </View>
          )}
        </View>
        <Text style={[styles.medicalActionText, { color: colors.primary }]}>
          Update ›
        </Text>
      </View>
      <View style={styles.medicalContent}>
        <View style={styles.bloodChip}>
          <Text style={styles.bloodChipText}>
            {bloodGroup ? `Blood: ${bloodGroup}` : 'Blood Group: Not Set'}
          </Text>
        </View>
        <Text
          style={[styles.medicalNotes, { color: colors.textSecondary }]}
          numberOfLines={2}
        >
          {allergies
            ? `Allergies: ${allergies}${emergencyNotes ? ` · ${emergencyNotes}` : ''}`
            : emergencyNotes ||
              'Tap to add blood group, allergies & health notes'}
        </Text>
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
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
    gap: 8,
  },
  medicalHeaderLeft: {
    flex: 1,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  medicalTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#EF4444',
    flexShrink: 1,
  },
  medicalActionText: {
    fontSize: 12,
    fontWeight: '700',
    flexShrink: 0,
  },
  medicalContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bloodChip: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  bloodChipText: {
    color: '#EF4444',
    fontSize: 11,
    fontWeight: '800',
  },
  medicalNotes: {
    flex: 1,
    fontSize: 11,
  },
});

export default MedicalNotesCard;
