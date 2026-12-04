import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Badge, Text, TextColor } from '../../atoms';
import { Card } from '../card';
import { KeyValueRow, KeyValueRowProps } from '../key-value-row';
import { styles } from './activity-detail-card.styles';

export interface ActivityDetailCardProps {
  title?: string;
  amountLabel?: string;
  amountColor: TextColor;
  status: 'Confirmed' | 'Failed';
  rows: KeyValueRowProps[];
}

// A transaction's status, title and amount, then its details: the Activity detail page and the assistant's in-place card look alike.
export const ActivityDetailCard = ({ title, amountLabel, amountColor, status, rows }: ActivityDetailCardProps): ReactElement => (
  <View style={styles.body}>
    <View style={styles.hero}>
      <Badge label={status} tone={status === 'Confirmed' ? 'success' : 'error'} />
      {title ? <Text variant='section'>{title}</Text> : null}
      {amountLabel && <Text variant='display' tabular color={amountColor} adjustsFontSizeToFit numberOfLines={1}>{amountLabel}</Text>}
    </View>
    <Card>
      {rows.map(row => <KeyValueRow key={row.label} {...row} />)}
    </Card>
  </View>
);
