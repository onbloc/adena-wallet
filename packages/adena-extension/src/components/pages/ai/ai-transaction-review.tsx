import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { formatCoins } from '@common/ai/transaction-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { AiTransactionFeeState, useAiTransactionFee } from '@hooks/ai/use-ai-transaction-fee';
import { useGnotQuote } from '@hooks/ai/use-gnot-quote';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useGetAccountInfo, useIsInitializedAccount } from '@hooks/wallet/use-get-account-info';
import { useMainPortfolio } from '@hooks/wallet/use-main-portfolio';
import { isLedgerAccount } from 'adena-module';
import React, { ReactElement, useState } from 'react';

import { AiButton, AiButtonRow } from './ai-button';
import { AiIcon } from './ai-icons';
import {
  AiEstimate,
  AiEstimateRun,
  AiFactRow,
  AiFacts,
  AiNote,
  AiReviewProps,
  AiWarning,
} from './ai-proposal-card';

const ugnot = (amount: number): string => formatCoins(`${amount}${GNOT_TOKEN.denom}`);

/** Simulates a proposal, for the rows of its card and its Approve button. */
export const AiTransactionEstimate = ({ request, run, children }: {
  request: TransactionRequest;
  run: AiEstimateRun;
  /** `refresh` is there before the estimate runs, so a review never starts from an old result. */
  children: (estimate: AiEstimate | null, refresh: () => void) => ReactElement;
}): ReactElement => {
  const { currentAccount, currentAddress } = useCurrentAccount();
  const { price } = useGnotQuote(useMainPortfolio());
  // An account that has sent nothing yet is simulated with its real signature, and a
  // signed transaction must not leave the wallet before the user asks to sign.
  const initialized = useIsInitializedAccount(currentAddress);
  const { isLoading } = useGetAccountInfo(currentAddress);
  const enabled = run === 'review' || (run === 'auto' && initialized === true);
  const { refresh, ...state } = useAiTransactionFee(request, enabled);
  return children(run !== null
    ? {
        ...state,
        // Without a simulation the rows are there too, so the card keeps its size.
        loading: enabled ? state.loading : isLoading,
        usesDevice: currentAccount !== null && isLedgerAccount(currentAccount),
        gnotPrice: price?.usd ?? null,
      }
    : null, refresh);
};

/** Approve and Cancel, under fees that are already on screen. */
export const AiApproveButtons = ({ sending, sent, onApprove, onCancel, fee, usesDevice }: AiReviewProps & {
  fee: AiEstimate['fee'];
  usesDevice: boolean;
  /** It can no longer be cancelled. */
  sent?: boolean;
}): ReactElement => (
  <>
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
      <AiButton disabled={sent} onClick={onCancel}>Cancel</AiButton>
    </AiButtonRow>
  </>
);

/** The fees with the buttons, for an approval whose card does not show them. */
export const AiReviewPanel = ({
  sending, sent, onApprove, onCancel, loading, error, usesDevice, ...current
}: AiReviewProps & Omit<AiTransactionFeeState, 'balance' | 'estimatedGasFee' | 'simulationPassed' | 'refresh'> & {
  usesDevice: boolean;
  sent?: boolean;
}): ReactElement => {
  // The estimate goes on while it signs; what is shown must stay what was approved.
  const [approved, setApproved] = useState(current);
  const { fee, storageDeposit, storageRefund } = sending ? approved : current;
  return (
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
      <AiApproveButtons
        sending={sending}
        sent={sent}
        usesDevice={usesDevice}
        fee={current.fee}
        onApprove={(approvedFee): void => {
          setApproved(current);
          onApprove(approvedFee);
        }}
        onCancel={onCancel}
      />
    </>
  );
};
