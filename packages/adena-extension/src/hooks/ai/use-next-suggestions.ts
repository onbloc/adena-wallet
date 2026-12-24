import type { PromptSuggestion } from '@adena-wallet/ai-sdk';
import type { AiAccount } from '@common/provider/ai/ai-context';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { useAi } from './use-ai';
import { INDEXER_DELAY_MS } from './use-ai-result-reports';

/** Whether the service can know the balances after a transaction that settled at `settledAt`. */
const useIndexerCaughtUp = (settledAt: number): boolean => {
  const [waitedFor, setWaitedFor] = useState<number | null>(null);
  const caughtUp = waitedFor === settledAt || Date.now() - settledAt >= INDEXER_DELAY_MS;
  useEffect(() => {
    if (caughtUp) return;
    // A clock that was set back must not make it wait longer.
    const left = Math.min(settledAt + INDEXER_DELAY_MS - Date.now(), INDEXER_DELAY_MS);
    const timer = setTimeout(() => setWaitedFor(settledAt), left);
    return () => clearTimeout(timer);
  }, [settledAt, caughtUp]);
  return caughtUp;
};

/** The service's cards, only from a read that started once it can know the last transaction. */
export const useNextSuggestions = (
  account: AiAccount,
  /** When the account's last transaction ended, in milliseconds. */
  settledAt: number,
  enabled: boolean,
): PromptSuggestion[] => {
  const { login } = useAi();
  const caughtUp = useIndexerCaughtUp(settledAt);
  const { data, isError } = useQuery({
    // Not below `suggestions`, which is read again right after a transaction.
    queryKey: ['ai', account.key, 'next-suggestions', settledAt],
    queryFn: ({ signal }) => account.ai.getPromptSuggestions(account.identity, 'en', signal),
    enabled: enabled && caughtUp && login === 'ready',
    staleTime: Infinity,
    retry: false,
  });
  return isError ? [] : data ?? [];
};
