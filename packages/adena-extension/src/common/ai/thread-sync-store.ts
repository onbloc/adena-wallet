// What this device still has to write on threads, kept per account. Holds ids and states only.
const SYNCED_PREFIX = 'ADENA_AI_SYNCED:';
const ACTED_PREFIX = 'ADENA_AI_ACTED:';
const GONE_PREFIX = 'ADENA_AI_GONE:';
const DELETING_PREFIX = 'ADENA_AI_DELETING:';

const nameOf = (prefix: string, key: string, threadId: string): string => `${prefix}${key}:${threadId}`;

const keysStarting = async (...prefixes: string[]): Promise<string[]> =>
  Object.keys(await chrome.storage.local.get(null))
    .filter(name => prefixes.some(prefix => name.startsWith(prefix)));

const watchWritten = (prefixes: string[], listener: () => void): (() => void) => {
  const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string): void => {
    const written = Object.entries(changes).some(([name, { newValue }]) =>
      prefixes.some(prefix => name.startsWith(prefix)) && newValue !== undefined);
    if (area === 'local' && written) listener();
  };
  chrome.storage.onChanged.addListener(onChanged);
  return () => chrome.storage.onChanged.removeListener(onChanged);
};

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
  /**
   * A chat the service was asked to delete, with the time of it. One note for each try, so
   * whoever settles one cannot drop another's. Returns its name.
   */
  markDeleting: async (key: string, threadId: string): Promise<string> => {
    const note = `${nameOf(DELETING_PREFIX, key, threadId)}:${crypto.randomUUID()}`;
    await chrome.storage.local.set({ [note]: Date.now() });
    return note;
  },
  listDeleting: async (key: string): Promise<{ threadId: string; since: number; note: string }[]> => {
    const prefix = nameOf(DELETING_PREFIX, key, '');
    const notes = await keysStarting(prefix);
    if (notes.length === 0) return [];
    const values = await chrome.storage.local.get(notes);
    return notes.map(note => ({
      threadId: note.slice(prefix.length, note.lastIndexOf(':')),
      since: Number(values[note]) || 0,
      note,
    }));
  },
  clearDeleting: async (...notes: string[]): Promise<void> => {
    await chrome.storage.local.remove(notes);
  },
  /** For a chat that is gone, where no try is left to settle. */
  clearDeletingAll: async (key: string, threadId: string): Promise<void> => {
    const notes = await keysStarting(nameOf(DELETING_PREFIX, key, `${threadId}:`));
    if (notes.length > 0) await chrome.storage.local.remove(notes);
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
  watchMarked: (listener: () => void): (() => void) => watchWritten([ACTED_PREFIX, GONE_PREFIX], listener),
  /** Calls `listener` when a deletion is noted, whose answer may never come. */
  watchDeleting: (listener: () => void): (() => void) => watchWritten([DELETING_PREFIX], listener),
  forget: async (key: string, threadId: string): Promise<void> => {
    await chrome.storage.local.remove([nameOf(SYNCED_PREFIX, key, threadId), nameOf(ACTED_PREFIX, key, threadId)]);
  },
  clear: async (): Promise<void> => {
    const names = await keysStarting(SYNCED_PREFIX, ACTED_PREFIX, GONE_PREFIX, DELETING_PREFIX);
    if (names.length > 0) await chrome.storage.local.remove(names);
  },
};
