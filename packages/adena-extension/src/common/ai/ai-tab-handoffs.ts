// Apart from `ai-tab`, so that a wallet reset does not load what reading a draft needs.
export const HANDOFF_PREFIX = 'ADENA_AI_TAB_HANDOFF:';

export const removeAiTabHandoffs = async (matches: (value: unknown) => boolean): Promise<void> => {
  const keys = Object.entries(await chrome.storage.session.get(null))
    .filter(([key, value]) => key.startsWith(HANDOFF_PREFIX) && matches(value))
    .map(([key]) => key);
  if (keys.length > 0) await chrome.storage.session.remove(keys);
};

export const clearAiTabHandoffs = (): Promise<void> => removeAiTabHandoffs(() => true);
