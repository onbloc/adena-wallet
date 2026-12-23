import type { TransactionMessage } from '@adena-wallet/ai-sdk';

/**
 * - reviewing: an approval is open.
 * - rejected: ended before anything was sent; the proposal can be opened again.
 * - submitted: about to be broadcast or waiting for its block.
 * - unknown: sent, but its result was not found.
 */
export type AiActivityState = 'reviewing' | 'rejected' | 'submitted' | 'confirmed' | 'failed' | 'unknown';

/** What a message does, without its arguments. */
export type AiActivityItem
  = { kind: 'send'; to: string; amount: string }
    | { kind: 'call'; realm: string; func: string; amount: string };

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
  messages.map(({ type, value }) =>
    type === '/bank.MsgSend'
      ? { kind: 'send', to: value.to_address, amount: value.amount }
      : { kind: 'call', realm: value.pkg_path, func: value.func, amount: value.send });

export const AI_ACTIVITY_STORAGE_KEY = 'ADENA_AI_ACTIVITY';

export const aiActivityId = ({ chainId, owner }: AiActivityOwner, proposalId: string): string =>
  [chainId, owner, proposalId].join('|');

export const readAiActivities = async <Activity extends AiActivity>(): Promise<Activity[]> => {
  const value = (await chrome.storage.local.get(AI_ACTIVITY_STORAGE_KEY))[AI_ACTIVITY_STORAGE_KEY];
  return Array.isArray(value) ? value as Activity[] : [];
};

/** Popup windows of AI approvals that have not ended. Unlike worker memory, this survives a restart. */
export const readAiApprovalWindows = async (): Promise<number[]> =>
  (await readAiActivities<AiActivity & { windowId?: number }>())
    .filter(({ state }) => state === 'reviewing' || state === 'submitted')
    .flatMap(({ windowId }) => windowId ?? []);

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

export const clearAiActivities = (): Promise<void> => chrome.storage.local.remove(AI_ACTIVITY_STORAGE_KEY);
