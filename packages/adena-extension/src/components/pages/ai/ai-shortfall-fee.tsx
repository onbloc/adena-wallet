import type { BalanceShortfallCard } from '@adena-wallet/ai-sdk';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { smallestSend, useAiTransactionFee } from '@hooks/ai/use-ai-transaction-fee';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useIsInitializedAccount } from '@hooks/wallet/use-get-account-info';
import React, { ReactElement, useState } from 'react';

import { AiShortfallCard } from './cards/ai-balance-card';
import type { AiCardProps } from './cards/card-context';

/** A shortfall with the network fee in it, once the wallet has estimated one for this send. */
export const AiShortfallWithFee = ({ owner, ...props }: AiCardProps<BalanceShortfallCard> & {
  owner: string;
}): ReactElement => {
  const { card, chainId, latest } = props;
  const { currentAddress } = useCurrentAccount();
  // Any other account is simulated with its real signature, and nothing is signed here.
  const initialized = useIsInitializedAccount(currentAddress) === true;
  // One estimate is enough, and it stays when the chat goes on.
  const [gasFee, setGasFee] = useState<number | null>(null);
  const wanted = latest && initialized && gasFee === null
    && card.recipient !== null && card.asset.path === GNOT_TOKEN.denom;
  const { estimatedGasFee } = useAiTransactionFee(smallestSend(chainId, owner, card.recipient ?? owner), wanted);
  if (wanted && estimatedGasFee !== null) setGasFee(estimatedGasFee);
  return <AiShortfallCard {...props} fee={gasFee === null ? null : String(gasFee)} />;
};
