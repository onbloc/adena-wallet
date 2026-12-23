type Listener = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void;

export const TEST_ORIGIN = 'chrome-extension://adena';

/** Local and session storage with change events, shared by every "window" of a test. */
export const installFakeChrome = (): {
  local: Map<string, unknown>;
  session: Map<string, unknown>;
} => {
  const listeners = new Set<Listener>();
  const areaOf = (name: string, map: Map<string, unknown>): object => {
    const emit = (changes: Parameters<Listener>[0]): void =>
      listeners.forEach(listener => listener(changes, name));
    return {
      get: async (keys: string | string[] | null) => {
        const names = keys === null ? [...map.keys()] : [keys].flat();
        return Object.fromEntries(names.filter(key => map.has(key)).map(key => [key, map.get(key)]));
      },
      set: async (values: Record<string, unknown>) => {
        const changes = Object.entries(values).map(([key, newValue]) => {
          const oldValue = map.get(key);
          map.set(key, newValue);
          return [key, { oldValue, newValue }] as const;
        });
        emit(Object.fromEntries(changes));
      },
      remove: async (keys: string | string[]) => {
        const removed = [keys].flat().filter(key => map.has(key));
        const changes = removed.map(key => [key, { oldValue: map.get(key) }] as const);
        removed.forEach(key => map.delete(key));
        if (removed.length > 0) emit(Object.fromEntries(changes));
      },
    };
  };
  const local = new Map<string, unknown>();
  const session = new Map<string, unknown>();
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      getURL: (path: string) => `${TEST_ORIGIN}/${path}`,
      sendMessage: async () => undefined,
    },
    storage: {
      local: areaOf('local', local),
      session: areaOf('session', session),
      onChanged: {
        addListener: (listener: Listener) => listeners.add(listener),
        removeListener: (listener: Listener) => listeners.delete(listener),
      },
    },
  };
  return { local, session };
};

export const removeFakeChrome = (): void => {
  delete (globalThis as unknown as { chrome?: unknown }).chrome;
};
