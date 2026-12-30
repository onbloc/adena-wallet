import { runExclusive } from '@common/utils/web-lock';

import { threadSyncStore } from './thread-sync-store';

const LAST_CHAT_PREFIX = 'ADENA_AI_LAST_CHAT:';
const RUN_PREFIX = 'ADENA_AI_RUN:';

/** Kept per account and network. Holds ids only, never message text. */
export interface AiLastChatStore {
  getThread(key: string): Promise<string | null>;
  setThread(key: string, threadId: string): Promise<void>;
  /** The run of a chat whose answer may still be coming. */
  getRun(key: string, threadId: string): Promise<string | null>;
  setRun(key: string, threadId: string, runId: string): Promise<void>;
  /** Drops the run once it is over, unless a newer one of the chat was stored meanwhile. */
  clearRun(key: string, threadId: string, runId: string): Promise<void>;
  /** Drops everything kept for a chat that is gone. */
  forget(key: string, threadId: string): Promise<void>;
}

const read = async (name: string): Promise<string | null> => {
  const value = (await chrome.storage.local.get(name))[name];
  return typeof value === 'string' && value ? value : null;
};

const runName = (key: string, threadId: string): string => `${RUN_PREFIX}${key}:${threadId}`;

export const aiLastChatStore: AiLastChatStore = {
  getThread: key => read(LAST_CHAT_PREFIX + key),
  setThread: async (key, threadId) => {
    await chrome.storage.local.set({ [LAST_CHAT_PREFIX + key]: threadId });
  },
  getRun: (key, threadId) => read(runName(key, threadId)),
  setRun: (key, threadId, runId) => {
    const name = runName(key, threadId);
    return runExclusive(name, () => chrome.storage.local.set({ [name]: runId }));
  },
  clearRun: (key, threadId, runId) => {
    const name = runName(key, threadId);
    return runExclusive(name, async () => {
      if ((await read(name)) === runId) await chrome.storage.local.remove(name);
    });
  },
  forget: async (key, threadId) => {
    await chrome.storage.local.remove(runName(key, threadId));
    await threadSyncStore.forget(key, threadId);
    if ((await read(LAST_CHAT_PREFIX + key)) === threadId) {
      await chrome.storage.local.remove(LAST_CHAT_PREFIX + key);
    }
  },
};

export const clearAiLastChats = async (): Promise<void> => {
  const keys = Object.keys(await chrome.storage.local.get(null))
    .filter(key => key.startsWith(LAST_CHAT_PREFIX) || key.startsWith(RUN_PREFIX));
  if (keys.length > 0) await chrome.storage.local.remove(keys);
};
