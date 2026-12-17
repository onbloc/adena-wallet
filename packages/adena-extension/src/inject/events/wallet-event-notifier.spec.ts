import { EventMessageData } from '@inject/message/event-message';

import {
  createWalletEventListener,
  MAX_UNRESOLVED_ATTEMPTS,
  notifyAccountChange,
  notifyNetworkChange,
  readStoredWallet,
  WalletEventDeps,
} from './wallet-event-notifier';

// A serialized wallet is modelled as the comma-separated ids of its accounts.
const ADDRESSES: Record<string, string> = {
  a1: 'g1-a1',
  a2: 'g1-a2',
  a3: 'g1-a3',
  session: 'g1-a1', // a session account of a1 shows dApps its master address
};
const WALLET = 'a1,a2,session';

const blob = (
  accountId: string,
  wallet = WALLET,
  network = 'mainnet',
  networks?: { id: string; networkId: string; rpcUrl?: string }[],
): string =>
  JSON.stringify({
    version: 30,
    data: {
      CURRENT_ACCOUNT_ID: accountId,
      SERIALIZED: wallet,
      CURRENT_NETWORK_ID: network,
      ...(networks ? { NETWORKS: networks } : {}),
    },
  });

// Stored network ids mapped to the networkId dApps see.
const NETWORK_IDS: Record<string, string> = {
  mainnet: 'gnoland-1',
  testnet: 'onyx-1',
  alias: 'gnoland-1',
};

const resolveFromSnapshot = async (
  ids: string[],
  wallet: string,
): Promise<Map<string, string>> => {
  const stored = wallet.split(',');
  return new Map(ids.filter(id => stored.includes(id)).map(id => [id, ADDRESSES[id]]));
};

const SITES: Record<string, string[]> = {
  a1: ['https://gnoswap.io'],
  a2: ['https://gnoscan.io'],
};

const TABS: chrome.tabs.Tab[] = [
  { id: 1, url: 'https://gnoswap.io/swap', windowId: 10, active: false },
  { id: 2, url: 'https://gnoscan.io/', windowId: 10, active: false },
  { id: 3, url: 'https://unrelated.example/', windowId: 10, active: false },
  { id: 4, url: 'chrome-extension://adena/register.html', windowId: 10, active: true },
  { url: 'https://gnoswap.io/', windowId: 10, active: false },
  { id: 5, url: 'https://other-window.example/', windowId: 20, active: true },
] as chrome.tabs.Tab[];

type Sent = { tabId: number; data: unknown };

const setup = (
  overrides: Partial<WalletEventDeps> = {},
): { deps: WalletEventDeps; sent: Sent[]; networkSent: Sent[] } => {
  // `sent` holds changedAccount messages, `networkSent` changedNetwork ones.
  const sent: Sent[] = [];
  const networkSent: Sent[] = [];
  const deps: WalletEventDeps = {
    resolveAddresses: vi.fn(resolveFromSnapshot),
    resolveNetworkId: vi.fn(async (id: string) => NETWORK_IDS[id] ?? null),
    getEstablishedSites: vi.fn(async (id: string) => SITES[id] ?? []),
    queryTabs: vi.fn(async () => TABS),
    getFocusedWindowId: vi.fn(async () => 10),
    sendToTab: vi.fn(async (tabId, message) => {
      (message.type === 'changedNetwork' ? networkSent : sent).push({ tabId, data: message.data });
    }),
    ...overrides,
  };
  return { deps, sent, networkSent };
};

