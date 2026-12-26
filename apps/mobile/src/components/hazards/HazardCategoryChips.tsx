import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
} from 'react-native';
import { HazardCategory } from '@safora/shared-types';
import { useTheme } from '../../theme/ThemeContext';
import { Icon, IconFamily } from '../common/Icon';

export type ExtendedHazardCategory = HazardCategory | 'damaged_bridge';

export interface CategoryOption {
  id: ExtendedHazardCategory;
  label: string;
  iconName: string;
  iconFamily: IconFamily;
  regular?: boolean;
}

export const HAZARD_CATEGORIES: CategoryOption[] = [
  {
    id: 'lighting',
    label: 'Poor Lighting',
    iconName: 'lightbulb',
    iconFamily: 'fa',
    regular: true,
  },
  {
    id: 'road_hazard',
    label: 'Road Trench / Hazard',
    iconName: 'road',
    iconFamily: 'fa',
  },
  {
    id: 'waterlogging',
    label: 'Waterlogging',
    iconName: 'droplet',
    iconFamily: 'feather',
  },
  {
    id: 'isolated_area',
    label: 'Isolated Trail',
    iconName: 'eye-off',
    iconFamily: 'feather',
  },
  { id: 'traffic', label: 'Traffic Danger', iconName: 'car', iconFamily: 'fa' },
  {
    id: 'harassment',
    label: 'Harassment',
    iconName: 'shield-off',
    iconFamily: 'feather',
  },
  {
    id: 'landslide',
    label: 'Landslide / Block',
    iconName: 'alert-octagon',
    iconFamily: 'feather',
  },
  {
    id: 'damaged_bridge',
    label: 'Damaged Bridge',
    iconName: 'alert-triangle',
    iconFamily: 'feather',
  },
  {
    id: 'wildlife',
    label: 'Wildlife',
    iconName: 'compass',
    iconFamily: 'feather',
  },
  {
    id: 'poor_coverage',
    label: 'Low Signal',
    iconName: 'wifi-off',
    iconFamily: 'feather',
  },
  {
    id: 'other',
    label: 'Other Hazard',
    iconName: 'alert-triangle',
    iconFamily: 'feather',
  },
];

interface HazardCategoryChipsProps {
  category: ExtendedHazardCategory;
  onSelectCategory: (category: HazardCategory) => void;
  customCategoryTitle: string;
  onChangeCustomCategoryTitle: (text: string) => void;
}

export const HazardCategoryChips: React.FC<HazardCategoryChipsProps> = ({
  category,
  onSelectCategory,
  customCategoryTitle,
  onChangeCustomCategoryTitle,
}) => {
  const { colors } = useTheme();

  return (
    <>
      <View style={styles.group}>
        <Text style={[styles.label, { color: colors.textPrimary }]}>
          Hazard Category
        </Text>
        <View style={styles.categoriesGrid}>
          {HAZARD_CATEGORIES.map(cat => (
            <TouchableOpacity
              key={cat.id}
              style={[
                styles.categoryCard,
                {
                  backgroundColor:
                    category === cat.id
                      ? 'rgba(56, 189, 248, 0.15)'
                      : colors.backgroundInput,
                  borderColor: category === cat.id ? '#38BDF8' : colors.border,
                },
              ]}
              onPress={() => onSelectCategory(cat.id as HazardCategory)}
              activeOpacity={0.8}
            >
              <View style={styles.categoryIconWrap}>
                <Icon
                  name={cat.iconName}
                  family={cat.iconFamily}
                  regular={cat.regular}
                  size={18}
                  color={category === cat.id ? '#38BDF8' : colors.textSecondary}
                />
              </View>
              <Text
                style={[
                  styles.categoryLabel,
                  {
                    color:
                      category === cat.id ? '#38BDF8' : colors.textSecondary,
                  },
                ]}
              >
                {cat.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {category === 'other' && (
        <View style={styles.group}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>
            Specify Hazard Name / Type{' '}
            <Text style={styles.opt}>(Optional)</Text>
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
            placeholder="e.g., Broken Footbridge, Exposed Electrical Cable"
            placeholderTextColor={colors.textMuted}
            value={customCategoryTitle}
            onChangeText={onChangeCustomCategoryTitle}
          />
        </View>
      )}
    </>
  );
};

const styles = StyleSheet.create({
  group: {
    marginBottom: 16,
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 8,
  },
  opt: {
    fontWeight: '400',
    fontSize: 11,
    color: '#94A3B8',
  },
  categoriesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  categoryCard: {
    width: '31%',
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  categoryIconWrap: {
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryLabel: {
    fontSize: 10,
    fontWeight: '700',
    textAlign: 'center',
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 13,
  },
});

export default HazardCategoryChips;
