import { ChromeLocalStorage, isOwnLocalStorageWrite } from './chrome-local-storage';

type Listener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void;

const KEY = 'ADENA_DATA';

const mockChromeStorage = () => {
  const store: Record<string, unknown> = {};
  const listeners: Listener[] = [];
  // Like the real API, change events arrive after the write, not inside it.
  const emitLater = (oldValue: unknown, newValue: unknown): void => {
    setTimeout(() => listeners.forEach(listener => listener({ [KEY]: { oldValue, newValue } }, 'local')));
  };

  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: store[key] })),
        set: vi.fn(async (values: Record<string, unknown>) => {
          const oldValue = store[KEY];
          Object.assign(store, values);
          emitLater(oldValue, store[KEY]);
        }),
      },
      onChanged: { addListener: (listener: Listener) => listeners.push(listener) },
    },
  };

  // Another document (popup window, tab) rewriting the shared blob. Its change
  // event has not reached this document yet.
  const writeElsewhere = (update: (data: Record<string, unknown>) => Record<string, unknown>): void => {
    const oldValue = store[KEY];
    const parsed = JSON.parse(oldValue as string);
    store[KEY] = JSON.stringify({ ...parsed, data: update(parsed.data) });
    emitLater(oldValue, store[KEY]);
  };
  const flushEvents = (): Promise<void> => new Promise(resolve => setTimeout(resolve));
  return { store, writeElsewhere, flushEvents };
};

// jsdom has no Web Locks; this stands in for the browser's cross-document lock.
const installWebLocks = (): void => {
  let tail: Promise<unknown> = Promise.resolve();
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (_name: string, task: () => Promise<unknown>): Promise<unknown> => {
        const run = tail.then(task);
        tail = run.catch(() => undefined);
        return run;
      },
    },
  });
};

// Like chrome.storage across documents: reads and writes are round trips that
// can interleave, so both documents can read before either write lands.
const slowRoundTrips = (): void => {
  type LocalArea = {
    get: (key: string) => Promise<unknown>;
    set: (values: Record<string, unknown>) => Promise<void>;
  };
  const local = (globalThis as unknown as { chrome: { storage: { local: LocalArea } } }).chrome
    .storage.local;
  const { get, set } = local;
  const roundTrip = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 5));
  local.get = async (key): Promise<unknown> => {
    await roundTrip();
    return get(key);
  };
  local.set = async (values): Promise<void> => {
    await roundTrip();
    await roundTrip();
    return set(values);
  };
};

describe('ChromeLocalStorage', () => {
  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
    delete (navigator as unknown as { locks?: unknown }).locks;
    window.history.replaceState(null, '', '/');
  });

  it('keeps both documents\' updates of one value made at the same time', async () => {
    const { store } = mockChromeStorage();
    installWebLocks();
    const firstWindow = new ChromeLocalStorage();
    const secondWindow = new ChromeLocalStorage();
    await firstWindow.set('ESTABLISH_SITES', {});
    slowRoundTrips();

    await Promise.all([
      firstWindow.update('ESTABLISH_SITES', sites => ({ ...(sites as object), a: ['site-a'] })),
      secondWindow.update('ESTABLISH_SITES', sites => ({ ...(sites as object), b: ['site-b'] })),
    ]);

    expect(JSON.parse(store[KEY] as string).data.ESTABLISH_SITES).toEqual({
      a: ['site-a'],
      b: ['site-b'],
    });
  });

  it('keeps a document\'s update when another document writes a different value at the same time', async () => {
    const { store } = mockChromeStorage();
    installWebLocks();
    const connectWindow = new ChromeLocalStorage();
    const settingsWindow = new ChromeLocalStorage();
    await connectWindow.set('ESTABLISH_SITES', {});
    await settingsWindow.get('CURRENT_NETWORK_ID');
    slowRoundTrips();

    await Promise.all([
      connectWindow.update('ESTABLISH_SITES', sites => ({ ...(sites as object), a: ['site-a'] })),
      settingsWindow.set('CURRENT_NETWORK_ID', 'test-1'),
    ]);

    const data = JSON.parse(store[KEY] as string).data;
    expect(data.ESTABLISH_SITES).toEqual({ a: ['site-a'] });
    expect(data.CURRENT_NETWORK_ID).toBe('test-1');
  });

  it('re-reads the blob after another document rewrote it', async () => {
    const { writeElsewhere, flushEvents } = mockChromeStorage();
    const storage = new ChromeLocalStorage();
    await storage.set('CURRENT_ACCOUNT_ID', 'mine');

    writeElsewhere(data => ({ ...data, CURRENT_ACCOUNT_ID: 'theirs' }));
    await flushEvents();

    expect(await storage.get('CURRENT_ACCOUNT_ID')).toBe('theirs');
  });

  it('keeps another document\'s write even before its change event arrives', async () => {
    const { store, writeElsewhere } = mockChromeStorage();
    const storage = new ChromeLocalStorage();
    await storage.set('CURRENT_ACCOUNT_ID', 'mine');

    writeElsewhere(data => ({ ...data, SERIALIZED: 'added-account' }));
    await storage.set('CURRENT_ACCOUNT_ID', 'next');

    const data = JSON.parse(store[KEY] as string).data;
    expect(data.SERIALIZED).toBe('added-account');
    expect(data.CURRENT_ACCOUNT_ID).toBe('next');
  });

  it('does not lose its own writes made back to back', async () => {
    const { store } = mockChromeStorage();
    const storage = new ChromeLocalStorage();

    await Promise.all([
      storage.set('CURRENT_ACCOUNT_ID', 'a'),
      storage.set('ACCOUNT_NAMES', { a: 'Account A' }),
    ]);

    const data = JSON.parse(store[KEY] as string).data;
    expect(data.CURRENT_ACCOUNT_ID).toBe('a');
    expect(data.ACCOUNT_NAMES).toEqual({ a: 'Account A' });
  });

  it('remembers which values the side panel wrote', async () => {
    window.history.replaceState(null, '', '/sidepanel.html');
    const { store, writeElsewhere } = mockChromeStorage();
    const storage = new ChromeLocalStorage();
    await storage.set('CURRENT_ACCOUNT_ID', 'mine');
    expect(isOwnLocalStorageWrite(store[KEY])).toBe(true);

    writeElsewhere(data => ({ ...data, CURRENT_ACCOUNT_ID: 'theirs' }));
    expect(isOwnLocalStorageWrite(store[KEY])).toBe(false);
  });

  it('remembers which values an AI tab wrote', async () => {
    window.history.replaceState(null, '', '/popup.html?view=tab&handoff=id');
    const { store, writeElsewhere } = mockChromeStorage();
    const storage = new ChromeLocalStorage();
    await storage.set('CURRENT_ACCOUNT_ID', 'mine');
    expect(isOwnLocalStorageWrite(store[KEY])).toBe(true);

    writeElsewhere(data => ({ ...data, CURRENT_ACCOUNT_ID: 'theirs' }));
    expect(isOwnLocalStorageWrite(store[KEY])).toBe(false);
  });

  it('does not keep copies of its writes outside the side panel', async () => {
    window.history.replaceState(null, '', '/popup.html');
    const { store } = mockChromeStorage();
    const storage = new ChromeLocalStorage();
    await storage.set('CURRENT_ACCOUNT_ID', 'popup');

    expect(isOwnLocalStorageWrite(store[KEY])).toBe(false);
  });
});
