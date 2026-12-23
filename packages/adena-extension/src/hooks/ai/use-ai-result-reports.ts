import { deviceActivitySource } from '@common/ai/ai-activity';
import { reportAiResults } from '@common/ai/report-results';
import type { AiAccount } from '@common/provider/ai/ai-context';
import { isApprovalPathname } from '@common/utils/side-panel';
import { useEffect } from 'react';
import { useLocation } from 'react-router';

/** Reports how proposals ended, when AI mode opens and when a record changes. Never on an approval screen. */
export const useAiResultReports = (account: AiAccount | null, signedIn: boolean): void => {
  const enabled = !isApprovalPathname(useLocation().pathname) && signedIn;

  useEffect(() => {
    if (!account || !enabled) return;
    const controller = new AbortController();
    let running = false;
    let again = false;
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
    const start = (): void => void run();
    const unwatch = deviceActivitySource.watch(start);
    start();
    return (): void => {
      unwatch();
      controller.abort();
    };
  }, [account, enabled]);
};
