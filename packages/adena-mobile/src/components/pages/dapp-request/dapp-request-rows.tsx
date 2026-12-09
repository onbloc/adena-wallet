import React, { ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';

import { sizes, spacing } from '../../../theme';
import { Text } from '../../atoms';

export interface DappRequestRowsProps {
  memo?: string;
  network?: string;
  fee?: string;
  accountName?: string;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.space16, minHeight: sizes.controlCompact },
  stacked: { gap: spacing.space4, paddingVertical: spacing.space8 },
  label: { fontSize: 15, lineHeight: 20 },
  value: { flexShrink: 1 },
});

const Row = ({ label, value }: { label: string; value: string }): ReactElement => (
  <View style={styles.row}>
    <Text variant='body' color='secondary' style={styles.label}>{label}</Text>
    <Text variant='body' align='right' numberOfLines={1} tabular selectable style={styles.value}>{value}</Text>
  </View>
);

// Rows under the request: the memo when set, the network signed on, the fee for transactions, then the signing wallet.
export const DappRequestRows = ({ memo, network, fee, accountName }: DappRequestRowsProps): ReactElement => (
  <View>
    {memo
      ? (
          <View style={styles.stacked}>
            <Text variant='body' color='secondary' style={styles.label}>Memo</Text>
            <Text variant='body' selectable>{memo}</Text>
          </View>
        )
      : null}
    {network ? <Row label='Network' value={network} /> : null}
    {fee ? <Row label='Network fee' value={fee} /> : null}
    {accountName ? <Row label='Wallet' value={accountName} /> : null}
  </View>
);
