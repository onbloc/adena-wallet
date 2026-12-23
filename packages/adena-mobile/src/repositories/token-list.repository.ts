import { ManagedToken, TokenSource } from '../domain/token';
import { StorageKey } from '../migration/storage-keys';
import { KeyValueStore, readJson, writeJson } from '../storage/key-value-store';
import { stripTokenSequence } from './chain/gno/gno-token-key';

type TokenListDocument = Record<string, ManagedToken[]>;

const listKey = (accountId: string, networkId: string): string => `${accountId}:${networkId}`;

// Discovered tokens may be saved under an id that still ends in its sequence; custom ids are registry keys already.
const canonicalId = (token: ManagedToken): string =>
  token.source === TokenSource.DISCOVERED ? stripTokenSequence(token.id) : token.id;

// Two entries of one token: the one the user added wins, else hiding wins, as discovery alone makes a token visible.
const mergeEntries = (first: ManagedToken, second: ManagedToken): ManagedToken => {
  if (first.source !== second.source) {
    return second.source === TokenSource.CUSTOM ? second : first;
  }

  return { ...first, visible: first.visible && second.visible };
};

const withCanonicalIds = (tokens: ManagedToken[]): ManagedToken[] => {
  const byId = new Map<string, ManagedToken>();

  tokens.forEach((token) => {
    const id = canonicalId(token);
    const entry = id === token.id ? token : { ...token, id };
    const existing = byId.get(id);

    byId.set(id, existing ? mergeEntries(existing, entry) : entry);
  });

  return [...byId.values()];
};

// The user's token list per account and network (visibility, custom additions).
export interface TokenListRepository {
  get(accountId: string, networkId: string): ManagedToken[] | undefined;
  save(accountId: string, networkId: string, tokens: ManagedToken[]): void;
  removeAccount(accountId: string): void;
  clear(): void;
}

export class StorageTokenListRepository implements TokenListRepository {
  constructor(private readonly store: KeyValueStore) {}

  private read(): TokenListDocument {
    return readJson<TokenListDocument>(this.store, StorageKey.TOKEN_LISTS) ?? {};
  }

  get(accountId: string, networkId: string): ManagedToken[] | undefined {
    const stored = this.read()[listKey(accountId, networkId)];

    return stored && withCanonicalIds(stored);
  }

  save(accountId: string, networkId: string, tokens: ManagedToken[]): void {
    writeJson(this.store, StorageKey.TOKEN_LISTS, { ...this.read(), [listKey(accountId, networkId)]: tokens });
  }

  removeAccount(accountId: string): void {
    const next = Object.fromEntries(Object.entries(this.read()).filter(([key]) => !key.startsWith(`${accountId}:`)));

    writeJson(this.store, StorageKey.TOKEN_LISTS, next);
  }

  clear(): void {
    this.store.remove(StorageKey.TOKEN_LISTS);
  }
}
