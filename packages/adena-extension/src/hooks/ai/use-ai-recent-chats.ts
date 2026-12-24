import type { ChatThread } from '@adena-wallet/ai-sdk';
import { AiAccount } from '@common/provider/ai/ai-context';
import { useQuery } from '@tanstack/react-query';

import { useAi } from './use-ai';

const MAX_CHATS = 3;

export interface AiRecentChats {
  chats: ChatThread[];
  /** The first read is still on its way. */
  loading: boolean;
}

/** The latest chats, without the one the home already offers to resume. */
export const useAiRecentChats = (account: AiAccount | null, resumed?: string): AiRecentChats => {
  const { login } = useAi();
  const { data = [], isLoading } = useQuery({
    queryKey: ['ai', account?.key, 'recent-chats'],
    queryFn: ({ signal }) => account ? account.ai.threads.list(account.identity, { limit: MAX_CHATS + 1 }, signal) : [],
    enabled: account !== null && login === 'ready',
    staleTime: 0,
    retry: false,
  });
  return { chats: data.filter(({ id }) => id !== resumed).slice(0, MAX_CHATS), loading: isLoading };
};
