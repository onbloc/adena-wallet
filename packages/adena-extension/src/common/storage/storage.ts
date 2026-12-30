import { ChromeCacheStorage } from './chrome-cache-storage';
import { ChromeLocalStorage } from './chrome-local-storage';
import { ChromeSessionStorage } from './chrome-session-storage';
import { StorageManager } from './storage-manager';

export interface StorageModel<T = any> {
  version: number;
  data: T;
}

export interface Storage {
  get: (key: string) => Promise<any>;
  /** Several values from one read, so that they belong together. */
  getMany?: (keys: readonly string[]) => Promise<Record<string, any>>;
  set: (key: string, value: any) => Promise<void>;
  /** Writes several values at once: all of them are stored, or none. */
  setMany?: (values: Record<string, unknown>) => Promise<void>;
  /** Drops a cached copy, so the next read comes from storage. */
  invalidate?: () => void;
  /** Replaces a value from its latest stored state, exclusive of other documents' updates. */
  update?: (key: string, updater: (value: unknown) => unknown) => Promise<void>;
  remove: (key: string) => Promise<void>;
  clear: () => Promise<void>;
}

export class AdenaStorage {
  private static localStorage: StorageManager<any> | null = null;

  private static sessionStorage: StorageManager<any> | null = null;

  private static cacheStorage: StorageManager<any> | null = null;

  public static local = <T extends string = string>(storage?: Storage): StorageManager<T> => {
    if (this.localStorage === null) {
      this.localStorage = new StorageManager<T>(storage ?? new ChromeLocalStorage());
    }
    return this.localStorage as StorageManager<T>;
  };

  public static session = <T extends string = string>(storage?: Storage): StorageManager<T> => {
    if (this.sessionStorage === null) {
      this.sessionStorage = new StorageManager<T>(storage ?? new ChromeSessionStorage());
    }
    return this.sessionStorage as StorageManager<T>;
  };

  /**
   * Derived caches, persisted but deliberately outside the migrated wallet
   * blob — see {@link ChromeCacheStorage}.
   */
  public static cache = <T extends string = string>(storage?: Storage): StorageManager<T> => {
    if (this.cacheStorage === null) {
      this.cacheStorage = new StorageManager<T>(storage ?? new ChromeCacheStorage());
    }
    return this.cacheStorage as StorageManager<T>;
  };
}
