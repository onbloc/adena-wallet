import React, { ReactElement, ReactNode } from 'react';
import { View } from 'react-native';

import { Divider, Text } from '../../atoms';
import { FeeSelectorProps } from '../fee-selector';
import { ReviewSheet, ReviewSheetProps } from '../review-sheet';
import { styles } from './transaction-review-sheet.styles';

// All labels are pre-formatted with their symbols (fees are always in the native token).
export interface TransactionReview {
  title: string;
  confirmLabel: string;
  // The large line: a token amount with its icon, or the function a call runs.
  headline: {
    label: string;
    // Under the headline: a fiat estimate, or the realm a call goes to.
    sublabel?: string;
    icon?: ReactNode;
  };
  // Who it goes to, for a transaction that sends or allows something to someone; `label` is "To" unless set.
  recipient?: { label?: string; name?: string; address: string };
  // Details below, in order: network, memo, realm, arguments, attached coins...
  rows: ReviewSheetProps['rows'];
  totalLabel?: string;
  totalFiatLabel?: string;
  fee: FeeSelectorProps;
}

export interface TransactionReviewSheetProps {
  review: TransactionReview;
  error?: string;
  confirming: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

// The review every transaction the app asks the user to sign looks like: a headline, the details, the fee, a confirm button.
// Transfers and the assistant's realm calls differ only in the fields they fill.
export const TransactionReviewSheet = ({ review, error, confirming, onConfirm, onClose }: TransactionReviewSheetProps): ReactElement => (
  <ReviewSheet
    visible
    title={review.title}
    rows={review.rows}
    fee={review.fee}
    totals={review.totalLabel !== undefined && (
      <>
        <Divider />
        <View style={styles.totalRow}>
          <Text variant='meta' color='secondary'>Total</Text>
          <Text variant='row' tabular selectable style={styles.totalValue}>{review.totalLabel}</Text>
        </View>
        {review.totalFiatLabel && (
          <Text variant='meta' color='secondary' tabular align='right'>{`${review.totalFiatLabel} including network fee`}</Text>
        )}
      </>
    )}
    error={error}
    confirmLabel={review.confirmLabel}
    confirming={confirming}
    onConfirm={onConfirm}
    onClose={onClose}
  >
    <View style={styles.headline}>
      <View style={styles.headlineRow}>
        {review.headline.icon}
        <Text variant='display' tabular adjustsFontSizeToFit numberOfLines={1} style={styles.headlineLabel}>{review.headline.label}</Text>
      </View>
      {review.headline.sublabel ? <Text variant='meta' color='secondary' tabular align='center' selectable>{review.headline.sublabel}</Text> : null}
    </View>
    {review.recipient && (
      <View style={styles.recipient}>
        <Text variant='meta' color='secondary'>{review.recipient.label ?? 'To'}</Text>
        {review.recipient.name ? <Text variant='row'>{review.recipient.name}</Text> : null}
        <Text variant='meta' color='secondary' tabular selectable>{review.recipient.address}</Text>
      </View>
    )}
  </ReviewSheet>
);
