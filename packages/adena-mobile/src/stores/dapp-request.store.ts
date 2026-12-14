import { create } from 'zustand';

import { DappRequest } from '../domain/dapp';

// Requests beyond this are dropped so a misbehaving dApp cannot pile up prompts.
export const MAX_QUEUED_DAPP_REQUESTS = 5;

// A raw deep link, or a request already parsed by another transport (the relay).
export type QueuedDappRequest = string | DappRequest;

export interface ActiveDappRequest {
  // The deep link the request came from; absent for relay requests.
  url?: string;
  request: DappRequest;
}

interface DappRequestState {
  // Requests waiting their turn; only one request is presented at a time.
  queue: QueuedDappRequest[];
  active: ActiveDappRequest | null;
  // Set while signing/broadcasting; the active request must not be replaced or requeued then.
  inFlight: boolean;
  enqueue: (item: QueuedDappRequest) => boolean;
  dequeue: () => QueuedDappRequest | null;
  setActive: (active: ActiveDappRequest | null) => void;
  setInFlight: (inFlight: boolean) => void;
  // Puts an unanswered active request back at the head of the queue (e.g. the wallet locked).
  requeueActive: () => void;
}

// Parsed requests are scoped by their callback too: two relay sessions of one origin may reuse an id.
const sameItem = (a: QueuedDappRequest, b: QueuedDappRequest): boolean => (typeof a === 'string' || typeof b === 'string'
  ? a === b
  : a.callbackOrigin === b.callbackOrigin && a.requestId === b.requestId && a.callbackUrl === b.callbackUrl);

const itemOf = (active: ActiveDappRequest): QueuedDappRequest => active.url ?? active.request;

export const useDappRequestStore = create<DappRequestState>((set, get) => ({
  queue: [],
  active: null,
  inFlight: false,
  enqueue: (item): boolean => {
    const { queue, active } = get();

    if ((active && sameItem(itemOf(active), item)) || queue.some(queued => sameItem(queued, item))) {
      return true;
    }

    if (queue.length >= MAX_QUEUED_DAPP_REQUESTS) {
      return false;
    }

    set({ queue: [...queue, item] });
    return true;
  },
  dequeue: (): QueuedDappRequest | null => {
    const [head, ...rest] = get().queue;

    if (head === undefined) {
      return null;
    }

    set({ queue: rest });
    return head;
  },
  setActive: (active): void => set({ active, inFlight: false }),
  setInFlight: (inFlight): void => set({ inFlight }),
  requeueActive: (): void => {
    const { active, inFlight, queue } = get();

    if (!active || inFlight) {
      return;
    }

    set({ active: null, queue: [itemOf(active), ...queue] });
  },
}));
