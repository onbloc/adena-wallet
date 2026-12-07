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

describe('ChromeLocalStorage', () => {
  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
    window.history.replaceState(null, '', '/');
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

  it('does not keep copies of its writes outside the side panel', async () => {
    window.history.replaceState(null, '', '/popup.html');
    const { store } = mockChromeStorage();
    const storage = new ChromeLocalStorage();
    await storage.set('CURRENT_ACCOUNT_ID', 'popup');

    expect(isOwnLocalStorageWrite(store[KEY])).toBe(false);
  });
});
