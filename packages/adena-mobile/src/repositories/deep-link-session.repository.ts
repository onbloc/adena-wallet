import { StorageKey } from '../migration/storage-keys';
import { KeyValueStore, readJson, writeJson } from '../storage/key-value-store';

// Made on a deep link connect; later requests prove they come from that dApp with a MAC under its key.
export interface DeepLinkSession {
  id: string;
  // base64url session key; the MMKV store is encrypted with a keychain key.
  key: string;
  origin: string;
  callerPackage?: string;
  accountId: string;
  createdAt: number;
}

export interface DeepLinkSessionRepository {
  getAll(): DeepLinkSession[];
  saveAll(sessions: DeepLinkSession[]): void;
}

// Read from storage every time: the main app and each inject sheet share it.
export class StorageDeepLinkSessionRepository implements DeepLinkSessionRepository {
  constructor(private readonly store: KeyValueStore) {}

  getAll(): DeepLinkSession[] {
    return readJson<DeepLinkSession[]>(this.store, StorageKey.DEEP_LINK_SESSIONS) ?? [];
  }

  saveAll(sessions: DeepLinkSession[]): void {
    writeJson(this.store, StorageKey.DEEP_LINK_SESSIONS, sessions);
  }
}

export class MemoryDeepLinkSessionRepository implements DeepLinkSessionRepository {
  private sessions: DeepLinkSession[] = [];

  getAll(): DeepLinkSession[] {
    return this.sessions;
  }

  saveAll(sessions: DeepLinkSession[]): void {
    this.sessions = sessions;
  }
}
