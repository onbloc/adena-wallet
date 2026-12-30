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
const LOCK = 'adena-ai-consents';

let queue: Promise<unknown> = Promise.resolve();

/** One writer of the consents at a time, across every window. */
const withLock = <T>(task: () => Promise<T>): Promise<T> => {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  const run = queue.then(() => (locks ? locks.request(LOCK, task) : task())) as Promise<T>;
  queue = run.catch(() => undefined);
  return run;
};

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

/** Whether the AI features are on, for any account. An unreadable data consent is not a withdrawn one. */
export const isAiEnabled = async (): Promise<boolean> =>
  (await getAiSettings()).labsEnabled && (await hasDataConsent().catch(() => null)) !== false;

/** Either way starts over: in the wallet, and asking for consent again. */
export const setAiLabsEnabled = (enabled: boolean): Promise<void> =>
  withLock(() => chrome.storage.local.set({
    [AI_LABS_STORAGE_KEY]: enabled,
    [AI_MODE_STORAGE_KEY]: false,
    [AI_CONSENT_STORAGE_KEY]: [],
  }));

/** Back to a new install, for a wallet reset. */
export const clearAiSettings = (): Promise<void> => withLock(() => chrome.storage.local.remove(KEYS));

export const addAiConsent = (address: string): Promise<void> =>
  withLock(async () => {
    const { labsEnabled, consents } = await getAiSettings();
    if (!labsEnabled) return;
    await chrome.storage.local.set({ [AI_CONSENT_STORAGE_KEY]: [...new Set([...consents, address])] });
  });

/** Drops the consents of all other addresses. `addresses` is read only when there is a consent. */
export const keepAiConsents = (addresses: () => Promise<readonly string[]>): Promise<void> =>
  withLock(async () => {
    const stored = (await chrome.storage.local.get(AI_CONSENT_STORAGE_KEY))[AI_CONSENT_STORAGE_KEY];
    if (!Array.isArray(stored) || stored.length === 0) return;
    const kept = await addresses();
    const next = stored.filter(item => kept.includes(item));
    if (next.length < stored.length) await chrome.storage.local.set({ [AI_CONSENT_STORAGE_KEY]: next });
  });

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
