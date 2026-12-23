import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { useInverseThemeColors, useThemeColors } from '../../../theme';
import { Skeleton, Text, TextColor } from '../../atoms';
import { Trend } from '../../view-models';
import { Sparkline } from '../sparkline';
import { useStyles } from './balance-card.styles';

export interface BalanceCardProps {
  label?: string;
  value?: string;
  caption?: string;
  // `success` / `error` tint the caption and `disabled` greys it (e.g. a first wallet's zero change); anything
  // else keeps the muted text.
  captionColor?: TextColor;
  loading?: boolean;
  // Portfolio values over the period, drawn beside the total; hidden with fewer than two points.
  series?: number[];
  seriesTrend?: Trend;
  // Unfilled variant on the canvas.
  plain?: boolean;
}

// Inverted card: dark on the light theme, light on the dark theme.
export const BalanceCard = ({ label = 'Total balance', value, caption, captionColor, loading = false, series, seriesTrend, plain = false }: BalanceCardProps): ReactElement => {
  const styles = useStyles();
  // Status colors come from the opposite scheme so they keep contrast on the inverted fill.
  const inverse = useInverseThemeColors();
  const colors = useThemeColors();
  const palette = plain ? colors : inverse;
  const textColor: TextColor = plain ? 'primary' : 'inverse';
  const statusColor = captionColor === 'success'
    ? palette.status.success
    : captionColor === 'error' ? palette.status.error : captionColor === 'disabled' ? colors.text.disabled : undefined;
  const lineColor = seriesTrend === Trend.NEGATIVE ? palette.status.error : seriesTrend === Trend.POSITIVE ? palette.status.success : palette.text.secondary;
  const showSeries = !loading && value !== undefined && (series?.length ?? 0) > 1;

  return (
    <View style={plain ? styles.plain : styles.card} testID='balance-card'>
      <Text variant='tab' color={plain ? 'secondary' : 'inverse'} style={styles.label}>{label.toUpperCase()}</Text>
      {loading || value === undefined
        ? <Skeleton width={180} height={40} />
        : (
            <View style={styles.valueRow}>
              <Text variant='display' color={textColor} tabular adjustsFontSizeToFit numberOfLines={1} style={styles.value}>{value}</Text>
              {showSeries && <Sparkline values={series ?? []} color={lineColor} accessibilityLabel='Portfolio value today' />}
            </View>
          )}
      {caption && (
        <Text
          variant='meta'
          color={plain ? 'secondary' : 'inverse'}
          tabular
          style={statusColor ? { color: statusColor } : plain ? undefined : styles.caption}
          testID='balance-card-caption'
        >
          {caption}
        </Text>
      )}
    </View>
  );
};
