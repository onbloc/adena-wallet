// What this device still has to write on threads, kept per account. Holds ids and states only.
const SYNCED_PREFIX = 'ADENA_AI_SYNCED:';
const ACTED_PREFIX = 'ADENA_AI_ACTED:';
const GONE_PREFIX = 'ADENA_AI_GONE:';
const DELETING_PREFIX = 'ADENA_AI_DELETING:';

const nameOf = (prefix: string, key: string, threadId: string): string => `${prefix}${key}:${threadId}`;

const keysStarting = async (...prefixes: string[]): Promise<string[]> =>
  Object.keys(await chrome.storage.local.get(null))
    .filter(name => prefixes.some(prefix => name.startsWith(prefix)));

export const threadSyncStore = {
  /** The records of a chat as they were when last written on its thread. */
  getSynced: async (key: string, threadId: string): Promise<unknown> => {
    const name = nameOf(SYNCED_PREFIX, key, threadId);
    return (await chrome.storage.local.get(name))[name];
  },
  setSynced: async (key: string, threadId: string, signature: string): Promise<void> => {
    await chrome.storage.local.set({ [nameOf(SYNCED_PREFIX, key, threadId)]: signature });
  },
  /** An approval no record describes, still to be marked on its thread. */
  markActed: async (key: string, threadId: string): Promise<void> => {
    await chrome.storage.local.set({ [nameOf(ACTED_PREFIX, key, threadId)]: true });
  },
  listActed: async (key: string): Promise<string[]> => {
    const prefix = nameOf(ACTED_PREFIX, key, '');
    return (await keysStarting(prefix)).map(name => name.slice(prefix.length));
  },
  clearActed: async (key: string, threadId: string): Promise<void> => {
    await chrome.storage.local.remove(nameOf(ACTED_PREFIX, key, threadId));
  },
  /** A chat the service was asked to delete, with the time of it. */
  markDeleting: async (key: string, threadId: string): Promise<void> => {
    await chrome.storage.local.set({ [nameOf(DELETING_PREFIX, key, threadId)]: Date.now() });
  },
  getDeleting: async (key: string, threadId: string): Promise<unknown> => {
    const name = nameOf(DELETING_PREFIX, key, threadId);
    return (await chrome.storage.local.get(name))[name];
  },
  listDeleting: async (key: string): Promise<[threadId: string, since: number][]> => {
    const prefix = nameOf(DELETING_PREFIX, key, '');
    const names = await keysStarting(prefix);
    if (names.length === 0) return [];
    const values = await chrome.storage.local.get(names);
    return names.map(name => [name.slice(prefix.length), Number(values[name]) || 0]);
  },
  clearDeleting: async (key: string, threadId: string): Promise<void> => {
    await chrome.storage.local.remove(nameOf(DELETING_PREFIX, key, threadId));
  },
  /** A chat that is gone, whose records are still to be unlinked. */
  markGone: async (key: string, threadId: string): Promise<void> => {
    await chrome.storage.local.set({ [nameOf(GONE_PREFIX, key, threadId)]: true });
  },
  listGone: async (key: string): Promise<string[]> => {
    const prefix = nameOf(GONE_PREFIX, key, '');
    return (await keysStarting(prefix)).map(name => name.slice(prefix.length));
  },
  clearGone: async (key: string, threadId: string): Promise<void> => {
    await chrome.storage.local.remove(nameOf(GONE_PREFIX, key, threadId));
  },
  /** Calls `listener` when something is newly marked. */
  watchMarked: (listener: () => void): (() => void) => {
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string): void => {
      const marked = Object.entries(changes).some(([name, { newValue }]) =>
        (name.startsWith(ACTED_PREFIX) || name.startsWith(GONE_PREFIX)) && newValue !== undefined);
      if (area === 'local' && marked) listener();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  },
  forget: async (key: string, threadId: string): Promise<void> => {
    await chrome.storage.local.remove([nameOf(SYNCED_PREFIX, key, threadId), nameOf(ACTED_PREFIX, key, threadId)]);
  },
  clear: async (): Promise<void> => {
    const names = await keysStarting(SYNCED_PREFIX, ACTED_PREFIX, GONE_PREFIX, DELETING_PREFIX);
    if (names.length > 0) await chrome.storage.local.remove(names);
  },
};
