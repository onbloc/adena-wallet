import React, { ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { HapticKind } from '../../../domain/haptics';
import { useHaptics } from '../../../hooks/use-haptics';
import { useThemeColors } from '../../../theme';
import { Icon } from '../icon';
import { Text } from '../text';
import { styles } from './checkbox.styles';

export type CheckboxValue = 'off' | 'on' | 'mixed';

export interface CheckboxProps {
  label: string;
  // Smaller second line under the label.
  description?: string;
  value: CheckboxValue;
  onChange?: (next: boolean) => void;
  disabled?: boolean;
}

export const Checkbox = ({ label, description, value, onChange, disabled = false }: CheckboxProps): ReactElement => {
  const colors = useThemeColors();
  const filled = value !== 'off';
  const fill = disabled ? colors.action.disabled : colors.action.primary;

  const playHaptic = useHaptics();

  const handlePress = (): void => {
    playHaptic(HapticKind.SELECTION);
    onChange?.(value !== 'on');
  };

  return (
    <Pressable
      accessibilityRole='checkbox'
      accessibilityState={{ checked: value === 'mixed' ? 'mixed' : value === 'on', disabled }}
      accessibilityLabel={description ? `${label}, ${description}` : undefined}
      disabled={disabled}
      onPress={handlePress}
      style={[styles.row, description !== undefined && styles.rowTop]}
    >
      <View
        style={[
          styles.box,
          description !== undefined && styles.boxTop,
          filled ? { backgroundColor: fill, borderColor: fill } : { borderColor: disabled ? colors.border.subtle : colors.border.input },
        ]}
      >
        {value === 'on' && <Icon name='check' size={14} color={disabled ? colors.text.disabled : colors.text.inverse} />}
        {value === 'mixed' && <View style={[styles.dash, { backgroundColor: disabled ? colors.text.disabled : colors.text.inverse }]} />}
      </View>
      {description
        ? (
            <View style={styles.texts}>
              <Text variant='body' color={disabled ? 'disabled' : 'primary'}>{label}</Text>
              <Text variant='meta' color={disabled ? 'disabled' : 'secondary'}>{description}</Text>
            </View>
          )
        : <Text variant='body' color={disabled ? 'disabled' : 'primary'} style={styles.label}>{label}</Text>}
    </Pressable>
  );
};
