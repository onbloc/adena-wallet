import { DappMetadata, DappResponse } from '../domain/dapp';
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

// An answer the wallet computed but has not yet handed to the relay; resent without redoing the action.
export interface RelayOutboxEntry {
  topic: string;
  response: DappResponse;
  createdAt: number;
  // Set for a request refused on arrival (invalid, or the queue was full); evicted first when the outbox is full.
  refused?: boolean;
}

interface RelayDocument {
  // Relay client id (64 hex), kept per install so the relay never echoes our own messages.
  clientId?: string;
  sessions?: RelaySession[];
  outbox?: RelayOutboxEntry[];
}

export interface RelaySessionRepository {
  getClientId(): string | undefined;
  setClientId(clientId: string): void;
  getSessions(): RelaySession[];
  saveSessions(sessions: RelaySession[]): void;
  getOutbox(): RelayOutboxEntry[];
  saveOutbox(outbox: RelayOutboxEntry[]): void;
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

  getOutbox(): RelayOutboxEntry[] {
    return this.read().outbox ?? [];
  }

  saveOutbox(outbox: RelayOutboxEntry[]): void {
    writeJson(this.store, StorageKey.RELAY, { ...this.read(), outbox });
  }

  private read(): RelayDocument {
    return readJson<RelayDocument>(this.store, StorageKey.RELAY) ?? {};
  }
}

export class MemoryRelaySessionRepository implements RelaySessionRepository {
  private clientId: string | undefined;
  private sessions: RelaySession[] = [];
  private outbox: RelayOutboxEntry[] = [];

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

  getOutbox(): RelayOutboxEntry[] {
    return this.outbox;
  }

  saveOutbox(outbox: RelayOutboxEntry[]): void {
    this.outbox = outbox;
  }
}
