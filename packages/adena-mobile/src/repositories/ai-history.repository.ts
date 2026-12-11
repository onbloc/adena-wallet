import { AiHistoryConversation } from '../domain/ai-history';
import { AI_HISTORY_KEY_PREFIX } from '../migration/storage-keys';
import { KeyValueStore } from '../storage/key-value-store';

// One history per account and network.
export interface AiChatScope {
  networkId: string;
  accountId: string;
}

// The past conversations of one account and network, newest first.
export interface AiHistoryRepository {
  load(scope: AiChatScope): AiHistoryConversation[];
  save(scope: AiChatScope, conversations: AiHistoryConversation[]): void;
  clear(scope: AiChatScope): void;
  // Drops a removed account's history on every network.
  removeAccount(accountId: string): void;
}

const keyOf = ({ networkId, accountId }: AiChatScope): string => `${AI_HISTORY_KEY_PREFIX}${JSON.stringify([networkId, accountId])}`;

const isConversation = (value: unknown): value is AiHistoryConversation => {
  const record = value as Partial<AiHistoryConversation> | null;

  return typeof record === 'object' && record !== null && typeof record.id === 'string' && typeof record.startedAt === 'string' && Array.isArray(record.turns);
};

export class StorageAiHistoryRepository implements AiHistoryRepository {
  constructor(private readonly store: KeyValueStore) {}

  load(scope: AiChatScope): AiHistoryConversation[] {
    const raw = this.store.getString(keyOf(scope));

    if (raw === undefined) {
      return [];
    }

    try {
      const parsed = JSON.parse(raw) as unknown;

      return Array.isArray(parsed) ? parsed.filter(isConversation) : [];
    }
    catch {
      return [];
    }
  }

  save(scope: AiChatScope, conversations: AiHistoryConversation[]): void {
    this.store.setString(keyOf(scope), JSON.stringify(conversations));
  }

  clear(scope: AiChatScope): void {
    this.store.remove(keyOf(scope));
  }

  removeAccount(accountId: string): void {
    for (const key of this.store.getAllKeys()) {
      if (!key.startsWith(AI_HISTORY_KEY_PREFIX)) {
        continue;
      }

      let scope: unknown;

      try {
        scope = JSON.parse(key.slice(AI_HISTORY_KEY_PREFIX.length)) as unknown;
      }
      catch {
        continue;
      }

      if (Array.isArray(scope) && scope.length === 2 && scope[1] === accountId) {
        this.store.remove(key);
      }
    }
  }
}