describe('readStoredWallet', () => {
  it('reads the current account, serialized wallet and network from the stored blob', () => {
    expect(readStoredWallet(blob('a1'))).toEqual({
      accountId: 'a1',
      serializedWallet: WALLET,
      networkId: 'mainnet',
      networkIds: {},
    });
  });

  it('reads stored networks whether kept as an array or a JSON string', () => {
    const networks = [{ id: 'custom', networkId: 'my-chain' }, { id: 'broken' }];
    const asString = JSON.stringify({
      data: { CURRENT_NETWORK_ID: 'custom', NETWORKS: JSON.stringify(networks) },
    });

    expect(readStoredWallet(blob('a1', WALLET, 'custom', networks as never)).networkIds).toEqual({
      custom: 'my-chain',
    });
    expect(readStoredWallet(asString).networkIds).toEqual({ custom: 'my-chain' });
  });

  it('returns empty values for missing, malformed or sentinel data', () => {
    const empty = { accountId: '', serializedWallet: '', networkId: '', networkIds: {} };
    expect(readStoredWallet(blob('undefined', 'null', 'undefined'))).toEqual(empty);
    expect(readStoredWallet(undefined)).toEqual(empty);
    expect(readStoredWallet('{')).toEqual(empty);
    expect(readStoredWallet('{}')).toEqual(empty);
  });
});

describe('notifyAccountChange', () => {
  it('gives the new address only to sites connected to the new account', async () => {
    const { deps, sent } = setup();

    await notifyAccountChange('a1', 'a2', WALLET, deps);

    expect(sent).toEqual([
      { tabId: 1, data: '' },
      { tabId: 2, data: 'g1-a2' },
    ]);
  });

  it('tells the focused tab of a site disconnected in the wallet, without the address', async () => {
    const tabs = [
      { id: 1, url: 'https://gnoswap.io/', windowId: 10, active: true },
      { id: 2, url: 'https://gnoscan.io/', windowId: 10, active: false },
      { id: 3, url: 'https://gnoscan.io/', windowId: 20, active: true },
    ] as chrome.tabs.Tab[];
    const { deps, sent } = setup({ getEstablishedSites: async () => [], queryTabs: async () => tabs });

    await notifyAccountChange('a1', 'a2', WALLET, deps);

    expect(sent).toEqual([{ tabId: 1, data: '' }]);
  });

  it('gives the focused tab the address when its site is connected to the new account', async () => {
    const tabs = [{ id: 1, url: 'https://gnoscan.io/', windowId: 10, active: true }] as chrome.tabs.Tab[];
    const { deps, sent } = setup({ queryTabs: async () => tabs });

    await notifyAccountChange('a1', 'a2', WALLET, deps);

    expect(sent).toEqual([{ tabId: 1, data: 'g1-a2' }]);
  });

  it('does not notify anything while the wallet is locked', async () => {
    const { deps, sent } = setup({ resolveAddresses: async () => null });

    await expect(notifyAccountChange('a1', 'a2', WALLET, deps)).resolves.toBe(true);
    expect(sent).toEqual([]);
    expect(deps.queryTabs).not.toHaveBeenCalled();
  });

  it('reports a new account missing from the written wallet as unresolved', async () => {
    const { deps, sent } = setup();

    await expect(notifyAccountChange('a1', 'a3', WALLET, deps)).resolves.toBe(false);
    expect(sent).toEqual([]);
  });

  it('tells a site connected only to the master that it lost the connection after a switch to its session', async () => {
    // a1 and its session share an address but not their site connections.
    const { deps, sent } = setup();

    await notifyAccountChange('a1', 'session', WALLET, deps);

    expect(sent).toEqual([{ tabId: 1, data: '' }]);
  });

  it('gives a site connected only to the session the shared address after a switch from the master', async () => {
    const { deps, sent } = setup({
      getEstablishedSites: async id => (id === 'session' ? ['https://gnoscan.io'] : []),
    });

    await notifyAccountChange('a1', 'session', WALLET, deps);

    expect(sent).toEqual([{ tabId: 2, data: 'g1-a1' }]);
  });

  it('skips sites whose view does not change across a master/session switch', async () => {
    const tabs = [
      { id: 1, url: 'https://gnoswap.io/', windowId: 10, active: false },
      { id: 2, url: 'https://unrelated.example/', windowId: 10, active: true },
    ] as chrome.tabs.Tab[];
    const { deps, sent } = setup({
      getEstablishedSites: async () => ['https://gnoswap.io'],
      queryTabs: async () => tabs,
    });

    await notifyAccountChange('a1', 'session', WALLET, deps);

    expect(sent).toEqual([]);
  });

  it('still notifies when the previous account is not in the written wallet', async () => {
    const { deps, sent } = setup();

    await notifyAccountChange('removed', 'a1', WALLET, deps);

    expect(sent).toEqual([{ tabId: 1, data: 'g1-a1' }]);
  });

  it('keeps notifying other tabs when one tab cannot receive the event', async () => {
    const delivered: number[] = [];
    const { deps } = setup({
      sendToTab: async (tabId) => {
        if (tabId === 1) throw new Error('Receiving end does not exist');
        delivered.push(tabId);
      },
    });

    await expect(notifyAccountChange('a1', 'a2', WALLET, deps)).resolves.toBe(true);
    expect(delivered).toEqual([2]);
  });
});

