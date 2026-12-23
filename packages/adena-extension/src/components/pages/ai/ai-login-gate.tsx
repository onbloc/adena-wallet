import { useAi } from '@hooks/ai/use-ai';
import useAppNavigate from '@hooks/use-app-navigate';
import { RoutePath } from '@types';
import React, { ReactElement, ReactNode } from 'react';

import { AiNotice } from './ai-notice';

/** Shows what keeps the account from chatting instead of `children`. */
export const AiLoginGate = ({ children }: { children: ReactNode }): ReactElement => {
  const { isSupportedNetwork, account, login, loginError, connectDevice } = useAi();
  const { navigate } = useAppNavigate();

  if (!isSupportedNetwork) {
    return (
      <AiNotice
        text='AI mode doesn’t support this network yet.'
        action={{ text: 'Change network', onClick: (): void => navigate(RoutePath.ChangeNetwork) }}
      />
    );
  }
  if (login === 'device_required' || login === 'device_waiting') {
    const waiting = login === 'device_waiting';
    return (
      <AiNotice
        tone={loginError ? 'error' : 'info'}
        text={
          waiting
            ? 'Confirm the sign-in on your Ledger.'
            : loginError ?? 'Sign in with your Ledger to use AI mode. No transaction is sent.'
        }
        action={{
          text: waiting ? 'Waiting...' : 'Sign in with Ledger',
          disabled: waiting || !account,
          onClick: (): void => {
            connectDevice().catch(console.warn);
          },
        }}
      />
    );
  }
  return <>{children}</>;
};
