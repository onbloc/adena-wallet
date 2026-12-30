import type { TransactionMessage } from '@adena-wallet/ai-sdk';

import { transferRecipient } from './signed-calls';

/**
 * - reviewing: a chat signs it right now.
 * - rejected: ended before anything was sent; the proposal can be signed again.
 * - submitted: about to be broadcast or waiting for its block.
 * - unknown: sent, but its result was not found.
 */
export type AiActivityState = 'reviewing' | 'rejected' | 'submitted' | 'confirmed' | 'failed' | 'unknown';

/** What a message does; of its arguments only who a token transfer call names. */
export type AiActivityItem
  = { kind: 'send'; to: string; amount: string }
    | { kind: 'call'; realm: string; func: string; amount: string; to?: string };

export interface AiActivity {
  /** `aiActivityId` of the proposal: one proposal has one record. */
  id: string;
  proposalId: string;
  chainId: string;
  owner: string;
  state: AiActivityState;
  items: AiActivityItem[];
  /** Unix time in milliseconds. */
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
  /** Hex, set right before the broadcast. */
  hash?: string;
  /** The chat it was opened from. Without one its outcome is not reported. */
  threadId?: string;
  /** The state the AI service was told. */
  reported?: AiActivityState;
}

export interface AiActivityOwner {
  chainId: string;
  owner: string;
}

/** Where the screens read activity from; a service can replace the device records. */
export interface AiActivitySource {
  /** Newest first. */
  list(owner: AiActivityOwner): Promise<AiActivity[]>;
  watch(listener: () => void): () => void;
}

export const toActivityItems = (messages: readonly TransactionMessage[]): AiActivityItem[] =>
  messages.map((message) => {
    if (message.type === '/bank.MsgSend') {
      return { kind: 'send', to: message.value.to_address, amount: message.value.amount };
    }
    const { pkg_path, func, send, args } = message.value;
    // A transfer of nothing is not a send.
    const to = /^[1-9]\d*$/.test(args?.[1] ?? '') ? transferRecipient(message) : null;
    return { kind: 'call', realm: pkg_path, func, amount: send, ...(to ? { to } : {}) };
  });

export const AI_ACTIVITY_STORAGE_KEY = 'ADENA_AI_ACTIVITY';
/** Chats that are gone, by `aiChatId`. No record is linked to one of them again. */
export const AI_UNLINKED_CHATS_STORAGE_KEY = 'ADENA_AI_UNLINKED_CHATS';

export const aiActivityId = ({ chainId, owner }: AiActivityOwner, proposalId: string): string =>
  [chainId, owner, proposalId].join('|');

export const aiChatId = ({ chainId, owner }: AiActivityOwner, threadId: string): string =>
  [chainId, owner, threadId].join('|');

export const readUnlinkedChats = async (): Promise<string[]> => {
  const value = (await chrome.storage.local.get(AI_UNLINKED_CHATS_STORAGE_KEY))[AI_UNLINKED_CHATS_STORAGE_KEY];
  return Array.isArray(value) ? value as string[] : [];
};

export const readAiActivities = async <Activity extends AiActivity>(): Promise<Activity[]> => {
  const value = (await chrome.storage.local.get(AI_ACTIVITY_STORAGE_KEY))[AI_ACTIVITY_STORAGE_KEY];
  return Array.isArray(value) ? value as Activity[] : [];
};

/** Records the background keeps on this device. Only the background writes them. */
export const deviceActivitySource: AiActivitySource = {
  list: async ({ chainId, owner }) =>
    (await readAiActivities())
      .filter(activity => activity.chainId === chainId && activity.owner === owner)
      .sort((a, b) => b.createdAt - a.createdAt),
  watch: (listener) => {
    const onChanged = (changes: Record<string, unknown>, area: string): void => {
      if (area === 'local' && AI_ACTIVITY_STORAGE_KEY in changes) listener();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  },
};

export const clearAiActivities = (): Promise<void> =>
  chrome.storage.local.remove([AI_ACTIVITY_STORAGE_KEY, AI_UNLINKED_CHATS_STORAGE_KEY]);
