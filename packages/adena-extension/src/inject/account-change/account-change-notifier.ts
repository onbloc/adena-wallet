import { MemoryProvider } from '@common/provider/memory/memory-provider';
import { getDappVisibleAddress } from '@common/utils/account-address';
import { getSiteName } from '@common/utils/client-utils';
import { EventMessage, EventMessageData } from '@inject/message/event-message';
import { InjectCore } from '@inject/message/methods/core';

const STORAGE_KEY = 'ADENA_DATA';

export type AccountChangeDeps = {
  /**
   * dApp-visible address of each given account found in the serialized wallet
   * written with the switch; null while the wallet is locked.
   */
  resolveAddresses: (
    accountIds: string[],
    serializedWallet: string,
  ) => Promise<Map<string, string> | null>;
  /** Site names (`protocol//hostname`) the account is connected to. */
  getEstablishedSites: (accountId: string) => Promise<string[]>;
  queryTabs: () => Promise<chrome.tabs.Tab[]>;
  getFocusedWindowId: () => Promise<number | undefined>;
  sendToTab: (tabId: number, message: EventMessageData) => Promise<unknown>;
};

type StoredWallet = { accountId: string; serializedWallet: string };

export const readStoredWallet = (blob: unknown): StoredWallet => {
  const empty = { accountId: '', serializedWallet: '' };
  if (typeof blob !== 'string') {
    return empty;
  }
  try {
    const data = JSON.parse(blob)?.data;
    const accountId = data?.CURRENT_ACCOUNT_ID;
    const serializedWallet = data?.SERIALIZED;
    return {
      accountId: typeof accountId === 'string' ? accountId : '',
      serializedWallet: typeof serializedWallet === 'string' ? serializedWallet : '',
    };
  }
  catch {
    return empty;
  }
};

const getTabSiteName = (url: string | undefined): string | null => {
  if (!url) {
    return null;
  }
  try {
    const { protocol, hostname } = new URL(url);
    return getSiteName(protocol, hostname);
  }
  catch {
    return null;
  }
};

const isWebPage = (url: string | undefined): boolean => /^https?:\/\//.test(url ?? '');

/**
 * Sends `changedAccount` to every tab whose site is connected to the previous
 * or the new account, and to the active tab of the focused window (a site
 * disconnected in the wallet does not know it), whichever surface made the change.
 * Only sites connected to the new account receive its address; others get ''.
 * Resolves false when the new account is not in the given wallet yet.
 */
export const notifyAccountChange = async (
  prevAccountId: string,
  nextAccountId: string,
  serializedWallet: string,
  deps: AccountChangeDeps,
): Promise<boolean> => {
  const accountIds = prevAccountId ? [prevAccountId, nextAccountId] : [nextAccountId];
  const addresses = await deps.resolveAddresses(accountIds, serializedWallet);
  if (!addresses) {
    return true;
  }
  const nextAddress = addresses.get(nextAccountId);
  if (!nextAddress) {
    return false;
  }
  // Switching between a master account and its own session account keeps the dApp-visible address.
  if (prevAccountId && addresses.get(prevAccountId) === nextAddress) {
    return true;
  }

  const [prevSites, nextSites, tabs, focusedWindowId] = await Promise.all([
    prevAccountId ? deps.getEstablishedSites(prevAccountId) : [],
    deps.getEstablishedSites(nextAccountId),
    deps.queryTabs(),
    deps.getFocusedWindowId(),
  ]);
  const connectedToNext = new Set(nextSites);
  const connectedToPrev = new Set(prevSites);

  await Promise.all(
    tabs.map((tab) => {
      const siteName = getTabSiteName(tab.url);
      if (tab.id === undefined || !siteName) {
        return undefined;
      }
      const isFocusedTab = tab.active && tab.windowId === focusedWindowId && isWebPage(tab.url);
      if (!connectedToNext.has(siteName) && !connectedToPrev.has(siteName) && !isFocusedTab) {
        return undefined;
      }
      const address = connectedToNext.has(siteName) ? nextAddress : '';
      return deps.sendToTab(tab.id, EventMessage.event('changedAccount', address)).catch(() => undefined);
    }),
  );
  return true;
};

type AccountSwitch = { prevAccountId: string; nextAccountId: string; attempts: number };

// Storage writes to wait through for the new account before giving up on a switch.
export const MAX_UNRESOLVED_ATTEMPTS = 5;

export type StorageChangeListener = (
  changes: Record<string, chrome.storage.StorageChange>,
  areaName: string,
) => void;

export const createAccountChangeListener = (deps: AccountChangeDeps): StorageChangeListener => {
  // Keeps rapid switches in order, so a dApp ends on the last selected account.
  let queue: Promise<void> = Promise.resolve();
  // Add-account flows select the new account before storing the wallet that holds it.
  let unresolved: AccountSwitch | null = null;

  const handle = async (
    prevAccountId: string,
    nextAccountId: string,
    serializedWallet: string,
  ): Promise<void> => {
    let target: AccountSwitch;
    if (!nextAccountId) {
      unresolved = null;
      return;
    }
    if (prevAccountId !== nextAccountId) {
      const prev = unresolved?.prevAccountId ?? prevAccountId;
      target = { prevAccountId: prev, nextAccountId, attempts: 0 };
    }
    else if (unresolved?.nextAccountId === nextAccountId) {
      target = unresolved;
    }
    else {
      return;
    }
    unresolved = null;
    const delivered = await notifyAccountChange(
      target.prevAccountId,
      target.nextAccountId,
      serializedWallet,
      deps,
    );
    if (!delivered && target.attempts + 1 < MAX_UNRESOLVED_ATTEMPTS) {
      unresolved = { ...target, attempts: target.attempts + 1 };
    }
  };

  return (changes, areaName) => {
    const change = changes[STORAGE_KEY];
    if (areaName !== 'local' || !change) {
      return;
    }
    const prevAccountId = readStoredWallet(change.oldValue).accountId;
    const next = readStoredWallet(change.newValue);
    queue = queue
      .then(() => handle(prevAccountId, next.accountId, next.serializedWallet))
      .catch(() => undefined);
  };
};

export const initAccountChangeNotifier = (inMemoryProvider: MemoryProvider): void => {
  const deps: AccountChangeDeps = {
    resolveAddresses: async (accountIds, serializedWallet) => {
      const core = new InjectCore(inMemoryProvider);
      if (!serializedWallet) {
        return new Map();
      }
      const inMemoryKey = await core.getInMemoryKey();
      const accounts = await core.getAccountsFromSnapshot(inMemoryKey, serializedWallet);
      const network = await core.getCurrentNetwork();
      if (!accounts || !network) {
        return null;
      }
      const entries = await Promise.all(
        accounts
          .filter(account => accountIds.includes(account.id))
          .map(async account =>
            [account.id, await getDappVisibleAddress(account, network.addressPrefix)] as const,
          ),
      );
      return new Map(entries);
    },
    getEstablishedSites: async (accountId) => {
      const core = new InjectCore(inMemoryProvider);
      const sites = await core.establishService.getEstablishedSitesBy(accountId);
      return sites.map(site => site.hostname);
    },
    queryTabs: () => chrome.tabs.query({}),
    getFocusedWindowId: () =>
      chrome.windows.getLastFocused().then(window => window.id, () => undefined),
    sendToTab: (tabId, message) => chrome.tabs.sendMessage(tabId, message),
  };

  chrome.storage.onChanged.addListener(createAccountChangeListener(deps));
};
