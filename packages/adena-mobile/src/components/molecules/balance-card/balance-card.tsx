import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { useInverseThemeColors } from '../../../theme';
import { Skeleton, Text, TextColor } from '../../atoms';
import { useStyles } from './balance-card.styles';

export interface BalanceCardProps {
  label?: string;
  value?: string;
  caption?: string;
  // `success` / `error` tint the caption; anything else keeps the muted inverse text.
  captionColor?: TextColor;
  loading?: boolean;
}

// Inverted card: dark on the light theme, light on the dark theme.
export const BalanceCard = ({ label = 'Total balance', value, caption, captionColor, loading = false }: BalanceCardProps): ReactElement => {
  const styles = useStyles();
  // Status colors come from the opposite scheme so they keep contrast on the inverted fill.
  const inverse = useInverseThemeColors();
  const statusColor = captionColor === 'success' ? inverse.status.success : captionColor === 'error' ? inverse.status.error : undefined;

  return (
    <View style={styles.card} testID='balance-card'>
      <Text variant='tab' color='inverse' style={styles.label}>{label.toUpperCase()}</Text>
      {loading || value === undefined
        ? <Skeleton width={180} height={40} />
        : <Text variant='display' color='inverse' tabular adjustsFontSizeToFit numberOfLines={1}>{value}</Text>}
      {caption && (
        <Text variant='meta' color='inverse' tabular style={statusColor ? { color: statusColor } : styles.caption} testID='balance-card-caption'>
          {caption}
        </Text>
      )}
    </View>
  );
};
