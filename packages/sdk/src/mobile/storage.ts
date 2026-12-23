export interface MobileStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const createMemoryStorage = (): MobileStorage => {
  const items = new Map<string, string>();

  return {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value): void => {
      items.set(key, value);
    },
    removeItem: (key): void => {
      items.delete(key);
    },
  };
};

// Reading the property itself throws where storage is blocked.
export const browserStorage = (kind: 'localStorage' | 'sessionStorage'): MobileStorage => {
  try {
    const storage = window[kind];
    const probe = 'adena:mobile:probe';

    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  }
  catch {
    return createMemoryStorage();
  }
};

export const readJson = <T>(storage: MobileStorage, key: string): T | null => {
  try {
    return JSON.parse(storage.getItem(key) ?? 'null') as T | null;
  }
  catch {
    return null;
  }
};

export const writeJson = (storage: MobileStorage, key: string, value: unknown): void => {
  if (value === null) {
    storage.removeItem(key);
  }
  else {
    storage.setItem(key, JSON.stringify(value));
  }
};
