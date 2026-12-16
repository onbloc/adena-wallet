import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Divider, Text } from '../../atoms';
import { FeeSelectorProps } from '../fee-selector';
import { InlineAlert } from '../inline-alert';
import { KeyValueRow } from '../key-value-row';
import { ReviewSheet, ReviewSheetProps } from '../review-sheet';
import { useStyles } from './transaction-review-sheet.styles';

// All labels are pre-formatted with their symbols (fees are always in the native token).
export interface TransactionReview {
  title: string;
  confirmLabel: string;
  // The large line: what is sent or allowed, or the function a call runs.
  headline: {
    // e.g. "You send".
    caption?: string;
    value: string;
    // The symbol beside a bare number.
    unit?: string;
    // Under the headline: a fiat estimate, or the realm a call goes to.
    sublabel?: string;
  };
  // Who it goes to, for a transaction that sends or allows something to someone; `label` is "To" unless set.
  recipient?: { label?: string; name?: string; address: string };
  // Details below, in order: wallet, network, memo, realm, arguments, attached coins...
  rows: ReviewSheetProps['rows'];
  // A warning shown before anything else, e.g. that this send replaces an unconfirmed one.
  notice?: string;
  // Warnings that come with the transaction itself, shown after `notice`.
  notices?: string[];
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

// The review every transaction the app asks the user to sign looks like: a headline, who it goes to, the details, the fee,
// a confirm button. The Send flow's review is drawn the same way; transfers, allowances and the assistant's realm calls
// differ only in the fields they fill.
export const TransactionReviewSheet = ({ review, error, confirming, onConfirm, onClose }: TransactionReviewSheetProps): ReactElement => {
  const styles = useStyles();
  const { headline, recipient } = review;

  return (
    <ReviewSheet
      visible
      title={review.title}
      rows={review.rows}
      fee={review.fee}
      totals={review.totalLabel !== undefined && (
        <>
          <Divider />
          <KeyValueRow label='Total' value={review.totalLabel} emphasis />
          {review.totalFiatLabel && (
            <Text variant='meta' color='secondary' tabular align='right'>{`${review.totalFiatLabel} including network fee`}</Text>
          )}
        </>
      )}
      error={error}
      notice={review.notice}
      confirmLabel={review.confirmLabel}
      confirming={confirming}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      {review.notices?.map(item => <InlineAlert key={item} tone='warning' title={item} />)}
      <View style={styles.headline}>
        {headline.caption ? <Text variant='meta' color='secondary' style={styles.caps}>{headline.caption}</Text> : null}
        {headline.unit
          ? (
              <View style={styles.headlineRow}>
                <Text variant='display' tabular adjustsFontSizeToFit numberOfLines={1} style={styles.headlineValue}>{headline.value}</Text>
                <Text variant='row'>{headline.unit}</Text>
              </View>
            )
          : <Text variant='display' tabular adjustsFontSizeToFit numberOfLines={1}>{headline.value}</Text>}
        {headline.sublabel ? <Text variant='body' color='secondary' tabular selectable>{headline.sublabel}</Text> : null}
      </View>
      {recipient && (
        <View style={styles.recipient}>
          <Text variant='meta' style={[styles.caps, styles.inverseMuted]}>{recipient.label ?? 'To'}</Text>
          {recipient.name ? <Text variant='section' color='inverse'>{recipient.name}</Text> : null}
          <Text variant='meta' color='inverse' tabular selectable style={styles.inverseMuted}>{recipient.address}</Text>
        </View>
      )}
    </ReviewSheet>
  );
};