describe('createWalletEventListener', () => {
  const change = (
    oldValue: string | undefined,
    newValue: string | undefined,
  ): Record<string, chrome.storage.StorageChange> => ({ ADENA_DATA: { oldValue, newValue } });

  const flush = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

  it('ignores writes that do not change the current account', async () => {
    const { deps } = setup();
    const listener = createWalletEventListener(deps);

    listener(change(blob('a1'), blob('a1')), 'local');
    listener(change(blob('a1'), blob('')), 'local');
    listener(change(blob('a1'), blob('a2')), 'session');
    listener({ OTHER: { newValue: blob('a2') } }, 'local');
    await flush();

    expect(deps.resolveAddresses).not.toHaveBeenCalled();
  });

  it('reports an account switch from any surface', async () => {
    const { deps, sent } = setup();
    const listener = createWalletEventListener(deps);

    listener(change(blob('a1'), blob('a2')), 'local');
    await flush();

    expect(sent).toEqual([
      { tabId: 1, data: '' },
      { tabId: 2, data: 'g1-a2' },
    ]);
  });

  it('resolves addresses from the wallet written with the switch, not a later one', async () => {
    // Removing the current session account: the id write still holds the session
    // account, and the wallet without it is written right after.
    const { deps, sent } = setup();
    const listener = createWalletEventListener(deps);

    listener(change(blob('session'), blob('a1')), 'local');
    listener(change(blob('a1'), blob('a1', 'a1,a2')), 'local');
    await flush();

    expect(deps.resolveAddresses).toHaveBeenCalledWith(['session', 'a1'], WALLET);
    // gnoswap.io is connected to a1 only, so it now sees the shared address.
    expect(sent).toEqual([{ tabId: 1, data: 'g1-a1' }]);
  });

  it('delivers rapid switches in order even when an earlier lookup is slower', async () => {
    let releaseFirst: () => void = () => undefined;
    const firstLookup = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    const { deps, sent } = setup({
      resolveAddresses: async (ids, wallet) => {
        calls += 1;
        if (calls === 1) await firstLookup;
        return resolveFromSnapshot(ids, wallet);
      },
    });
    const listener = createWalletEventListener(deps);

    listener(change(blob('a1'), blob('a2')), 'local');
    listener(change(blob('a2'), blob('a1')), 'local');
    await flush();
    expect(sent).toEqual([]);

    releaseFirst();
    await flush();
    await flush();

    expect(sent.map(entry => entry.data)).toEqual(['', 'g1-a2', 'g1-a1', '']);
  });

  it('keeps processing after a failed notification', async () => {
    let calls = 0;
    const { deps, sent } = setup({
      resolveAddresses: async (ids, wallet) => {
        calls += 1;
        if (calls === 1) throw new Error('storage unavailable');
        return resolveFromSnapshot(ids, wallet);
      },
    });
    const listener = createWalletEventListener(deps);

    listener(change(blob('a1'), blob('a2')), 'local');
    listener(change(blob('a2'), blob('a1')), 'local');
    await flush();
    await flush();

    expect(sent.map(entry => entry.data)).toEqual(['g1-a1', '']);
  });

  it('waits for the wallet write when an added account is selected before it is stored', async () => {
    const { deps, sent } = setup({
      getEstablishedSites: async id => (id === 'a1' ? ['https://gnoswap.io'] : []),
    });
    const listener = createWalletEventListener(deps);

    listener(change(blob('a1'), blob('a3')), 'local');
    await flush();
    expect(sent).toEqual([]);

    listener(change(blob('a3'), blob('a3', `${WALLET},a3`)), 'local');
    await flush();
    expect(sent).toEqual([{ tabId: 1, data: '' }]);

    listener(change(blob('a3', `${WALLET},a3`), blob('a3', `${WALLET},a3`)), 'local');
    await flush();
    expect(sent).toHaveLength(1);
  });

  it('keeps the account the dApp last saw when another switch lands before the wallet write', async () => {
    const { deps } = setup();
    const listener = createWalletEventListener(deps);

    listener(change(blob('a1'), blob('a3')), 'local');
    await flush();
    listener(change(blob('a3'), blob('a2')), 'local');
    await flush();

    expect(deps.resolveAddresses).toHaveBeenLastCalledWith(['a1', 'a2'], WALLET);
  });

  it('gives up on an account that never shows up in the wallet', async () => {
    const { deps } = setup();
    const listener = createWalletEventListener(deps);

    listener(change(blob('a1'), blob('missing')), 'local');
    for (let i = 0; i < MAX_UNRESOLVED_ATTEMPTS + 3; i++) {
      listener(change(blob('missing'), blob('missing')), 'local');
    }
    await flush();

    expect(deps.resolveAddresses).toHaveBeenCalledTimes(MAX_UNRESOLVED_ATTEMPTS);
  });

  it('reports a network switch to sites connected to the current account', async () => {
    const { deps, sent, networkSent } = setup();
    const listener = createWalletEventListener(deps);

    listener(change(blob('a1', WALLET, 'mainnet'), blob('a1', WALLET, 'testnet')), 'local');
    await flush();

    expect(sent).toEqual([]);
    expect(networkSent).toEqual([{ tabId: 1, data: 'onyx-1' }]);
  });

  it('ignores writes that keep the network, set no network, or pick the first one', async () => {
    const { deps, networkSent } = setup();
    const listener = createWalletEventListener(deps);

    listener(change(blob('a1'), blob('a1')), 'local');
    listener(change(blob('a1', WALLET, 'mainnet'), blob('a1', WALLET, 'undefined')), 'local');
    listener(change(blob('a1', WALLET, ''), blob('a1', WALLET, 'mainnet')), 'local');
    await flush();

    expect(deps.resolveNetworkId).not.toHaveBeenCalled();
    expect(networkSent).toEqual([]);
  });

  it('reports a new networkId when the current network is edited in place', async () => {
    const { deps, networkSent } = setup();
    const listener = createWalletEventListener(deps);
    const before = [{ id: 'custom', networkId: 'chain-a', rpcUrl: 'https://a' }];
    const rpcOnly = [{ id: 'custom', networkId: 'chain-a', rpcUrl: 'https://b' }];
    const newChain = [{ id: 'custom', networkId: 'chain-b', rpcUrl: 'https://b' }];

    listener(change(blob('a1', WALLET, 'custom', before), blob('a1', WALLET, 'custom', rpcOnly)), 'local');
    listener(change(blob('a1', WALLET, 'custom', rpcOnly), blob('a1', WALLET, 'custom', newChain)), 'local');
    await flush();

    expect(networkSent).toEqual([{ tabId: 1, data: 'chain-b' }]);
  });

  it('prefers the stored copy of a network over the bundled default', async () => {
    const { deps, networkSent } = setup();
    const listener = createWalletEventListener(deps);
    const edited = [{ id: 'testnet', networkId: 'edited-testnet' }];

    listener(change(blob('a1', WALLET, 'mainnet', edited), blob('a1', WALLET, 'testnet', edited)), 'local');
    await flush();

    expect(networkSent).toEqual([{ tabId: 1, data: 'edited-testnet' }]);
  });

  it('reports an account switch before a network switch written together', async () => {
    const order: string[] = [];
    const { deps } = setup({
      sendToTab: async (_tabId, message) => {
        order.push(message.type);
      },
    });
    const listener = createWalletEventListener(deps);

    listener(change(blob('a1', WALLET, 'mainnet'), blob('a2', WALLET, 'testnet')), 'local');
    await flush();
    await flush();

    expect(order[0]).toBe('changedAccount');
    expect(order[order.length - 1]).toBe('changedNetwork');
  });
});

