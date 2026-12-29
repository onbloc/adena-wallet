import { hasDataConsent } from './firefox-data-consent';

export const AI_LABS_STORAGE_KEY = 'ADENA_LABS_AI_ENABLED';
export const AI_MODE_STORAGE_KEY = 'ADENA_AI_MODE';
export const AI_CONSENT_STORAGE_KEY = 'ADENA_AI_CONSENTS';

export interface AiSettings {
  labsEnabled: boolean;
  aiMode: boolean;
  /** Addresses whose data may be sent to the AI service. */
  consents: string[];
}

/** Used until the stored settings are read, and when they cannot be. */
export const DEFAULT_AI_SETTINGS: AiSettings = { labsEnabled: false, aiMode: false, consents: [] };

const KEYS = [AI_LABS_STORAGE_KEY, AI_MODE_STORAGE_KEY, AI_CONSENT_STORAGE_KEY];

export const getAiSettings = async (): Promise<AiSettings> => {
  const values = await chrome.storage.local.get(KEYS);
  // On unless it was turned off.
  const labsEnabled = values[AI_LABS_STORAGE_KEY] !== false;
  const consents = values[AI_CONSENT_STORAGE_KEY];
  return {
    labsEnabled,
    aiMode: labsEnabled && values[AI_MODE_STORAGE_KEY] === true,
    consents: labsEnabled && Array.isArray(consents)
      ? consents.filter((address): address is string => typeof address === 'string')
      : [],
  };
};

/**
 * Whether the AI is on, `owner` agreed to it and the browser still lets data leave.
 * Rejects when that cannot be read, which is not a yes.
 */
export const isAiAllowed = async (owner: unknown): Promise<boolean> => {
  const { labsEnabled, consents } = await getAiSettings();
  if (!labsEnabled || !consents.some(address => address === owner)) return false;
  // Null is a browser without such a consent.
  return (await hasDataConsent()) !== false;
};

/** Either way starts over: in the wallet, and asking for consent again. */
export const setAiLabsEnabled = async (enabled: boolean): Promise<void> => {
  await chrome.storage.local.set({
    [AI_LABS_STORAGE_KEY]: enabled,
    [AI_MODE_STORAGE_KEY]: false,
    [AI_CONSENT_STORAGE_KEY]: [],
  });
};

/** Back to a new install, for a wallet reset. */
export const clearAiSettings = (): Promise<void> => chrome.storage.local.remove(KEYS);

export const addAiConsent = async (address: string): Promise<void> => {
  const { labsEnabled, consents } = await getAiSettings();
  if (!labsEnabled) return;
  await chrome.storage.local.set({ [AI_CONSENT_STORAGE_KEY]: [...new Set([...consents, address])] });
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
