import { EventKeyType } from '@common/constants/event-key.constant';
import { MemoryProvider } from '@common/provider/memory/memory-provider';
import { getDappVisibleAddress } from '@common/utils/account-address';
import { getSiteName } from '@common/utils/client-utils';
import { EventMessage, EventMessageData } from '@inject/message/event-message';
import { InjectCore } from '@inject/message/methods/core';

const STORAGE_KEY = 'ADENA_DATA';

export type WalletEventDeps = {
  /**
   * dApp-visible address of each given account found in the serialized wallet
   * written with the switch; null while the wallet is locked.
   */
  resolveAddresses: (
    accountIds: string[],
    serializedWallet: string,
  ) => Promise<Map<string, string> | null>;
  /** The `networkId` dApps see for a stored network id; null when it is unknown. */
  resolveNetworkId: (storedNetworkId: string) => Promise<string | null>;
  /** Site names (`protocol//hostname`) the account is connected to. */
  getEstablishedSites: (accountId: string) => Promise<string[]>;
  queryTabs: () => Promise<chrome.tabs.Tab[]>;
  getFocusedWindowId: () => Promise<number | undefined>;
  sendToTab: (tabId: number, message: EventMessageData) => Promise<unknown>;
};

type StoredWallet = {
  accountId: string;
  serializedWallet: string;
  networkId: string;
  /** dApp-facing `networkId` of each stored network, by stored id. */
  networkIds: Record<string, string>;
};

const readString = (value: unknown): string =>
  typeof value === 'string' && value !== 'undefined' && value !== 'null' ? value : '';

const readNetworkIds = (value: unknown): Record<string, string> => {
  let networks = value;
  if (typeof networks === 'string') {
    try {
      networks = JSON.parse(networks);
    }
    catch {
      return {};
    }
  }
  if (!Array.isArray(networks)) {
    return {};
  }
  return Object.fromEntries(
    networks
      .filter(network => typeof network?.id === 'string' && typeof network?.networkId === 'string')
      .map(network => [network.id, network.networkId]),
  );
};

export const readStoredWallet = (blob: unknown): StoredWallet => {
  const empty = { accountId: '', serializedWallet: '', networkId: '', networkIds: {} };
  if (typeof blob !== 'string') {
    return empty;
  }
  try {
    const data = JSON.parse(blob)?.data;
    return {
      accountId: readString(data?.CURRENT_ACCOUNT_ID),
      serializedWallet: readString(data?.SERIALIZED),
      networkId: readString(data?.CURRENT_NETWORK_ID),
      networkIds: readNetworkIds(data?.NETWORKS),
    };
  }
  catch {
    return empty;
  }
};

type TabPage = { protocol: string; hostname: string; siteName: string };

const getTabPage = (url: string | undefined): TabPage | null => {
  if (!url) {
    return null;
  }
  try {
    const { protocol, hostname } = new URL(url);
    return { protocol, hostname, siteName: getSiteName(protocol, hostname) };
  }
  catch {
    return null;
  }
};

const isWebPage = (url: string | undefined): boolean => /^https?:\/\//.test(url ?? '');

/**
 * Sends a per-tab event; `dataFor` returns null to skip a tab. `isFocusedTab`
 * marks the active tab of the focused window, which may belong to a site
 * disconnected in the wallet. Each event names the page it was built for; the
 * content script drops it if the tab has navigated elsewhere since.
 */
const sendToTabs = async (
  eventKey: EventKeyType,
  dataFor: (siteName: string, isFocusedTab: boolean) => string | null,
  deps: WalletEventDeps,
): Promise<void> => {
  const [tabs, focusedWindowId] = await Promise.all([deps.queryTabs(), deps.getFocusedWindowId()]);
  await Promise.all(
    tabs.map((tab) => {
      const page = getTabPage(tab.url);
      if (tab.id === undefined || !page) {
        return undefined;
      }
      const isFocusedTab = tab.active && tab.windowId === focusedWindowId && isWebPage(tab.url);
      const data = dataFor(page.siteName, isFocusedTab);
      if (data === null) {
        return undefined;
      }
      const { protocol, hostname } = page;
      const message = EventMessage.event(eventKey, data, { protocol, hostname });
      return deps.sendToTab(tab.id, message).catch(() => undefined);
    }),
  );
};

/**
 * Sends `changedAccount` to each site whose view of the account changes: a
 * site connected to the new account gets its address, others get ''. A site
 * compares what it saw before (the previous address if it was connected to the
 * previous account, else '') with what it sees now, since a master account and
 * its session share an address but not their site connections. The focused tab
 * of an unconnected site gets '' when the dApp-visible address changes.
 * Resolves false when the new account is not in the given wallet yet.
 */
