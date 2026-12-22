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
  // Deadline of the request it answers (ms); the relay keeps the answer through it.
  expiresAt?: number;
  // Set for a request refused on arrival (invalid, or the queue was full); evicted first when the outbox is full.
  refused?: boolean;
  // Content of the answered request, to tell a reused id apart; absent on refusals.
  digest?: string;
}

interface RelayDocument {
  // Relay client id (64 hex), kept per install so the relay never echoes our own messages.
  clientId?: string;
  // Relay the sessions and outbox belong to; they are unusable on any other relay.
  relayUrl?: string;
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

// Sessions and pending answers stay bound to the relay they were made on: after a build switches relays
// (e.g. a QA install updated to RC) they are dropped and the dApp pairs again on the new relay.
export class StorageRelaySessionRepository implements RelaySessionRepository {
  constructor(private readonly store: KeyValueStore, private readonly relayUrl: string) {}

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
    const stored = readJson<RelayDocument>(this.store, StorageKey.RELAY) ?? {};

    return stored.relayUrl === this.relayUrl ? stored : { clientId: stored.clientId, relayUrl: this.relayUrl };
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
