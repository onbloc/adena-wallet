import { deviceActivitySource } from '@common/ai/ai-activity';
import { syncThreadResults } from '@common/ai/thread-results';
import { threadSyncStore } from '@common/ai/thread-sync-store';
import type { AiAccount } from '@common/provider/ai/ai-context';
import { isApprovalPathname } from '@common/utils/side-panel';
import { useEffect } from 'react';
import { useLocation } from 'react-router';

/**
 * Writes what came of a chat on its thread, when AI mode opens and when a record or an
 * approval changes. Beside signing and sending, never in their way. Never on an approval screen.
 */
export const useAiThreadResults = (account: AiAccount | null, signedIn: boolean): void => {
  const enabled = !isApprovalPathname(useLocation().pathname) && signedIn;

  useEffect(() => {
    if (!account || !enabled) return;
    const controller = new AbortController();
    let running = false;
    let again = false;
    // One at a time, so an earlier state is never written over a later one.
    const run = async (): Promise<void> => {
      again = true;
      if (running) return;
      running = true;
      try {
        while (again && !controller.signal.aborted) {
          again = false;
          await syncThreadResults(account, controller.signal);
        }
      }
      catch (error) {
        if (!controller.signal.aborted) console.warn(error);
      }
      finally {
        running = false;
      }
    };
    const start = (): void => {
      void run();
    };
    const unwatch = deviceActivitySource.watch(start);
    const unwatchActed = threadSyncStore.watchActed(start);
    start();
    return (): void => {
      unwatch();
      unwatchActed();
      controller.abort();
    };
  }, [account, enabled]);
};
