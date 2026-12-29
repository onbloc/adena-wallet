import { deviceActivitySource } from '@common/ai/ai-activity';
import { syncThreadResults } from '@common/ai/thread-results';
import { threadSyncStore } from '@common/ai/thread-sync-store';
import type { AiAccount } from '@common/provider/ai/ai-context';
import { isApprovalPathname } from '@common/utils/side-panel';
import { useEffect } from 'react';
import { useLocation } from 'react-router';

// After a failed write, before it waits for the next change or reconnect.
const RETRY_DELAYS_MS = [5_000, 30_000, 120_000];

/**
 * Writes what came of a chat on its thread and unlinks the records of chats that are gone,
 * also of a deletion whose answer never came, when AI mode opens, when a record, an
 * approval or a chat changes and shortly after a deletion is asked.
 * Beside signing and sending, never in their way. Never on an approval screen.
 */
export const useAiThreadResults = (account: AiAccount | null, signedIn: boolean): void => {
  const enabled = !isApprovalPathname(useLocation().pathname) && signedIn;

  useEffect(() => {
    if (!account || !enabled) return;
    const controller = new AbortController();
    let running = false;
    let again = false;
    let retries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (delay: number): void => {
      clearTimeout(timer);
      timer = setTimeout(() => void run(), delay);
    };
    // One at a time, so an earlier state is never written over a later one.
    const run = async (): Promise<void> => {
      again = true;
      if (running) return;
      running = true;
      clearTimeout(timer);
      let complete = false;
      try {
        while (again && !controller.signal.aborted) {
          again = false;
          complete = await syncThreadResults(account, controller.signal);
        }
      }
      catch (error) {
        if (!controller.signal.aborted) console.warn(error);
      }
      finally {
        running = false;
      }
      if (complete || controller.signal.aborted || retries >= RETRY_DELAYS_MS.length) return;
      schedule(RETRY_DELAYS_MS[retries++]);
    };
    // Something new to write, or the network is back: the retries start over.
    const start = (): void => {
      retries = 0;
      void run();
    };
    const unwatch = deviceActivitySource.watch(start);
    const unwatchMarked = threadSyncStore.watchMarked(start);
    // Not at once: the request is likely on its way, and a refusal of it drops its note.
    const unwatchDeleting = threadSyncStore.watchDeleting(() => {
      retries = 0;
      schedule(RETRY_DELAYS_MS[0]);
    });
    window.addEventListener('online', start);
    start();
    return (): void => {
      unwatch();
      unwatchMarked();
      unwatchDeleting();
      window.removeEventListener('online', start);
      clearTimeout(timer);
      controller.abort();
    };
  }, [account, enabled]);
};
