import { StorageKey } from '../migration/storage-keys';
import { KeyValueStore, readJson, writeJson } from '../storage/key-value-store';
import { stripTokenSequence } from './chain/gno/gno-token-key';

export interface Favorites {
  // Token ids.
  tokens: string[];
  // NFT collection ids.
  collections: string[];
}

const EMPTY: Favorites = { tokens: [], collections: [] };

// Tokens may be starred under an id that still ends in its sequence.
const canonicalIds = (ids: string[]): string[] => [...new Set(ids.map(stripTokenSequence))];

type Document = Record<string, Favorites>;

// Starred tokens and NFT collections, per network and shared by every account of the wallet.
export interface FavoriteRepository {
  get(networkId: string): Favorites;
  save(networkId: string, favorites: Favorites): void;
}

export class StorageFavoriteRepository implements FavoriteRepository {
  constructor(private readonly store: KeyValueStore) {}

  private read(): Document {
    return readJson<Document>(this.store, StorageKey.FAVORITES) ?? {};
  }

  get(networkId: string): Favorites {
    const stored = this.read()[networkId];

    return {
      tokens: Array.isArray(stored?.tokens) ? canonicalIds(stored.tokens) : EMPTY.tokens,
      collections: Array.isArray(stored?.collections) ? stored.collections : EMPTY.collections,
    };
  }

  save(networkId: string, favorites: Favorites): void {
    writeJson(this.store, StorageKey.FAVORITES, { ...this.read(), [networkId]: favorites });
  }
}
