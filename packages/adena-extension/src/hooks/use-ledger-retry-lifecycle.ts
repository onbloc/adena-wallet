import { useCallback, useEffect, useRef } from 'react';

export const LEDGER_RETRY_DELAY_MS = 1_000;

export interface LedgerRetryLifecycle {
  /** False once the screen has been left or replaced by another approval. */
  isActive: () => boolean;
  /** Runs `retry` after a delay, unless the screen goes away first. */
  scheduleRetry: (retry: () => void, delayMs?: number) => void;
}

/**
 * Ties a Ledger loading screen's retry loop to the screen's lifetime.
 *
 * In a popup window the loop ends when the window closes. In the side panel a
 * newer request replaces the screen while the panel stays open, so the loop
 * must stop on its own. Otherwise it would prompt the device for a request the
 * panel no longer shows.
 */
export const useLedgerRetryLifecycle = (): LedgerRetryLifecycle => {
  const activeRef = useRef(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    activeRef.current = true;
    return (): void => {
      activeRef.current = false;
      clearTimeout(timerRef.current);
      timerRef.current = undefined;
    };
  }, []);

  const isActive = useCallback((): boolean => activeRef.current, []);

  const scheduleRetry = useCallback((retry: () => void, delayMs = LEDGER_RETRY_DELAY_MS): void => {
    if (!activeRef.current) {
      return;
    }
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined;
      if (activeRef.current) {
        retry();
      }
    }, delayMs);
  }, []);

  return { isActive, scheduleRetry };
};
