import React, { ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';

import { makeStyles, spacing } from '../../../theme';
import { Text } from '../../atoms';

export interface DappRequestRowsProps {
  memo?: string;
  // Message signatures, and requests signing on a network other than the selected one.
  network?: string;
  fee?: string;
  storageDeposit?: string;
  accountName?: string;
}

const useStyles = makeStyles(colors => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.space16,
    minHeight: 52,
  },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border.input },
  stacked: { gap: spacing.space4, paddingVertical: spacing.space8 },
  value: { flexShrink: 1 },
}));

const Row = ({ label, value, divider = true }: { label: string; value: string; divider?: boolean }): ReactElement => {
  const styles = useStyles();

  return (
    <View style={[styles.row, divider && styles.divider]}>
      <Text variant='row'>{label}</Text>
      <Text variant='meta' color='secondary' align='right' numberOfLines={1} tabular selectable style={styles.value}>{value}</Text>
    </View>
  );
};

// Rows under the request: the memo when set, the network when given, the fee and storage deposit for transactions, then the signing wallet.
export const DappRequestRows = ({ memo, network, fee, storageDeposit, accountName }: DappRequestRowsProps): ReactElement => {
  const styles = useStyles();

  return (
    <View>
      {memo
        ? (
            <View style={styles.stacked}>
              <Text variant='row'>Memo</Text>
              <Text variant='body' selectable>{memo}</Text>
            </View>
          )
        : null}
      {network ? <Row label='Network' value={network} /> : null}
      {fee ? <Row label='Network fee' value={fee} /> : null}
      {storageDeposit ? <Row label='Storage deposit' value={storageDeposit} /> : null}
      {/* The wallet row closes the list without a hairline. */}
      {accountName ? <Row label='Wallet' value={accountName} divider={false} /> : null}
    </View>
  );
};
