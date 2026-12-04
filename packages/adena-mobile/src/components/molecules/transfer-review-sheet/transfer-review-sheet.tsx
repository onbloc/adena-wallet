import React, { ReactElement } from 'react';

import { LocalTokenIcon } from '../../../domain/token';
import { FeeSelectorProps } from '../fee-selector';
import { TokenImage } from '../token-image';
import { TransactionReview, TransactionReviewSheet } from '../transaction-review-sheet';

// All labels are pre-formatted with their symbols (fees are always in the native token).
export interface TransferReview {
  amountLabel: string;
  amountFiatLabel?: string;
  recipientName?: string;
  recipientAddress: string;
  networkName: string;
  memo?: string;
  // Contract of a GRC20 token, shown so the user can tell look-alike tokens apart.
  tokenRealm?: string;
  totalLabel?: string;
  totalFiatLabel?: string;
  fee: FeeSelectorProps;
}

export interface TransferReviewSheetProps {
  review: TransferReview;
  symbol: string;
  tokenLocalIcon?: LocalTokenIcon;
  tokenImageUrl?: string;
  error?: string;
  confirming: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

// A token transfer as the shared transaction review shows it.
export const toTransferReview = ({ review, symbol, tokenLocalIcon, tokenImageUrl }: Pick<TransferReviewSheetProps, 'review' | 'symbol' | 'tokenLocalIcon' | 'tokenImageUrl'>): TransactionReview => ({
  title: 'Review transfer',
  confirmLabel: 'Confirm send',
  headline: {
    label: review.amountLabel,
    sublabel: review.amountFiatLabel,
    icon: <TokenImage symbol={symbol} localIcon={tokenLocalIcon} imageUrl={tokenImageUrl} size={32} />,
  },
  recipient: { name: review.recipientName, address: review.recipientAddress },
  rows: [
    { label: 'Network', value: review.networkName, emphasis: true },
    ...(review.memo ? [{ label: 'Memo', value: review.memo, multiline: true }] : []),
    ...(review.tokenRealm ? [{ label: 'Token realm', value: review.tokenRealm, multiline: true }] : []),
  ],
  totalLabel: review.totalLabel,
  totalFiatLabel: review.totalFiatLabel,
  fee: review.fee,
});

export interface ApprovalReview {
  amountLabel: string;
  spenderName?: string;
  spenderAddress: string;
  networkName: string;
  // Contract of the GRC20 token, shown so the user can tell look-alike tokens apart.
  tokenRealm?: string;
  fee: FeeSelectorProps;
}

// A token allowance as the shared transaction review shows it: what the spender may use, and who it is.
export const toApprovalReview = ({ review, symbol, tokenLocalIcon, tokenImageUrl }: Pick<TransferReviewSheetProps, 'symbol' | 'tokenLocalIcon' | 'tokenImageUrl'> & { review: ApprovalReview }): TransactionReview => ({
  title: 'Review approval',
  confirmLabel: 'Confirm approval',
  headline: {
    label: review.amountLabel,
    icon: <TokenImage symbol={symbol} localIcon={tokenLocalIcon} imageUrl={tokenImageUrl} size={32} />,
  },
  recipient: { label: 'Spender', name: review.spenderName, address: review.spenderAddress },
  rows: [
    { label: 'Network', value: review.networkName, emphasis: true },
    ...(review.tokenRealm ? [{ label: 'Token realm', value: review.tokenRealm, multiline: true }] : []),
    { label: 'Allowance', value: 'Replaces an earlier approval for this spender and token', multiline: true },
  ],
  fee: review.fee,
});

// Token transfer review shared by the Send flow and the assistant, so both look the same.
export const TransferReviewSheet = ({ review, symbol, tokenLocalIcon, tokenImageUrl, error, confirming, onConfirm, onClose }: TransferReviewSheetProps): ReactElement => (
  <TransactionReviewSheet
    review={toTransferReview({ review, symbol, tokenLocalIcon, tokenImageUrl })}
    error={error}
    confirming={confirming}
    onConfirm={onConfirm}
    onClose={onClose}
  />
);
