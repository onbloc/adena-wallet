import React, { ReactElement, ReactNode } from 'react';
import { Pressable, PressableStateCallbackType, StyleProp, View, ViewStyle } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, IconName, Spinner, Text } from '../../atoms';
import { useStyles } from './sheet-menu-row.styles';

export interface SheetMenuRowProps {
  label: string;
  description?: string;
  icon?: IconName;
  leading?: ReactNode;
  // Right-aligned meta text, e.g. a balance.
  value?: string;
  loading?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  // Taller rows for sheets drawn on a looser rhythm (Switch wallet, Add wallet).
  minHeight?: number;
  onPress: () => void;
  testID?: string;
}

// Flat sheet row with a hairline below, as in the wallet switcher and the Add wallet menu.
export const SheetMenuRow = ({ label, description, icon, leading, value, loading = false, disabled = false, destructive = false, minHeight, onPress, testID }: SheetMenuRowProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const tint = disabled ? colors.text.disabled : destructive ? colors.status.error : colors.icon.primary;
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.row, minHeight !== undefined && { minHeight }, pressed && styles.pressed];

  return (
    <Pressable
      testID={testID}
      accessibilityRole='button'
      accessibilityLabel={[label, description, value].filter(Boolean).join(', ')}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={stylePressable}
    >
      {leading}
      {icon && <Icon name={icon} size={22} color={tint} />}
      <View style={styles.texts}>
        <Text variant='row' color={disabled ? 'disabled' : destructive ? 'error' : 'primary'} numberOfLines={1}>{label}</Text>
        {description && <Text variant='meta' color='secondary' numberOfLines={1}>{description}</Text>}
      </View>
      {loading ? <Spinner /> : value !== undefined && <Text variant='meta' color='secondary' tabular numberOfLines={1} style={styles.value}>{value}</Text>}
    </Pressable>
  );
};
