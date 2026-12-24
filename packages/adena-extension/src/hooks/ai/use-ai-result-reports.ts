import { deviceActivitySource } from '@common/ai/ai-activity';
import { reportAiResults } from '@common/ai/report-results';
import type { AiAccount } from '@common/provider/ai/ai-context';
import { isApprovalPathname } from '@common/utils/side-panel';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useLocation } from 'react-router';

import { SUGGESTIONS_STALE_MS } from './use-ai-suggestions';

// The service reads balances from an indexer, which can be behind the block, and keeps them 10 s.
export const INDEXER_DELAY_MS = 12_000;

/**
 * Reports how proposals ended and reads the suggestions again after a transaction,
 * when AI mode opens and when a record changes. Never on an approval screen.
 */
export const useAiResultReports = (account: AiAccount | null, signedIn: boolean): void => {
  const queryClient = useQueryClient();
  const enabled = !isApprovalPathname(useLocation().pathname) && signedIn;

  useEffect(() => {
    if (!account || !enabled) return;
    const controller = new AbortController();
    let running = false;
    let again = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const refresh = (): void => {
      queryClient.invalidateQueries({ queryKey: ['ai', account.key, 'suggestions'] });
    };
    // Not tied to the report, which can fail, wait or be sent by another window.
    const settled = new Set<string>();
    let opening = true;
    const refreshAfterTransaction = async (): Promise<void> => {
      const activities = await deviceActivitySource.list(account.identity);
      if (controller.signal.aborted) return;
      const found = activities.filter(({ id, state }) =>
        (state === 'confirmed' || state === 'failed') && !settled.has(`${id}|${state}`));
      found.forEach(({ id, state }) => settled.add(`${id}|${state}`));
      // Suggestions read before an older transaction are stale by themselves.
      const isNew = found.some(({ updatedAt }) =>
        !opening || Date.now() - updatedAt < SUGGESTIONS_STALE_MS + INDEXER_DELAY_MS);
      opening = false;
      if (!isNew) return;
      refresh();
      timers.add(setTimeout(refresh, INDEXER_DELAY_MS));
    };
    const run = async (): Promise<void> => {
      again = true;
      if (running) return;
      running = true;
      try {
        while (again && !controller.signal.aborted) {
          again = false;
          await reportAiResults(account, controller.signal);
        }
      }
      catch (error) {
        // The next change or the next opening tries again.
        if (!controller.signal.aborted) console.warn(error);
      }
      finally {
        running = false;
      }
    };
    const start = (): void => {
      refreshAfterTransaction().catch(console.warn);
      void run();
    };
    const unwatch = deviceActivitySource.watch(start);
    start();
    return (): void => {
      unwatch();
      timers.forEach(clearTimeout);
      controller.abort();
    };
  }, [account, enabled, queryClient]);
};