export const notifyAccountChange = async (
  prevAccountId: string,
  nextAccountId: string,
  serializedWallet: string,
  deps: WalletEventDeps,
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
  const prevAddress = addresses.get(prevAccountId);

  const [prevSites, nextSites] = await Promise.all([
    prevAccountId ? deps.getEstablishedSites(prevAccountId) : [],
    deps.getEstablishedSites(nextAccountId),
  ]);
  const connectedToPrev = new Set(prevSites);
  const connectedToNext = new Set(nextSites);
  await sendToTabs(
    'changedAccount',
    (siteName, isFocusedTab) => {
      const wasConnected = connectedToPrev.has(siteName);
      const isConnected = connectedToNext.has(siteName);
      if (wasConnected || isConnected) {
        const before = wasConnected ? prevAddress : '';
        const after = isConnected ? nextAddress : '';
        return before === after ? null : after;
      }
      return isFocusedTab && prevAccountId && prevAddress !== nextAddress ? '' : null;
    },
    deps,
  );
  return true;
};

/**
 * Sends `changedNetwork` to tabs on sites connected to the current account and
 * to the focused tab, when the dApp-facing `networkId` changes.
 */
export const notifyNetworkChange = async (
  prevNetworkId: string | null,
  nextNetworkId: string | null,
  accountId: string,
  deps: WalletEventDeps,
): Promise<void> => {
  if (!nextNetworkId || prevNetworkId === nextNetworkId) {
    return;
  }
  const sites = accountId ? await deps.getEstablishedSites(accountId) : [];
  const connected = new Set(sites);
  await sendToTabs(
    'changedNetwork',
    (siteName, isFocusedTab) => (connected.has(siteName) || isFocusedTab ? nextNetworkId : null),
    deps,
  );
};

type AccountSwitch = { prevAccountId: string; nextAccountId: string; attempts: number };

// Storage writes to wait through for the new account before giving up on a switch.
export const MAX_UNRESOLVED_ATTEMPTS = 5;

export type StorageChangeListener = (
  changes: Record<string, chrome.storage.StorageChange>,
  areaName: string,
) => void;

export const createWalletEventListener = (deps: WalletEventDeps): StorageChangeListener => {
  // Keeps rapid changes in order, so a dApp ends on the last selected account and network.
  let queue: Promise<void> = Promise.resolve();
  // Add-account flows select the new account before storing the wallet that holds it.
  let unresolved: AccountSwitch | null = null;

  const handleAccount = async (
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

  // Defaults that were never edited are not stored; the bundled list has them.
  const resolveNetworkId = async (wallet: StoredWallet): Promise<string | null> =>
    wallet.networkIds[wallet.networkId] ?? deps.resolveNetworkId(wallet.networkId);

  const handleNetwork = async (prev: StoredWallet, next: StoredWallet): Promise<void> => {
    // An empty previous id is the wallet picking its first network, not a switch.
    if (!prev.networkId || !next.networkId) {
      return;
    }
    // Editing the current network (e.g. its chain id) keeps the stored id.
    if (
      prev.networkId === next.networkId
      && prev.networkIds[prev.networkId] === next.networkIds[next.networkId]
    ) {
      return;
    }
    const [prevNetworkId, nextNetworkId] = await Promise.all([
      resolveNetworkId(prev),
      resolveNetworkId(next),
    ]);
    await notifyNetworkChange(prevNetworkId, nextNetworkId, next.accountId, deps);
  };

  const enqueue = (task: () => Promise<void>): void => {
    queue = queue.then(task).catch(() => undefined);
  };

  return (changes, areaName) => {
    const change = changes[STORAGE_KEY];
    if (areaName !== 'local' || !change) {
      return;
    }
    const prev = readStoredWallet(change.oldValue);
    const next = readStoredWallet(change.newValue);
    enqueue(() => handleAccount(prev.accountId, next.accountId, next.serializedWallet));
    enqueue(() => handleNetwork(prev, next));
  };
};

export const initWalletEventNotifier = (inMemoryProvider: MemoryProvider): void => {
  const deps: WalletEventDeps = {
    resolveAddresses: async (accountIds, serializedWallet) => {
      if (!serializedWallet) {
        return new Map();
      }
      const core = new InjectCore(inMemoryProvider);
      const inMemoryKey = await core.getInMemoryKey();
      const accounts = await core.getAccountsFromSnapshot(inMemoryKey, serializedWallet);
      const network = await core.getCurrentNetwork();
      if (!accounts || !network) {
        return null;
      }
      const entries = await Promise.all(
        accounts
          .filter(account => accountIds.includes(account.id))
          .map(
            async account =>
              [account.id, await getDappVisibleAddress(account, network.addressPrefix)] as const,
          ),
      );
      return new Map(entries);
    },
    resolveNetworkId: async (storedNetworkId) => {
      const networks = await new InjectCore(inMemoryProvider).chainService.getNetworks();
      return networks.find(network => network.id === storedNetworkId)?.networkId ?? null;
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

  chrome.storage.onChanged.addListener(createWalletEventListener(deps));
};
