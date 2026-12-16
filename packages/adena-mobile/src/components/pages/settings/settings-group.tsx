import React, { Children, isValidElement, PropsWithChildren, ReactElement, ReactNode } from 'react';
import { Pressable, PressableStateCallbackType, StyleProp, View, ViewStyle } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, IconName, Switch, Text, TextColor } from '../../atoms';
import { useStyles } from './settings-group.styles';

export interface SettingsRowProps {
  label: string;
  description?: string;
  value?: string;
  valueColor?: TextColor;
  icon?: IconName;
  leading?: ReactNode;
  destructive?: boolean;
  // A row outside a group: taller, with its own bottom hairline.
  standalone?: boolean;
  onPress: () => void;
  testID?: string;
}

const ROW_HIT_SLOP = { top: 3, bottom: 3 };

// Flat row inside a settings group: optional glyph, bold label, value and chevron.
export const SettingsRow = ({ label, description, value, valueColor = 'secondary', icon, leading, destructive, standalone, onPress, testID }: SettingsRowProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.row, standalone && styles.standaloneRow, pressed && styles.pressed];

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={[label, description, value].filter(Boolean).join(', ')}
      onPress={onPress}
      // Keeps the 38pt row at a 44pt touch target; rows sit 8pt apart so the slops never overlap.
      hitSlop={standalone ? undefined : ROW_HIT_SLOP}
      style={stylePressable}
      testID={testID}
    >
      {leading}
      {icon && <Icon name={icon} size={24} color={destructive ? colors.status.error : colors.icon.primary} />}
      <View style={styles.texts}>
        <Text variant='row' color={destructive ? 'error' : 'primary'} numberOfLines={1}>{label}</Text>
        {description && <Text variant='meta' color='secondary' numberOfLines={1}>{description}</Text>}
      </View>
      {value !== undefined && <Text variant='meta' color={valueColor} numberOfLines={1} style={styles.value}>{value}</Text>}
      {!destructive && <Icon name='chevronRight' size={20} color={colors.icon.primary} />}
    </Pressable>
  );
};

// Label first, switch trailing.
export const SettingsSwitchRow = ({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.switchRow}>
      <Text variant='body' style={styles.texts}>{label}</Text>
      <View style={styles.switchTarget}>
        <Switch value={value} onValueChange={onChange} accessibilityLabel={label} />
      </View>
    </View>
  );
};

// Flat group: secondary title over the rows.
export const SettingsGroup = ({ title, children }: PropsWithChildren<{ title?: string }>): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.group}>
      {title && <Text variant='row' color='secondary' accessibilityRole='header'>{title}</Text>}
      {/* Skipped (false/null) rows drop out here, so the last row never gets a trailing hairline. */}
      {/* eslint-disable-next-line @eslint-react/no-children-to-array */}
      {Children.toArray(children).filter(isValidElement).map((child, index, rows) => (
        <View key={child.key} style={index < rows.length - 1 && styles.divider}>{child}</View>
      ))}
    </View>
  );
};
