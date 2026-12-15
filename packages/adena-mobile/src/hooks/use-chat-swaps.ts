import { useQuery } from '@tanstack/react-query';
import { useMemo, useSyncExternalStore } from 'react';

import { ChatMessageView } from '../components/view-models';
import { useContainer } from '../di/container-provider';
import { chatSwapView } from '../presenters/chat.presenter';
import { WalletSnapshot } from './use-wallet-snapshot';

const POLL_MS = 4000;

export const useChatSwaps = (messages: ChatMessageView[], wallet: WalletSnapshot, live: boolean): ChatMessageView[] => {
  const { aiSwapService } = useContainer();
  const { account, network } = wallet;

  useSyncExternalStore(aiSwapService.subscribe, aiSwapService.getRevision);
  const proposals = useMemo(() => messages.flatMap(message => message.swap?.flow ? [message.swap.flow.proposal] : []), [messages]);
  const progress = useQuery({
    queryKey: ['chat-swaps', account?.id, network.id, network.chainId, network.rpcUrl, proposals.map(proposal => proposal.id)],
    enabled: Boolean(account && proposals.length),
    queryFn: async () => {
      await Promise.allSettled(proposals.map(proposal => aiSwapService.refresh(proposal.id, account?.id ?? '', network)));

      return Date.now();
    },
    refetchInterval: () => proposals.some((proposal) => {
      const flow = aiSwapService.getProgress(proposal.id, account?.id ?? '', network);

      return flow?.swap?.status === 'pending' || flow?.withdrawal?.status === 'pending'
        || (flow?.unwrap === true && flow.swap?.status === 'committed' && !flow.received)
        || (live && !flow?.swap && Date.now() < proposal.expiresAt);
    })
      ? POLL_MS
      : false,
  });

  return proposals.length === 0
    ? messages
    : messages.map(message => message.swap?.flow
        ? { ...message, swap: chatSwapView(message.swap.flow.proposal, aiSwapService.getProgress(message.swap.flow.proposal.id, account?.id ?? '', network), live, progress.data) }
        : message);
};
