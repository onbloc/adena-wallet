import { DappMetadata } from '../domain/dapp';
import { StorageKey } from '../migration/storage-keys';
import { KeyValueStore, readJson, writeJson } from '../storage/key-value-store';

export interface RelaySession {
  topic: string;
  // Hex session key; the MMKV store is encrypted with a keychain key.
  key: string;
  origin: string;
  dapp: DappMetadata;
  accountId: string;
  createdAt: number;
  expiresAt: number;
}

interface RelayDocument {
  // Relay client id (64 hex), kept per install so the relay never echoes our own messages.
  clientId?: string;
  sessions?: RelaySession[];
}

export interface RelaySessionRepository {
  getClientId(): string | undefined;
  setClientId(clientId: string): void;
  getSessions(): RelaySession[];
  saveSessions(sessions: RelaySession[]): void;
}

export class StorageRelaySessionRepository implements RelaySessionRepository {
  constructor(private readonly store: KeyValueStore) {}

  getClientId(): string | undefined {
    return this.read().clientId;
  }

  setClientId(clientId: string): void {
    writeJson(this.store, StorageKey.RELAY, { ...this.read(), clientId });
  }

  getSessions(): RelaySession[] {
    return this.read().sessions ?? [];
  }

  saveSessions(sessions: RelaySession[]): void {
    writeJson(this.store, StorageKey.RELAY, { ...this.read(), sessions });
  }

  private read(): RelayDocument {
    return readJson<RelayDocument>(this.store, StorageKey.RELAY) ?? {};
  }
}

export class MemoryRelaySessionRepository implements RelaySessionRepository {
  private clientId: string | undefined;
  private sessions: RelaySession[] = [];

  getClientId(): string | undefined {
    return this.clientId;
  }

  setClientId(clientId: string): void {
    this.clientId = clientId;
  }

  getSessions(): RelaySession[] {
    return this.sessions;
  }

  saveSessions(sessions: RelaySession[]): void {
    this.sessions = sessions;
  }
}
