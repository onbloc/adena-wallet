import { watchDataConsentRemoved } from './firefox-data-consent';
import { withTimeout } from './with-timeout';

/** For all the reads before one request. */
const LAST_CHECK_TIMEOUT_MS = 5_000;
const MAX_LAST_READS = 3;

/**
 * Whether every read still says yes. A change of storage or of the Firefox consent meanwhile reads them all again.
 * The one that matters most goes last, as nothing is awaited after it.
 */
export const stillHolds = async (reads: (() => Promise<boolean>)[]): Promise<boolean> => {
  const deadline = Date.now() + LAST_CHECK_TIMEOUT_MS;
  let changed: boolean;
  const onChanged = (): void => {
    changed = true;
  };
  chrome.storage.onChanged.addListener(onChanged);
  const unwatchConsent = watchDataConsentRemoved(onChanged);
  try {
    for (let attempt = 0; attempt < MAX_LAST_READS; attempt += 1) {
      changed = false;
      for (const read of reads) {
        if (!(await withTimeout(read(), deadline - Date.now()).catch(() => false))) return false;
      }
      if (!changed) return true;
    }
    return false;
  }
  finally {
    chrome.storage.onChanged.removeListener(onChanged);
    unwatchConsent();
  }
};

/** The decision on a view that was left, or null while it was not. It aborts before it settles. */
export type Leaving = () => Promise<unknown> | null;

/** Nothing passes while it is not known whether leaving the view cancels it. */
const holdsOnceDecided = async (holds: () => Promise<boolean>, leaving: Leaving): Promise<boolean> => {
  const decision = leaving();
  if (decision && !(await withTimeout(decision.then(() => true), LAST_CHECK_TIMEOUT_MS).catch(() => false))) return false;
  if (!(await holds())) return false;
  // Left during that read: once that is decided, it reads again.
  return leaving() === decision || holdsOnceDecided(holds, leaving);
};

export interface SendGate {
  /** A request was let through, so it may get into a block. */
  sent: boolean;
  /** Why a request was held back. No other one passes after that. */
  held: 'expired' | 'refused' | null;
  requests: number;
  maySend: () => Promise<boolean>;
  /** Lets nothing through any more, not even a request that is being checked. */
  close: () => void;
}

/** For every request of one broadcast. A cancel counts only until the first one is let through. */
export const sendGate = (
  holds: () => Promise<boolean>,
  { signal, expiresAt, onSending, leaving = () => null }: {
    signal: AbortSignal; expiresAt: number; onSending?: () => void; leaving?: Leaving;
  },
): SendGate => {
  let closed = false;
  const gate: SendGate = {
    sent: false,
    requests: 0,
    held: null,
    maySend: async (): Promise<boolean> => {
      if (closed) return false;
      const allowed = await holdsOnceDecided(holds, leaving);
      if (closed) return false;
      const expired = Date.now() >= expiresAt;
      if (!allowed || expired || (!gate.sent && signal.aborted)) {
        gate.held = expired ? 'expired' : 'refused';
        closed = true;
        return false;
      }
      if (!gate.sent) {
        gate.sent = true;
        onSending?.();
      }
      gate.requests += 1;
      return true;
    },
    close: (): void => {
      closed = true;
    },
  };
  return gate;
};
