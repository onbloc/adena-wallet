import { useCallback, useEffect, useRef } from 'react';

import { AppError, AppErrorCode } from '../core/errors';
import { useContainer } from '../di/container-provider';
import { Account } from '../domain/account';
import { Network } from '../domain/network';

interface Selection {
  account: Account;
  network: Network;
}

// Thrown before signing a review whose network or account is no longer the wallet's selection.
export class SelectionChangedError extends AppError {
  constructor() {
    super(AppErrorCode.NETWORK_MISMATCH, 'Transaction network does not match');
  }
}

export interface UseSelectionGuardReturn {
  // Reads the live selection, so it also holds after an await (e.g. a biometric prompt).
  isCurrent: (selection: Selection) => boolean;
  // Throws SelectionChangedError unless `selection` is still current.
  assertCurrent: (selection: Selection) => void;
}

// A dApp request can switch the wallet's network (or another screen its account) under an open review;
// `onChange` runs after the rendered selection changes.
export const useSelectionGuard = (network: Network, account: Account | null, onChange: () => void): UseSelectionGuardReturn => {
  const { accountService, networkService } = useContainer();
  const scope = `${network.id}|${account?.id ?? ''}`;
  const scopeRef = useRef(scope);
  const onChangeRef = useRef(onChange);

  onChangeRef.current = onChange;

  useEffect(() => {
    if (scopeRef.current !== scope) {
      scopeRef.current = scope;
      onChangeRef.current();
    }
  }, [scope]);

  const isCurrent = useCallback((selection: Selection): boolean =>
    networkService.getCurrentNetwork().id === selection.network.id && accountService.getCurrentAccount()?.id === selection.account.id, [accountService, networkService]);

  const assertCurrent = useCallback((selection: Selection): void => {
    if (!isCurrent(selection)) {
      throw new SelectionChangedError();
    }
  }, [isCurrent]);

  return { isCurrent, assertCurrent };
};
