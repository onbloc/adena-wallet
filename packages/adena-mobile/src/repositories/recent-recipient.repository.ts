import { StorageKey } from '../migration/storage-keys';
import { KeyValueStore, readJson, writeJson } from '../storage/key-value-store';

type Document = Record<string, string[]>;

// Addresses a send was last made to, newest first, per network and shared by every account of the wallet.
export interface RecentRecipientRepository {
  get(networkId: string): string[];
  save(networkId: string, addresses: string[]): void;
}

export class StorageRecentRecipientRepository implements RecentRecipientRepository {
  constructor(private readonly store: KeyValueStore) {}

  private read(): Document {
    const stored = readJson<Document>(this.store, StorageKey.RECENT_RECIPIENTS);

    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  }

  get(networkId: string): string[] {
    const stored = this.read()[networkId];

    return Array.isArray(stored) ? stored.filter(item => typeof item === 'string') : [];
  }

  save(networkId: string, addresses: string[]): void {
    writeJson(this.store, StorageKey.RECENT_RECIPIENTS, { ...this.read(), [networkId]: addresses });
  }
}
