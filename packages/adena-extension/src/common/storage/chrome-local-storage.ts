import { CommonError } from '@common/errors/common';
import { isAiTab, isSidePanelSurface } from '@common/utils/side-panel';
import { runExclusive } from '@common/utils/web-lock';
import { StorageMigrator, StorageModelLatest } from '@migrates/storage-migrator';

import { Storage } from '.';

// Define the valid types of storage keys
type StorageKeyTypes
  = | 'NETWORKS'
    | 'ATOMONE_NETWORKS'
    | 'NETWORK_MODE'
    | 'CURRENT_CHAIN_ID'
    | 'CURRENT_NETWORK_ID'
    | 'CURRENT_ATOMONE_NETWORK_ID'
    | 'SERIALIZED'
    | 'CURRENT_ACCOUNT_ID'
    | 'ACCOUNT_NAMES'
    | 'ESTABLISH_SITES'
    | 'ESTABLISH_ATOMONE_SITES'
    | 'ADDRESS_BOOK'
    | 'UNREADABLE_ADDRESS_BOOKS'
    | 'ACCOUNT_TOKEN_METAINFOS'
    | 'QUESTIONNAIRE_EXPIRED_DATE'
    | 'WALLET_CREATION_GUIDE_CONFIRM_DATE'
    | 'ADD_ACCOUNT_GUIDE_CONFIRM_DATE'
    | 'ACCOUNT_GRC721_COLLECTIONS'
    | 'ACCOUNT_GRC721_PINNED_PACKAGES'
    | 'KDF_SALT'
    | 'WALLET_ID'
    | 'AUTO_LOCK_TIMEOUT_MINUTES'
    | 'SESSIONS';

// List of all available storage keys
const StorageKeys: StorageKeyTypes[] = [
  'NETWORKS',
  'ATOMONE_NETWORKS',
  'NETWORK_MODE',
  'CURRENT_CHAIN_ID',
  'CURRENT_NETWORK_ID',
  'CURRENT_ATOMONE_NETWORK_ID',
  'SERIALIZED',
  'CURRENT_ACCOUNT_ID',
  'ACCOUNT_NAMES',
  'ESTABLISH_SITES',
  'ESTABLISH_ATOMONE_SITES',
  'ADDRESS_BOOK',
  'UNREADABLE_ADDRESS_BOOKS',
  'ACCOUNT_TOKEN_METAINFOS',
  'QUESTIONNAIRE_EXPIRED_DATE',
  'WALLET_CREATION_GUIDE_CONFIRM_DATE',
  'ADD_ACCOUNT_GUIDE_CONFIRM_DATE',
  'ACCOUNT_GRC721_COLLECTIONS',
  'ACCOUNT_GRC721_PINNED_PACKAGES',
  'KDF_SALT',
  'WALLET_ID',
  'AUTO_LOCK_TIMEOUT_MINUTES',
  'SESSIONS',
];

// Function to validate if a given key is a valid storage key
function isStorageKey(key: string): key is StorageKeyTypes {
  return StorageKeys.some(storageKey => storageKey === key);
}

// Popup windows, side panels and the worker each hold their own copy of the
// blob, and every write replaces the whole blob. This Web Lock serializes the
// writes of all of them so none puts back a copy that misses another's change.
const WRITE_LOCK_NAME = 'adena-local-storage-write';

const OWN_WRITES_LIMIT = 20;
const ownWrites: string[] = [];
// Only the side panel and the AI tab compare change events against their own writes.
const tracksOwnWrites = (): boolean => isSidePanelSurface() || isAiTab();

/** Whether this document wrote the given ADENA_DATA value itself. */
export const isOwnLocalStorageWrite = (value: unknown): boolean =>
  typeof value === 'string' && ownWrites.includes(value);

type StorageUpdates = Record<string, (value: unknown) => unknown>;

// Class to handle Chrome's local storage with migration support
export class ChromeLocalStorage implements Storage {
  // Define the main storage key for the application
  private static StorageKey = 'ADENA_DATA';

  private storage: chrome.storage.LocalStorageArea;

  private migrator: StorageMigrator;

  private current: StorageModelLatest | null = null;

  private lastWritten: string | null = null;

  private writeQueue: Promise<void> = Promise.resolve();

  constructor() {
    if (!chrome.storage) {
      throw new CommonError('FAILED_INITIALIZE_CHROME_API');
    }
    this.storage = chrome.storage.local;
    this.migrator = new StorageMigrator(StorageMigrator.migrations(), this.storage);

    // Long-lived documents (side panel, background) share the blob with popups and
    // tabs; drop the cached copy when another document rewrites it.
    chrome.storage.onChanged?.addListener((changes, areaName) => {
      const change = changes[ChromeLocalStorage.StorageKey];
      if (areaName === 'local' && change && change.newValue !== this.lastWritten) {
        this.current = null;
      }
    });
  }

