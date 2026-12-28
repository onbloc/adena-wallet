import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import type { AiActivity } from '@common/ai/ai-activity';
import { formatCoins, shortenAddress, singleSend } from '@common/ai/transaction-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { useTransactionResult } from '@hooks/ai/use-transaction-result';
import { useWalletContext } from '@hooks/use-context';
import { useNetwork } from '@hooks/use-network';
import { useQuery } from '@tanstack/react-query';
import React, { ReactElement, ReactNode } from 'react';
import styled from 'styled-components';

import { AiButton } from './ai-button';
import { AiBadge, AiMessages, AiResult, AiSection } from './ai-proposal-card';
import { AiNameOfAddress } from './ai-saved-address';
import { AiTransactionResult } from './ai-transaction-result';

export interface AiDonePanelProps {
  request: Pick<TransactionRequest, 'messages'>;
  blockHeight: number | null;
  /** What unfolds under the badge. */
  details: ReactNode;
  /** The own GNOT balance in ugnot, read after the confirmation. */
  balance: number | null;
  onOpenScanner?: () => void;
  onAskAgain: () => void;
}

export const AiDonePanel = (
  { request, blockHeight, details, balance, onOpenScanner, onAskAgain }: AiDonePanelProps,
): ReactElement => {
  const send = singleSend(request);
  const text = [
    send && `to ${shortenAddress(send.to)}`,
    balance !== null && `balance now ${formatCoins(`${balance}${GNOT_TOKEN.denom}`)}`,
  ].filter(Boolean).join(' · ');
  return (
    <AiSection>
      <AiBadge icon='shield' tone='good' details={details}>
        {blockHeight === null ? 'Confirmed on-chain' : `Confirmed on-chain · block ${blockHeight.toLocaleString('en-US')}`}
      </AiBadge>
      <AiResult title={send ? `${send.amount} sent` : 'Transaction confirmed'} text={text || undefined} />
      {send && <AiNameOfAddress address={send.to} />}
      {(onOpenScanner || send) && (
        <Buttons>
          {onOpenScanner && <AiButton $height={38} onClick={onOpenScanner}>View on GnoScan ↗</AiButton>}
          {send && <AiButton $height={38} onClick={onAskAgain}>Send again</AiButton>}
        </Buttons>
      )}
    </AiSection>
  );
};

/** A finished transaction. */
export const AiTransactionDone = ({
  activity, request, latest, onOpenScanner, onAskAgain,
}: {
  activity: AiActivity;
  request: TransactionRequest;
  /** Only the latest turn shows the balance after it. */
  latest: boolean;
  onOpenScanner: (hash: string) => void;
  onAskAgain: () => void;
}): ReactElement => {
  const { gnoProvider } = useWalletContext();
  const { currentNetwork } = useNetwork();
  const { result } = useTransactionResult(activity);
  const { hash } = activity;

  const balance = useQuery({
    queryKey: ['ai', 'balance-now', currentNetwork.rpcUrl, request.owner, hash],
    queryFn: () => {
      if (!gnoProvider) throw new Error('No provider');
      return gnoProvider.getBalance(request.owner, GNOT_TOKEN.denom);
    },
    enabled: latest && !!gnoProvider && currentNetwork.chainId === request.chainId,
    retry: false,
  });

  return (
    <AiDonePanel
      request={request}
      blockHeight={result?.height ?? null}
      details={(
        <>
          {hash && <AiTransactionResult activity={activity} />}
          <AiMessages request={request} />
        </>
      )}
      balance={latest ? balance.data ?? null : null}
      onOpenScanner={hash ? (): void => onOpenScanner(hash) : undefined}
      onAskAgain={onAskAgain}
    />
  );
};

const Buttons = styled.div`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
`;
