import React, { ReactElement } from 'react';
import { Pressable, PressableStateCallbackType, StyleProp, View, ViewStyle } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, IconName, Text, TextColor } from '../../atoms';
import { AmountTone } from '../../view-models';
import { useStyles } from './activity-row.styles';

export interface ActivityRowProps {
  title: string;
  description?: string;
  amountLabel?: string;
  tone: AmountTone;
  failed: boolean;
  extraInfo?: string;
  icon: IconName;
  // Subtitle that already carries the amount (e.g. "1.5 GNOT to g1…"); the trailing amount is then dropped.
  summary?: string;
  // Trailing time, e.g. "5m" or "Jul 16".
  timeLabel?: string;
  onPress?: () => void;
}

const AMOUNT_COLOR: Record<ActivityRowProps['tone'], TextColor> = { positive: 'success', default: 'primary', muted: 'disabled' };

// Status is a word, an icon and a color: failed rows carry all three.
export const ActivityRow = ({ title, description, amountLabel, tone, failed, extraInfo, icon, summary, timeLabel, onPress }: ActivityRowProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const subtitle = summary ?? description;
  const trailingAmount = summary ? undefined : amountLabel;
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.row, pressed && styles.pressed];

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={[title, subtitle, trailingAmount, timeLabel, failed ? 'Failed' : undefined].filter(Boolean).join(', ')}
      onPress={onPress}
      style={stylePressable}
    >
      <Icon name={failed ? 'error' : icon} size={22} color={failed ? colors.status.error : colors.icon.primary} />
      <View style={styles.texts}>
        <Text variant='row' numberOfLines={1}>{extraInfo ? `${title} ${extraInfo}` : title}</Text>
        <Text variant='meta' color={failed ? 'error' : 'secondary'} tabular numberOfLines={1}>{failed ? 'Failed' : subtitle}</Text>
      </View>
      {(trailingAmount || timeLabel) && (
        <View style={styles.trailing}>
          {trailingAmount && <Text variant='row' tabular color={AMOUNT_COLOR[tone]} numberOfLines={1}>{trailingAmount}</Text>}
          {timeLabel && <Text variant='meta' color='secondary' tabular numberOfLines={1}>{timeLabel}</Text>}
        </View>
      )}
    </Pressable>
  );
};
