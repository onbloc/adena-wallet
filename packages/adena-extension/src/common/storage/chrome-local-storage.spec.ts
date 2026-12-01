import { ChromeLocalStorage } from './chrome-local-storage';

type Listener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void;

const KEY = 'ADENA_DATA';

const mockChromeStorage = () => {
  const store: Record<string, unknown> = {};
  const listeners: Listener[] = [];
  const emit = (oldValue: unknown, newValue: unknown): void =>
    listeners.forEach(listener => listener({ [KEY]: { oldValue, newValue } }, 'local'));

  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: store[key] })),
        set: vi.fn(async (values: Record<string, unknown>) => {
          const oldValue = store[KEY];
          Object.assign(store, values);
          emit(oldValue, store[KEY]);
        }),
      },
      onChanged: { addListener: (listener: Listener) => listeners.push(listener) },
    },
  };

  // Another document (popup window, tab) rewriting the shared blob.
  const writeElsewhere = (value: string): void => {
    const oldValue = store[KEY];
    store[KEY] = value;
    emit(oldValue, value);
  };
  return { store, writeElsewhere };
};

describe('ChromeLocalStorage', () => {
  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('re-reads the blob after another document rewrote it', async () => {
    const { store, writeElsewhere } = mockChromeStorage();
    const storage = new ChromeLocalStorage();
    await storage.set('CURRENT_ACCOUNT_ID', 'mine');
    const written = JSON.parse(store[KEY] as string);

    writeElsewhere(JSON.stringify({ ...written, data: { ...written.data, CURRENT_ACCOUNT_ID: 'theirs' } }));

    expect(await storage.get('CURRENT_ACCOUNT_ID')).toBe('theirs');
  });

  it('does not overwrite another document\'s change with a stale copy', async () => {
    const { store, writeElsewhere } = mockChromeStorage();
    const storage = new ChromeLocalStorage();
    await storage.set('CURRENT_ACCOUNT_ID', 'mine');
    const written = JSON.parse(store[KEY] as string);

    writeElsewhere(JSON.stringify({ ...written, data: { ...written.data, SERIALIZED: 'added-account' } }));
    await storage.set('CURRENT_ACCOUNT_ID', 'next');

    const data = JSON.parse(store[KEY] as string).data;
    expect(data.SERIALIZED).toBe('added-account');
    expect(data.CURRENT_ACCOUNT_ID).toBe('next');
  });
});
