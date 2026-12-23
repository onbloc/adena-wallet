import type { RunLimits } from '@adena-wallet/ai-sdk';
import { AiAccount } from '@common/provider/ai/ai-context';
import { isOutOfRuns } from '@components/pages/ai/ai-run-limits';
import { useQuery } from '@tanstack/react-query';

import { useAi } from './use-ai';

const RECHECK_MS = 60_000;

/** The free requests left. Asks only once the account is signed in or can sign in by itself. */
export const useAiRunLimits = (account: AiAccount | null): RunLimits | undefined => {
  const { login } = useAi();
  const { data } = useQuery({
    queryKey: ['ai', account?.key, 'limits'],
    queryFn: ({ signal }) => {
      if (!account) throw new Error('No AI account');
      return account.ai.getRunLimits(account.identity, signal);
    },
    enabled: account !== null && login === 'ready',
    staleTime: 0,
    // A side panel can stay open past the reset.
    refetchInterval: query => (isOutOfRuns(query.state.data) ? RECHECK_MS : false),
    retry: false,
  });
  return data;
};
