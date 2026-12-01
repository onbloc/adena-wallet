import { RoutePath } from '@types';
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

import useAppNavigate from './use-app-navigate';
import { useAdenaContext, useWalletContext } from './use-context';

const LOCAL_STORAGE_KEY = 'ADENA_DATA';
const WALLET_FIELDS = ['SERIALIZED', 'CURRENT_ACCOUNT_ID'];
const NETWORK_FIELDS = [
  'NETWORK_MODE',
  'CURRENT_CHAIN_ID',
  'CURRENT_NETWORK_ID',
  'CURRENT_ATOMONE_NETWORK_ID',
];
const SESSION_PASSWORD_KEYS = ['ENCRYPTED_PASSWORD', 'ENCRYPTED_KEY'];
const SYNC_DELAY_MS = 300;

const parseData = (value: unknown): Record<string, unknown> => {
  try {
    return typeof value === 'string' ? (JSON.parse(value)?.data ?? {}) : {};
  }
  catch {
    return {};
  }
};

export const diffFields = (oldValue: unknown, newValue: unknown, fields: string[]): boolean => {
  const before = parseData(oldValue);
  const after = parseData(newValue);
  return fields.some(field => JSON.stringify(before[field]) !== JSON.stringify(after[field]));
};

/**
 * The side panel stays open while the user unlocks, switches accounts or adds
 * them in popup windows and tabs. Re-read the wallet when another document
 * changes it, so the panel does not keep showing (or signing with) stale state.
 */
export const useSidePanelSync = (enabled: boolean): void => {
  const { walletService } = useAdenaContext();
  const { initWallet, initNetworkMetainfos } = useWalletContext();
  const { navigate } = useAppNavigate();
  const { pathname } = useLocation();

  const latestRef = useRef({ walletService, initWallet, initNetworkMetainfos, navigate, pathname });
  useEffect(() => {
    latestRef.current = { walletService, initWallet, initNetworkMetainfos, navigate, pathname };
  });

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    let syncWallet = false;
    let syncNetwork = false;

    const sync = async (): Promise<void> => {
      const { initWallet, initNetworkMetainfos } = latestRef.current;
      const tasks: Promise<unknown>[] = [];
      if (syncWallet) tasks.push(initWallet());
      if (syncNetwork) tasks.push(initNetworkMetainfos());
      syncWallet = false;
      syncNetwork = false;
      await Promise.all(tasks);

      // Unlocked elsewhere while this panel sat on the lock screen.
      const { navigate, pathname, walletService } = latestRef.current;
      if (pathname === RoutePath.Login && !(await walletService.isLocked())) {
        navigate(RoutePath.Wallet);
      }
    };

    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ): void => {
      // Changes made while the panel has focus come from the panel itself.
      if (document.hasFocus()) {
        return;
      }

      if (areaName === 'local' && changes[LOCAL_STORAGE_KEY]) {
        const { oldValue, newValue } = changes[LOCAL_STORAGE_KEY];
        syncWallet ||= diffFields(oldValue, newValue, WALLET_FIELDS);
        syncNetwork ||= diffFields(oldValue, newValue, NETWORK_FIELDS);
      }
      if (areaName === 'session' && SESSION_PASSWORD_KEYS.some(key => key in changes)) {
        syncWallet = true;
      }
      if (!syncWallet && !syncNetwork) {
        return;
      }

      clearTimeout(timer);
      timer = setTimeout(() => {
        sync().catch(console.warn);
      }, SYNC_DELAY_MS);
    };

    chrome.storage.onChanged.addListener(listener);
    return (): void => {
      clearTimeout(timer);
      chrome.storage.onChanged.removeListener(listener);
    };
  }, [enabled]);
};
