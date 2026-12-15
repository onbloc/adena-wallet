import { InfiniteData, QueryKey, skipToken, useInfiniteQuery, UseInfiniteQueryResult, useQuery, UseQueryResult } from '@tanstack/react-query';

import { useContainer } from '../di/container-provider';
import { isKeyAccount, KeyAccount } from '../domain/account';
import { AiHistoryPage, AiHistoryTurn } from '../domain/ai-history';
import { Network } from '../domain/network';
import { WalletSnapshot } from '../hooks/use-wallet-snapshot';
import { AiAssistantService } from '../services/ai-assistant.service';
import { approveAiSignIn } from '../utils/ai-sign-in';
import { NO_ID_KEY, queryKeys } from './query-keys';

const HISTORY_OPTIONS = { gcTime: 0, staleTime: 'static', retry: false } as const;

interface HistoryScope {
  account: KeyAccount;
  network: Network;
  approve: (signal: AbortSignal) => Promise<boolean>;
}

const useHistoryScope = ({ account, network, address }: WalletSnapshot): {
  assistant: AiAssistantService;
  scope: HistoryScope | undefined;
  key: QueryKey;
} => {
  const { aiAssistantService: assistant, accountService, networkService } = useContainer();
  const scope: HistoryScope | undefined = account && isKeyAccount(account) && assistant.isSupported(network)
    ? {
        account,
        network,
        approve: (signal: AbortSignal): Promise<boolean> => approveAiSignIn(signal, () => {
          const current = accountService.getCurrentAccount();
          const selected = networkService.getCurrentNetwork();

          return current?.id === account.id && selected.chainId === network.chainId && assistant.isSupported(selected)
            && accountService.getAddress(current, selected) === address;
        }),
      }
    : undefined;

  return { assistant, scope, key: queryKeys.aiHistory(network.chainId, address, account?.id ?? NO_ID_KEY, scope !== undefined) };
};

export const useAiHistoryList = (wallet: WalletSnapshot): UseInfiniteQueryResult<InfiniteData<AiHistoryPage>, Error> => {
  const { assistant, scope, key } = useHistoryScope(wallet);

  return useInfiniteQuery({
    ...HISTORY_OPTIONS,
    queryKey: key,
    queryFn: scope ? ({ signal, pageParam }): Promise<AiHistoryPage> => assistant.listHistory({ ...scope, approveSignIn: () => scope.approve(signal) }, signal, pageParam) : skipToken,
    initialPageParam: 0,
    getNextPageParam: page => page.nextOffset,
  });
};

export const useAiHistoryDetail = (wallet: WalletSnapshot, conversationId: string): UseQueryResult<AiHistoryTurn[], Error> => {
  const { aiSwapService } = useContainer();
  const { assistant, scope, key } = useHistoryScope(wallet);

  return useQuery({
    ...HISTORY_OPTIONS,
    queryKey: [...key, conversationId],
    queryFn: scope
      ? ({ signal }): Promise<AiHistoryTurn[]> => assistant.readHistory(
          { ...scope, approveSignIn: () => scope.approve(signal) },
          signal,
          conversationId,
          id => aiSwapService.getProgress(id, scope.account.id, scope.network)?.proposal,
        )
      : skipToken,
  });
};
