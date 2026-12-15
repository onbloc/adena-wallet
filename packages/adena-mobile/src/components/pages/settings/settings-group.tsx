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
  onPress: () => void;
  testID?: string;
}

// Flat row inside a settings group: optional glyph, bold label, value and chevron.
export const SettingsRow = ({ label, description, value, valueColor = 'secondary', icon, leading, destructive, onPress, testID }: SettingsRowProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.row, styles.linkRow, pressed && styles.pressed];

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={[label, description, value].filter(Boolean).join(', ')}
      onPress={onPress}
      style={stylePressable}
      testID={testID}
    >
      {leading}
      {icon && <Icon name={icon} size={20} color={destructive ? colors.status.error : colors.icon.primary} />}
      <View style={styles.texts}>
        <Text variant='row' color={destructive ? 'error' : 'primary'} numberOfLines={1}>{label}</Text>
        {description && <Text variant='meta' color='secondary' numberOfLines={1}>{description}</Text>}
      </View>
      {value !== undefined && <Text variant='meta' color={valueColor} numberOfLines={1} style={styles.value}>{value}</Text>}
      {!destructive && <Icon name='chevronRight' size={20} color={colors.icon.primary} />}
    </Pressable>
  );
};

export const SettingsSwitchRow = ({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.row}>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} />
      <Text variant='body' style={styles.texts}>{label}</Text>
    </View>
  );
};

// Rounded card with its title inside.
export const SettingsGroup = ({ title, children }: PropsWithChildren<{ title?: string }>): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.group}>
      {title && <Text variant='row' color='secondary' accessibilityRole='header' style={styles.title}>{title}</Text>}
      {/* Skipped (false/null) rows drop out here, so the hairline never doubles or trails. */}
      {/* eslint-disable-next-line @eslint-react/no-children-to-array */}
      {Children.toArray(children).filter(isValidElement).map((child, index) => (
        <View key={child.key} style={index > 0 && styles.divider}>{child}</View>
      ))}
    </View>
  );
};
