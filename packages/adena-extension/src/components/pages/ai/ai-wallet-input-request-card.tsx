import type { InputRequestCard } from '@adena-wallet/ai-sdk';
import { RecentRecipient, recentRecipients } from '@common/ai/recent-recipients';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import type { AiAccount } from '@common/provider/ai/ai-context';
import { useAiActivities } from '@hooks/ai/use-ai-activities';
import { useAiTransactionFee } from '@hooks/ai/use-ai-transaction-fee';
import { useOwnHistory } from '@hooks/ai/use-own-history';
import { useReadSavedAddresses } from '@hooks/ai/use-saved-addresses';
import { useAdenaContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useNetwork } from '@hooks/use-network';
import { useIsInitializedAccount } from '@hooks/wallet/use-get-account-info';
import { useQueries } from '@tanstack/react-query';
import BigNumber from 'bignumber.js';
import dayjs from 'dayjs';
import React, { ReactElement, useEffect, useState } from 'react';

import { AiInputRequestCard } from './cards/ai-input-request-card';
import { AiCardProps } from './cards/card-context';

const MAX_DATED = 10;

/** The recipients of this account's own sends, with the day of the latest one. */
const useRecentRecipients = (account: AiAccount): { recent: RecentRecipient[]; complete: boolean } => {
  const { transactionHistoryService } = useAdenaContext();
  const { currentNetwork } = useNetwork();
  const { transactions, complete } = useOwnHistory();
  const activities = useAiActivities(account.identity);
  const recent = recentRecipients(account.identity.owner, { transactions, complete }, activities ?? []);
  const heights = recent.slice(0, MAX_DATED)
    .flatMap(({ lastAt, height }) => (lastAt === null && height !== null ? [height] : []));
  const times = useQueries({
    queries: heights.map(height => ({
      queryKey: ['blockTime', currentNetwork.networkId, height],
      queryFn: () => transactionHistoryService.fetchBlockTime(height),
      staleTime: Infinity,
    })),
  });
  const dated = new Map(heights.map((height, index) => [height, times[index].data]));
  return {
    complete,
    recent: recent.map((entry) => {
      const time = entry.height === null ? null : dated.get(entry.height);
      return entry.lastAt === null && time ? { ...entry, lastAt: dayjs(time).valueOf() } : entry;
    }),
  };
};

/** The network fee of a GNOT send, in ugnot, or null when it cannot be estimated. */
const FeeEstimate = ({ chainId, owner, onResult }: {
  chainId: string;
  owner: string;
  onResult: (gasFee: number | null) => void;
}): null => {
  // No recipient is chosen yet. A send to the account itself costs about the same.
  const { fee, error } = useAiTransactionFee({
    chainId,
    owner,
    messages: [{
      type: '/bank.MsgSend',
      value: { from_address: owner, to_address: owner, amount: `1${GNOT_TOKEN.denom}` },
    }],
  });

  useEffect(() => {
    if (error) onResult(null);
    else if (fee) onResult(fee.gasFee);
  }, [error, fee]);

  return null;
};

/** A form that asks for an address, with what this device knows of recipients. */
export const AiWalletInputRequestCard = (
  { account, ...props }: AiCardProps<InputRequestCard> & { account: AiAccount },
): ReactElement => {
  const saved = useReadSavedAddresses(account);
  const { currentAddress } = useCurrentAccount();
  const initialized = useIsInitializedAccount(currentAddress);
  // Undefined until an estimate ended; it is made once.
  const [gasFee, setGasFee] = useState<number | null>();
  // An account that never sent is simulated with its real signature, and nothing is signed here.
  const estimates = props.latest && props.card.knownAmount?.unit === GNOT_TOKEN.symbol
    && initialized === true && gasFee === undefined;
  return (
    <>
      <AiInputRequestCard
        {...props}
        wallet={{ ...useRecentRecipients(account), savedRead: !!saved }}
        fee={gasFee ? BigNumber(gasFee).shiftedBy(-GNOT_TOKEN.decimals).toFixed() : undefined}
      />
      {estimates && <FeeEstimate chainId={account.identity.chainId} owner={account.identity.owner} onResult={setGasFee} />}
    </>
  );
};