  public get = async (key: string): Promise<any> => {
    if (!isStorageKey(key)) {
      throw new Error('Unsupported key (' + key + ')');
    }
    const data = await this.getStorageData();
    return data?.data?.[key];
  };

  public getMany = async (keys: readonly string[]): Promise<Record<string, any>> => {
    const unknownKey = keys.find(key => !isStorageKey(key));
    if (unknownKey) {
      throw new Error('Unsupported key (' + unknownKey + ')');
    }
    const data = await this.getStorageData();
    return Object.fromEntries(keys.map(key => [key, data?.data?.[key]]));
  };

  /** Makes the next read come from storage, without waiting for a change event. */
  public invalidate = (): void => {
    this.current = null;
  };

  public set = async (key: string, value: any): Promise<void> => {
    await this.setStorageData({ [key]: () => value });
  };

  public setMany = async (values: Record<string, unknown>): Promise<void> => {
    const unknownKey = Object.keys(values).find(key => !isStorageKey(key));
    if (unknownKey) {
      throw new Error('Unsupported key (' + unknownKey + ')');
    }
    await this.setStorageData(
      Object.fromEntries(Object.entries(values).map(([key, value]) => [key, (): unknown => value])),
    );
  };

  public update = async (key: string, updater: (value: unknown) => unknown): Promise<void> => {
    if (!isStorageKey(key)) {
      throw new Error('Unsupported key (' + key + ')');
    }
    await this.setStorageData({ [key]: updater });
  };

  public remove = async (key: string): Promise<void> => {
    await this.set(key, '');
    await this.storage.remove(key);
  };

  public clear = async (): Promise<void> => {
    await this.enqueueWrite(async () => {
      await this.storage.set({ [ChromeLocalStorage.StorageKey]: '{}' });
      await this.storage.clear();
    });
  };

  public updatePassword = async (password: string): Promise<StorageModelLatest | null> => {
    await this.enqueueWrite(async () => {
      const current = await this.migrator.getCurrent();
      this.current = await this.migrator.migrate(current, password);
      if (this.current) {
        await this.write(this.current);
      }
    });
    return this.current;
  };

  private getStorageDataFresh = async (): Promise<any | null> => this.migrator.getCurrent();

  private getStorageData = async (): Promise<any | null> => {
    if (this.current === null) {
      return this.migrator.getCurrent();
    }
    return this.current;
  };

  // Writes are queued so each one builds on the previous write of this document,
  // and hold the shared lock so they do not interleave with other documents' writes.
  private enqueueWrite = (task: () => Promise<void>): Promise<void> => {
    const run = this.writeQueue.then(() => runExclusive(WRITE_LOCK_NAME, task));
    this.writeQueue = run.catch(() => undefined);
    return run;
  };

  private setStorageData = (updates: StorageUpdates): Promise<void> =>
    this.enqueueWrite(() => this.applyStorageData(updates));

  private applyStorageData = async (updates: StorageUpdates): Promise<void> => {
    // Re-read when another document rewrote the blob, even if its onChanged event
    // has not arrived yet; otherwise this write would put back a stale copy.
    const stored = (await this.storage.get(ChromeLocalStorage.StorageKey))[ChromeLocalStorage.StorageKey];
    if (this.current === null || stored !== this.lastWritten) {
      this.current = (await this.getStorageDataFresh()) as StorageModelLatest;
    }
    if (!this.current) {
      return;
    }

    const data = this.current.data as Record<string, unknown>;
    const storageData = {
      ...this.current,
      data: {
        ...this.current.data,
        ...Object.fromEntries(
          Object.entries(updates).map(([key, nextValue]) => [key, nextValue(data[key])]),
        ),
      },
    };

    this.current = storageData;
    try {
      await this.write(storageData);
    }
    catch (e) {
      // Not stored, so the next read must come from storage.
      this.current = null;
      throw e;
    }
  };

  private write = async (data: unknown): Promise<void> => {
    const serialized = JSON.stringify(data);
    this.lastWritten = serialized;
    if (tracksOwnWrites()) {
      ownWrites.push(serialized);
      if (ownWrites.length > OWN_WRITES_LIMIT) {
        ownWrites.shift();
      }
    }
    await this.storage.set({ [ChromeLocalStorage.StorageKey]: serialized });
  };
}
