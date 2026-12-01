import React, { ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, IconName, Text } from '../../atoms';
import { useStyles } from './action-grid.styles';

export interface ActionGridItem {
  key: string;
  label: string;
  icon: IconName;
  // Rendered disabled when omitted.
  onPress?: () => void;
  testID?: string;
}

export interface ActionGridProps {
  items: ActionGridItem[];
}

// Two-column tiles, e.g. Buy / Send / Receive / Scan on the wallet home.
export const ActionGrid = ({ items }: ActionGridProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <View style={styles.grid}>
      {items.map((item) => {
        const disabled = !item.onPress;
        const tint = disabled ? colors.text.disabled : colors.icon.primary;

        return (
          <Pressable
            key={item.key}
            accessibilityRole='button'
            accessibilityLabel={item.label}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={item.onPress}
            testID={item.testID}
            style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
          >
            <Icon name={item.icon} size={18} color={tint} />
            <Text variant='meta' style={[styles.label, disabled && { color: colors.text.disabled }]}>{item.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
};
