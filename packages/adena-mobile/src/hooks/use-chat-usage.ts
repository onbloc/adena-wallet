import { useCallback, useEffect, useRef, useState } from 'react';

import type { ChatUsageView } from '../components/pages/chat/chat-usage';
import { AppError, AppErrorCode } from '../core/errors';
import { useContainer } from '../di/container-provider';
import { isWatchAccount } from '../domain/account';
import { WalletSnapshot } from './use-wallet-snapshot';

interface UsageRequest {
  controller: AbortController;
  interactive: boolean;
}

interface ChatUsageState {
  usage?: ChatUsageView;
  signingIn: boolean;
  refresh: (interactive?: boolean) => Promise<void>;
}

export const useChatUsage = (wallet: WalletSnapshot, isCurrentScope: () => boolean, approve: (signal: AbortSignal) => Promise<boolean>): ChatUsageState => {
  const { aiAssistantService } = useContainer();
  const { account, network } = wallet;
  const supported = Boolean(account && !isWatchAccount(account));
  const [usage, setUsage] = useState<ChatUsageView>({ state: 'loading' });
  const [signingIn, setSigningIn] = useState(false);
  const requestRef = useRef<UsageRequest>(undefined);
  const cancel = useCallback((): void => {
    requestRef.current?.controller.abort();
    requestRef.current = undefined;
  }, []);

  useEffect(() => cancel, [cancel]);

  const refresh = useCallback(async (interactive = false): Promise<void> => {
    if (!account || !supported || !isCurrentScope() || requestRef.current?.interactive) {
      return;
    }

    cancel();
    const controller = new AbortController();
    const { signal } = controller;
    const request = { controller, interactive };

    requestRef.current = request;

    if (interactive) {
      setSigningIn(true);
      setUsage({ state: 'loading' });
    }

    try {
      const limits = await aiAssistantService.getRunLimits(account, network, signal, interactive ? (): Promise<boolean> => approve(signal) : undefined);

      if (!signal.aborted && isCurrentScope()) {
        setUsage(limits === undefined ? { state: 'signed-out' } : limits.unlimited ? { state: 'unlimited' } : { state: 'limited', ...limits });
      }
    }
    catch (error) {
      if (!signal.aborted && isCurrentScope()) {
        setUsage({ state: error instanceof AppError && error.code === AppErrorCode.USER_REJECTED ? 'signed-out' : 'unavailable' });
      }
    }
    finally {
      if (requestRef.current === request) {
        requestRef.current = undefined;

        if (interactive) {
          setSigningIn(false);
        }
      }
    }
  }, [account, aiAssistantService, approve, cancel, isCurrentScope, network, supported]);

  const resetAt = usage.state === 'limited' ? usage.resetsAt : undefined;

  useEffect(() => {
    if (resetAt === undefined) {
      return;
    }

    const remaining = resetAt - Date.now();

    if (remaining > 0 && remaining <= 2_147_483_647) {
      const timer = setTimeout(() => {
        void refresh();
      }, remaining);

      return (): void => clearTimeout(timer);
    }
  }, [refresh, resetAt]);

  return { usage: supported ? usage : undefined, signingIn, refresh };
};
