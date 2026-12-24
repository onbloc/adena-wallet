import { deviceActivitySource } from '@common/ai/ai-activity';
import { syncThreadResults } from '@common/ai/thread-results';
import type { AiAccount } from '@common/provider/ai/ai-context';
import { isApprovalPathname } from '@common/utils/side-panel';
import { useEffect } from 'react';
import { useLocation } from 'react-router';

/**
 * Writes what came of a chat on its thread, when AI mode opens and when a record
 * changes. Beside signing and sending, never in their way. Never on an approval screen.
 */
export const useAiThreadResults = (account: AiAccount | null, signedIn: boolean): void => {
  const enabled = !isApprovalPathname(useLocation().pathname) && signedIn;

  useEffect(() => {
    if (!account || !enabled) return;
    const controller = new AbortController();
    const written = new Map<string, string>();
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
          await syncThreadResults(account, written, controller.signal);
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
    start();
    return (): void => {
      unwatch();
      controller.abort();
    };
  }, [account, enabled]);
};
