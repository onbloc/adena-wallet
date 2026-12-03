import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Skeleton, Text, TextColor } from '../../atoms';
import { useStyles } from './balance-card.styles';

export interface BalanceCardProps {
  label?: string;
  value?: string;
  caption?: string;
  captionColor?: TextColor;
  loading?: boolean;
}

// Inverted card: dark on the light theme, light on the dark theme.
export const BalanceCard = ({ label = 'Total balance', value, caption, captionColor, loading = false }: BalanceCardProps): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.card} testID='balance-card'>
      <Text variant='tab' color='inverse' style={styles.label}>{label.toUpperCase()}</Text>
      {loading || value === undefined
        ? <Skeleton width={180} height={40} />
        : <Text variant='display' color='inverse' tabular adjustsFontSizeToFit numberOfLines={1}>{value}</Text>}
      {caption && <Text variant='meta' color={captionColor ?? 'inverse'} tabular style={!captionColor && styles.caption}>{caption}</Text>}
    </View>
  );
};