describe('notifyNetworkChange', () => {
  it('sends the new networkId to connected sites and the focused tab', async () => {
    const tabs = [
      { id: 1, url: 'https://gnoswap.io/', windowId: 10, active: false },
      { id: 2, url: 'https://gnoscan.io/', windowId: 10, active: true },
      { id: 3, url: 'https://unrelated.example/', windowId: 10, active: false },
    ] as chrome.tabs.Tab[];
    const { deps, networkSent } = setup({ queryTabs: async () => tabs });

    await notifyNetworkChange('gnoland-1', 'onyx-1', 'a1', deps);

    expect(networkSent).toEqual([
      { tabId: 1, data: 'onyx-1' },
      { tabId: 2, data: 'onyx-1' },
    ]);
  });

  it('skips an unchanged or unknown networkId', async () => {
    const { deps, networkSent } = setup();

    await notifyNetworkChange('gnoland-1', 'gnoland-1', 'a1', deps);
    await notifyNetworkChange('gnoland-1', null, 'a1', deps);

    expect(networkSent).toEqual([]);
  });

  it('still notifies when the previous network can no longer be resolved', async () => {
    const { deps, networkSent } = setup();

    await notifyNetworkChange(null, 'gnoland-1', 'a1', deps);

    expect(networkSent).toEqual([{ tabId: 1, data: 'gnoland-1' }]);
  });

  it('only reaches the focused tab when no account is selected', async () => {
    const tabs = [
      { id: 1, url: 'https://gnoswap.io/', windowId: 10, active: false },
      { id: 2, url: 'https://gnoscan.io/', windowId: 10, active: true },
    ] as chrome.tabs.Tab[];
    const { deps, networkSent } = setup({ queryTabs: async () => tabs });

    await notifyNetworkChange('gnoland-1', 'onyx-1', '', deps);

    expect(networkSent).toEqual([{ tabId: 2, data: 'onyx-1' }]);
  });

  it('binds each event to the page its tab showed when it was checked', async () => {
    const messages: { tabId: number; message: EventMessageData }[] = [];
    const tabs = [
      { id: 1, url: 'https://gnoswap.io/swap', windowId: 10, active: false },
      { id: 2, url: 'http://localhost:8080/', windowId: 10, active: true },
    ] as chrome.tabs.Tab[];
    const { deps } = setup({
      queryTabs: async () => tabs,
      sendToTab: async (tabId, message) => {
        messages.push({ tabId, message });
      },
    });

    await notifyNetworkChange('gnoland-1', 'onyx-1', 'a1', deps);

    expect(messages.map(({ tabId, message }) => [tabId, message.protocol, message.hostname])).toEqual([
      [1, 'https:', 'gnoswap.io'],
      [2, 'http:', 'localhost'],
    ]);
  });
});
