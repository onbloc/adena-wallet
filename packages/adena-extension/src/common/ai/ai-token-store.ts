import type { StoredToken, TokenStore } from '@adena-wallet/ai-sdk';
import { runExclusive } from '@common/utils/web-lock';

import { getAiSettings } from './ai-settings';

const TOKEN_PREFIX = 'ADENA_AI_TOKEN:';
// Set while the wallet is unlocked; see WalletRepository.
const PASSWORD_KEY = 'ENCRYPTED_PASSWORD';

const isStoredToken = (value: unknown): value is StoredToken => {
  const token = value as StoredToken | undefined;
  return typeof token?.accessToken === 'string' && typeof token.expiresAt === 'number';
};

/** Whether the wallet is unlocked, for every window. */
export const isWalletUnlocked = async (): Promise<boolean> =>
  Boolean((await chrome.storage.session.get(PASSWORD_KEY))[PASSWORD_KEY]);

// The key is an `identityKey`, which holds the owner second.
const ownerOf = (key: string): string => key.split('|')[1];

/** AI settings first, wallet last. */
const mayKeepToken = async (key: string): Promise<boolean> => {
  const owner = ownerOf(key);
  const { labsEnabled, consents } = await getAiSettings();
  return labsEnabled && consents.includes(owner) && isWalletUnlocked();
};

/** Login tokens live in session storage only: never on disk, gone on lock. */
export const aiTokenStore: TokenStore = {
  get: async (key) => {
    const value = (await chrome.storage.session.get(TOKEN_PREFIX + key))[TOKEN_PREFIX + key];
    return isStoredToken(value) ? value : null;
  },
  set: async (key, token) => {
    if (!(await mayKeepToken(key))) return;
    await chrome.storage.session.set({ [TOKEN_PREFIX + key]: token });
    // A lock or AI off can clear the tokens before this write lands. Both say so before clearing.
    if (!(await mayKeepToken(key).catch(() => false))) await chrome.storage.session.remove(TOKEN_PREFIX + key);
  },
  delete: async (key) => {
    await chrome.storage.session.remove(TOKEN_PREFIX + key);
  },
  // Every extension page has its own client of this store, so the lock spans the pages.
  exclusive: (key, task) => runExclusive(TOKEN_PREFIX + key, task),
};

export interface OwnedTokenStore extends TokenStore {
  /** The owner of a token that was read or stored here. */
  ownerOfToken(token: string): string | undefined;
  forgetOwners(): void;
}

/** Remembers whose each token is, so that a request with one can be checked before it leaves. */
export const withTokenOwners = (store: TokenStore): OwnedTokenStore => {
  const owners = new Map<string, string>();
  return {
    ...store,
    get: async (key): Promise<StoredToken | null> => {
      const token = await store.get(key);
      if (token) owners.set(token.accessToken, ownerOf(key));
      return token;
    },
    set: async (key, token): Promise<void> => {
      // The login goes on with a token that the store refuses to keep.
      owners.set(token.accessToken, ownerOf(key));
      await store.set(key, token);
    },
    // Not on `delete`: another request can still hold the token, and needs its 401 to sign in again.
    ownerOfToken: token => owners.get(token),
    forgetOwners: () => owners.clear(),
  };
};

const readTokenKeys = async (): Promise<string[]> =>
  Object.keys(await chrome.storage.session.get(null)).filter(key => key.startsWith(TOKEN_PREFIX));

export const clearAiTokens = async (): Promise<void> => {
  const keys = await readTokenKeys();
  if (keys.length > 0) await chrome.storage.session.remove(keys);
};

/** For addresses that lost their consent, such as that of a removed account. */
export const clearAiTokensWithoutConsent = async (): Promise<void> => {
  // Tokens first: one stored after that has a consent the read below sees.
  const keys = await readTokenKeys();
  if (keys.length === 0) return;
  const { consents } = await getAiSettings();
  const dropped = keys.filter(key => !consents.includes(ownerOf(key.slice(TOKEN_PREFIX.length))));
  if (dropped.length > 0) await chrome.storage.session.remove(dropped);
};

export const watchWalletLock = (listener: (locked: boolean) => void): (() => void) => {
  const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string): void => {
    if (area === 'session' && PASSWORD_KEY in changes) listener(!changes[PASSWORD_KEY].newValue);
  };
  chrome.storage.onChanged.addListener(onChanged);
  return () => chrome.storage.onChanged.removeListener(onChanged);
};
