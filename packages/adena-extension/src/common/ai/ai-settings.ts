export const AI_LABS_STORAGE_KEY = 'ADENA_LABS_AI_ENABLED';
export const AI_MODE_STORAGE_KEY = 'ADENA_AI_MODE';

export interface AiSettings {
  labsEnabled: boolean;
  aiMode: boolean;
}

export const DEFAULT_AI_SETTINGS: AiSettings = { labsEnabled: false, aiMode: false };

const KEYS = [AI_LABS_STORAGE_KEY, AI_MODE_STORAGE_KEY];

export const getAiSettings = async (): Promise<AiSettings> => {
  const values = await chrome.storage.local.get(KEYS);
  const labsEnabled = values[AI_LABS_STORAGE_KEY] === true;
  return { labsEnabled, aiMode: labsEnabled && values[AI_MODE_STORAGE_KEY] === true };
};

/** Turning the beta off also leaves AI mode, so turning it on again starts in the wallet. */
export const setAiLabsEnabled = async (enabled: boolean): Promise<void> => {
  await chrome.storage.local.set({ [AI_LABS_STORAGE_KEY]: enabled, [AI_MODE_STORAGE_KEY]: false });
};

export const setAiMode = async (enabled: boolean): Promise<void> => {
  await chrome.storage.local.set({ [AI_MODE_STORAGE_KEY]: enabled });
};

/** Calls `listener` when any window changes a setting. */
export const watchAiSettings = (listener: () => void): (() => void) => {
  const onChanged = (changes: Record<string, unknown>, area: string): void => {
    if (area === 'local' && KEYS.some(key => key in changes)) listener();
  };
  chrome.storage.onChanged.addListener(onChanged);
  return () => chrome.storage.onChanged.removeListener(onChanged);
};
