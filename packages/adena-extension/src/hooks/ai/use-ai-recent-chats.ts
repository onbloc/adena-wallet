import type { ChatThread } from '@adena-wallet/ai-sdk';
import { AiAccount } from '@common/provider/ai/ai-context';
import { useQuery } from '@tanstack/react-query';

import { useAi } from './use-ai';

const MAX_CHATS = 3;

export interface AiRecentChats {
  chats: ChatThread[];
  /** A read is on its way, so rows can still appear. */
  loading: boolean;
}

/** The latest chats, without the one the home already offers to resume. */
export const useAiRecentChats = (account: AiAccount | null, resumed?: string): AiRecentChats => {
  const { login } = useAi();
  const { data = [], isError, isFetching } = useQuery({
    queryKey: ['ai', account?.key, 'recent-chats'],
    queryFn: ({ signal }) => account ? account.ai.threads.list(account.identity, { limit: MAX_CHATS + 1 }, signal) : [],
    enabled: account !== null && login === 'ready',
    staleTime: 0,
    retry: false,
  });
  // A failed read keeps the rows of the one before it.
  const chats = isError ? [] : data.filter(({ id }) => id !== resumed).slice(0, MAX_CHATS);
  return { chats, loading: isFetching };
};
