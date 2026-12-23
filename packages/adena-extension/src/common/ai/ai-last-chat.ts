const LAST_CHAT_PREFIX = 'ADENA_AI_LAST_CHAT:';

/** Kept per account and network. Holds ids only, never message text. */
export interface AiLastChat {
  threadId: string;
  /** Set while its answer may still be running. */
  runId?: string;
}

export interface AiLastChatStore {
  get(key: string): Promise<AiLastChat | null>;
  set(key: string, chat: AiLastChat): Promise<void>;
  delete(key: string): Promise<void>;
}

export const aiLastChatStore: AiLastChatStore = {
  get: async (key) => {
    const value = (await chrome.storage.local.get(LAST_CHAT_PREFIX + key))[LAST_CHAT_PREFIX + key] as
      | AiLastChat
      | undefined;
    if (typeof value?.threadId !== 'string' || !value.threadId) return null;
    return typeof value.runId === 'string' ? { threadId: value.threadId, runId: value.runId } : { threadId: value.threadId };
  },
  set: async (key, chat) => {
    await chrome.storage.local.set({ [LAST_CHAT_PREFIX + key]: chat });
  },
  delete: async (key) => {
    await chrome.storage.local.remove(LAST_CHAT_PREFIX + key);
  },
};

export const clearAiLastChats = async (): Promise<void> => {
  const keys = Object.keys(await chrome.storage.local.get(null)).filter(key => key.startsWith(LAST_CHAT_PREFIX));
  if (keys.length > 0) await chrome.storage.local.remove(keys);
};
