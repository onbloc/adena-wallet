import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { formatCoins } from '@common/ai/transaction-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { AiTransactionFeeState, useAiTransactionFee } from '@hooks/ai/use-ai-transaction-fee';
import { useCurrentAccount } from '@hooks/use-current-account';
import { isLedgerAccount } from 'adena-module';
import React, { ReactElement } from 'react';

import { AiButton, AiButtonRow } from './ai-button';
import { AiIcon } from './ai-icons';
import { AiFactRow, AiFacts, AiNote, AiReviewProps, AiWarning } from './ai-proposal-card';

const ugnot = (amount: number): string => formatCoins(`${amount}${GNOT_TOKEN.denom}`);

/** The last step before a proposal is signed, inside its card. */
export const AiTransactionReview = ({ request, ...review }: AiReviewProps & { request: TransactionRequest }): ReactElement => {
  const { currentAccount } = useCurrentAccount();
  return (
    <AiReviewPanel
      {...review}
      {...useAiTransactionFee(request)}
      usesDevice={currentAccount !== null && isLedgerAccount(currentAccount)}
    />
  );
};

export const AiReviewPanel = ({
  sending, onApprove, onCancel, fee, loading, storageDeposit, storageRefund, error, usesDevice,
}: AiReviewProps & AiTransactionFeeState & { usesDevice: boolean }): ReactElement => (
  <>
    <AiFacts aria-label='Fees'>
      <AiFactRow name='Network fee' value={fee ? ugnot(fee.gasFee) : loading ? 'Calculating...' : '-'} />
      {storageDeposit > 0 && <AiFactRow name='Storage deposit' value={ugnot(storageDeposit)} />}
      {storageRefund > 0 && <AiFactRow name='Storage deposit refund' value={ugnot(storageRefund)} />}
    </AiFacts>
    {error && !sending && (
      <AiWarning role='alert'>
        <AiIcon name='warning' />
        {error}
      </AiWarning>
    )}
    {sending && usesDevice && (
      <AiNote role='status'>
        Connect your Ledger, open its Gno or Cosmos app and confirm there. If it still shows an earlier request,
        reject that one first.
      </AiNote>
    )}
    <AiButtonRow>
      <AiButton $primary $fill disabled={sending || !fee} onClick={(): void => fee ? onApprove(fee) : undefined}>
        {sending ? usesDevice ? 'Confirm on your Ledger' : 'Signing...' : 'Approve'}
      </AiButton>
      <AiButton onClick={onCancel}>Cancel</AiButton>
    </AiButtonRow>
  </>
);
