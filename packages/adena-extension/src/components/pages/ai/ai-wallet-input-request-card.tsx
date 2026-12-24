import type { InputRequestCard } from '@adena-wallet/ai-sdk';
import { RecentRecipient, recentRecipients } from '@common/ai/recent-recipients';
import type { AiAccount } from '@common/provider/ai/ai-context';
import { useAiActivities } from '@hooks/ai/use-ai-activities';
import { useOwnHistory } from '@hooks/ai/use-own-history';
import { useReadSavedAddresses } from '@hooks/ai/use-saved-addresses';
import { useAdenaContext } from '@hooks/use-context';
import { useNetwork } from '@hooks/use-network';
import { useQueries } from '@tanstack/react-query';
import dayjs from 'dayjs';
import React, { ReactElement } from 'react';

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

/** A form that asks for an address, with what this device knows of recipients. */
export const AiWalletInputRequestCard = (
  { account, ...props }: AiCardProps<InputRequestCard> & { account: AiAccount },
): ReactElement => {
  const saved = useReadSavedAddresses(account);
  return <AiInputRequestCard {...props} wallet={{ ...useRecentRecipients(account), savedRead: !!saved }} />;
};
