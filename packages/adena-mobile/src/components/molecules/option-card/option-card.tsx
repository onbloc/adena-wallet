import React, { ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, IconName, Text } from '../../atoms';
import { useStyles } from './option-card.styles';

export interface OptionCardProps {
  icon: IconName;
  title: string;
  description?: string;
  // Without a handler the card is informational and shows no chevron.
  onPress?: () => void;
  disabled?: boolean;
  // 'row' is the flat list style with a hairline below (onboarding choices); 'card' is the filled tile.
  variant?: 'card' | 'row';
  // Short tag before the chevron, e.g. "Quick" or a timestamp.
  trailingLabel?: string;
  testID?: string;
}

export const OptionCard = ({ icon, title, description, onPress, disabled = false, variant = 'card', trailingLabel, testID }: OptionCardProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const row = variant === 'row';

  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityState={{ disabled }}
      disabled={disabled || !onPress}
      onPress={onPress}
      style={({ pressed }) => [row ? styles.row : styles.card, pressed && (row ? styles.rowPressed : styles.pressed), disabled && styles.disabled]}
      testID={testID}
    >
      {row
        ? <View style={styles.rowIcon}><Icon name={icon} size={24} color={colors.icon.primary} /></View>
        : (
            <View style={styles.iconBox}>
              <Icon name={icon} size={24} color={colors.icon.primary} />
            </View>
          )}
      <View style={styles.texts}>
        <Text variant={row ? 'row' : 'section'}>{title}</Text>
        {description && <Text variant='meta' color='secondary' style={!row && styles.description}>{description}</Text>}
      </View>
      {trailingLabel && <Text variant='meta' color='secondary' style={!row && styles.trailingLabel}>{trailingLabel}</Text>}
      {onPress && <Icon name='chevronRight' size={20} color={colors.icon.primary} />}
    </Pressable>
  );
};
