import {
  AccountChangeDeps,
  createAccountChangeListener,
  MAX_UNRESOLVED_ATTEMPTS,
  notifyAccountChange,
  readStoredWallet,
} from './account-change-notifier';

// A serialized wallet is modelled as the comma-separated ids of its accounts.
const ADDRESSES: Record<string, string> = {
  a1: 'g1-a1',
  a2: 'g1-a2',
  a3: 'g1-a3',
  session: 'g1-a1', // a session account of a1 shows dApps its master address
};
const WALLET = 'a1,a2,session';

const blob = (accountId: string, wallet = WALLET): string =>
  JSON.stringify({ version: 30, data: { CURRENT_ACCOUNT_ID: accountId, SERIALIZED: wallet } });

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

const setup = (overrides: Partial<AccountChangeDeps> = {}): { deps: AccountChangeDeps; sent: Sent[] } => {
  const sent: Sent[] = [];
  const deps: AccountChangeDeps = {
    resolveAddresses: vi.fn(resolveFromSnapshot),
    getEstablishedSites: vi.fn(async (id: string) => SITES[id] ?? []),
    queryTabs: vi.fn(async () => TABS),
    getFocusedWindowId: vi.fn(async () => 10),
    sendToTab: vi.fn(async (tabId, message) => {
      sent.push({ tabId, data: message.data });
    }),
    ...overrides,
  };
  return { deps, sent };
};

describe('readStoredWallet', () => {
  it('reads the current account id and serialized wallet from the stored blob', () => {
    expect(readStoredWallet(blob('a1'))).toEqual({ accountId: 'a1', serializedWallet: WALLET });
  });

  it('returns empty values for missing or malformed data', () => {
    const empty = { accountId: '', serializedWallet: '' };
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

  it('skips a switch that keeps the dApp-visible address', async () => {
    const { deps, sent } = setup();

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

describe('createAccountChangeListener', () => {
  const change = (
    oldValue: string | undefined,
    newValue: string | undefined,
  ): Record<string, chrome.storage.StorageChange> => ({ ADENA_DATA: { oldValue, newValue } });

  const flush = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

  it('ignores writes that do not change the current account', async () => {
    const { deps } = setup();
    const listener = createAccountChangeListener(deps);

    listener(change(blob('a1'), blob('a1')), 'local');
    listener(change(blob('a1'), blob('')), 'local');
    listener(change(blob('a1'), blob('a2')), 'session');
    listener({ OTHER: { newValue: blob('a2') } }, 'local');
    await flush();

    expect(deps.resolveAddresses).not.toHaveBeenCalled();
  });

  it('reports an account switch from any surface', async () => {
    const { deps, sent } = setup();
    const listener = createAccountChangeListener(deps);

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
    const listener = createAccountChangeListener(deps);

    listener(change(blob('session'), blob('a1')), 'local');
    listener(change(blob('a1'), blob('a1', 'a1,a2')), 'local');
    await flush();

    expect(deps.resolveAddresses).toHaveBeenCalledWith(['session', 'a1'], WALLET);
    expect(sent).toEqual([]);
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
    const listener = createAccountChangeListener(deps);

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
    const listener = createAccountChangeListener(deps);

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
    const listener = createAccountChangeListener(deps);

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
    const listener = createAccountChangeListener(deps);

    listener(change(blob('a1'), blob('a3')), 'local');
    await flush();
    listener(change(blob('a3'), blob('a2')), 'local');
    await flush();

    expect(deps.resolveAddresses).toHaveBeenLastCalledWith(['a1', 'a2'], WALLET);
  });

  it('gives up on an account that never shows up in the wallet', async () => {
    const { deps } = setup();
    const listener = createAccountChangeListener(deps);

    listener(change(blob('a1'), blob('missing')), 'local');
    for (let i = 0; i < MAX_UNRESOLVED_ATTEMPTS + 3; i++) {
      listener(change(blob('missing'), blob('missing')), 'local');
    }
    await flush();

    expect(deps.resolveAddresses).toHaveBeenCalledTimes(MAX_UNRESOLVED_ATTEMPTS);
  });
});
