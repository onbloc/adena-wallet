import { create } from 'zustand';

import { Network } from '../domain/network';
import type { ReplacementTarget } from '../services/transaction.service';

export interface PendingBroadcast {
  accountId: string;
  network: Network;
  // `checking` is being polled; `unconfirmed` means polling gave up but the tx may still have committed.
  phase: 'checking' | 'unconfirmed';
  // Identifies one `checking` round; a new one starts on each send or recheck.
  round: number;
  // Set while the last reconcile found these records off chain with their sequence still current, so a
  // replacement pinned to them is safe. A review takes this target, not whatever the journal holds later.
  replacement?: ReplacementTarget;
}

interface PendingBroadcastState {
  // Keyed by `pendingScope`.
  entries: Record<string, PendingBroadcast>;
  set: (scope: string, pending: PendingBroadcast | null) => void;
}

// Per account and chain id, matching PendingBroadcastRepository: networks on the same chain share it.
export const pendingScope = (accountId: string, chainId: string): string => `${accountId}:${chainId}`;

// Polling state shared by every send screen; the persisted PendingBroadcastRepository records are what block sending.
export const usePendingBroadcastStore = create<PendingBroadcastState>(set => ({
  entries: {},
  set: (scope, pending): void => set(({ entries }) => {
    const { [scope]: _removed, ...rest } = entries;

    return { entries: pending ? { ...rest, [scope]: pending } : rest };
  }),
}));
