import { makeWalletLockedQueryKey } from '@common/constants/query-key.constant';
import { isOwnLocalStorageWrite } from '@common/storage/chrome-local-storage';
import { useQueryClient } from '@tanstack/react-query';
import { RoutePath } from '@types';
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

import { useAccountName } from './use-account-name';
import useAppNavigate from './use-app-navigate';
import { useAdenaContext, useWalletContext } from './use-context';

const LOCAL_STORAGE_KEY = 'ADENA_DATA';
const WALLET_FIELDS = ['SERIALIZED', 'CURRENT_ACCOUNT_ID'];
const NETWORK_FIELDS = [
  'NETWORKS',
  'ATOMONE_NETWORKS',
  'NETWORK_MODE',
  'CURRENT_CHAIN_ID',
  'CURRENT_NETWORK_ID',
  'CURRENT_ATOMONE_NETWORK_ID',
];
const ACCOUNT_NAME_FIELDS = ['ACCOUNT_NAMES'];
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
  const { wallet, initWallet, initNetworkMetainfos } = useWalletContext();
  const { initAccountNames } = useAccountName();
  const { navigate } = useAppNavigate();
  const { pathname } = useLocation();
  const queryClient = useQueryClient();

  const latest = { walletService, wallet, initWallet, initNetworkMetainfos, initAccountNames, navigate, pathname, queryClient };
  const latestRef = useRef(latest);
  useEffect(() => {
    latestRef.current = latest;
  });

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    let syncWallet = false;
    let syncNetwork = false;
    let syncAccountNames = false;
    let syncLock = false;

    const sync = async (): Promise<void> => {
      const { walletService, queryClient } = latestRef.current;

      // The panel's own unlock or lock also touches the session keys; only
      // reload when the lock state differs from what the panel shows.
      if (syncLock) {
        syncLock = false;
        const locked = await walletService.isLocked();
        if (queryClient.getQueryData(makeWalletLockedQueryKey(walletService.id)) !== locked) {
          syncWallet = true;
        }
      }

      const { initWallet, initNetworkMetainfos, initAccountNames, wallet } = latestRef.current;
      const tasks: Promise<unknown>[] = [];
      if (syncWallet) tasks.push(initWallet());
      if (syncNetwork) tasks.push(initNetworkMetainfos());
      if (syncAccountNames && !syncWallet && wallet) tasks.push(initAccountNames(wallet.accounts));
      syncWallet = false;
      syncNetwork = false;
      syncAccountNames = false;
      await Promise.all(tasks);

      // Unlocked elsewhere while this panel sat on the lock screen.
      const { navigate, pathname } = latestRef.current;
      if (pathname === RoutePath.Login && !(await walletService.isLocked())) {
        navigate(RoutePath.Wallet);
      }
    };

    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ): void => {
      const change = changes[LOCAL_STORAGE_KEY];
      // The panel's own writes are already reflected in its state.
      if (areaName === 'local' && change && !isOwnLocalStorageWrite(change.newValue)) {
        syncWallet ||= diffFields(change.oldValue, change.newValue, WALLET_FIELDS);
        syncNetwork ||= diffFields(change.oldValue, change.newValue, NETWORK_FIELDS);
        syncAccountNames ||= diffFields(change.oldValue, change.newValue, ACCOUNT_NAME_FIELDS);
      }
      if (areaName === 'session' && SESSION_PASSWORD_KEYS.some(key => key in changes)) {
        syncLock = true;
      }
      if (!syncWallet && !syncNetwork && !syncAccountNames && !syncLock) {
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
