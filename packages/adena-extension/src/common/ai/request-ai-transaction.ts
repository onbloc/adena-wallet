import type { TransactionRequest } from '@adena-wallet/ai-sdk';

import { isAiAllowed } from './ai-settings';
import {
  AI_ACTIVITY_REFRESH,
  AI_SEND_PORT,
  AI_TRANSACTION_SUBMIT,
  AiActivityRefreshMessage,
  AiSendPortMessage,
  AiTransactionError,
  AiTransactionReply,
  AiTransactionSubmitMessage,
  TransactionAnswer,
} from './ai-transaction-messages';
import { watchDataConsentRemoved } from './firefox-data-consent';

// Chrome stops an idle worker after 30 seconds.
const PING_INTERVAL_MS = 20_000;
const SUBMIT_TIMEOUT_MS = 10_000;
const SELECTION_TIMEOUT_MS = 5_000;
// After this the background looks for the transaction instead.
export const BROADCAST_TIMEOUT_MS = 60_000;
const MAX_LAST_READS = 3;

export interface SignedAiTransaction {
  hash: string;
  /** Of the signing account. Once it has moved past this, the transaction landed or never will. */
  sequence: number;
  /** Resolves once a block has it. `maySend` is asked right before every request. */
  broadcast: (maySend?: () => Promise<boolean>) => Promise<unknown>;
  release?: () => Promise<void>;
}

export interface AiSendOptions {
  signer: string;
  rpcUrl: string;
  threadId?: string;
  sign: () => Promise<SignedAiTransaction>;
  /** Whether the wallet is unlocked and still has selected what was approved. */
  isStillSelected: () => Promise<boolean>;
  /** Stops the send until the broadcast starts. */
  signal: AbortSignal;
}

export class TimeoutError extends Error {}

export const withTimeout = async <T>(task: Promise<T>, milliseconds: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new TimeoutError('Timed out')), milliseconds);
      }),
    ]);
  }
  finally {
    clearTimeout(timer);
  }
};

/** Does not wait for a device that the user no longer wants to use. */
const signUnlessAborted = async (
  sign: () => Promise<SignedAiTransaction>,
  signal: AbortSignal,
): Promise<SignedAiTransaction> => {
  const signing = sign();
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = (): void => reject(new AiTransactionError('cancelled'));
    if (signal.aborted) onAbort();
    signal.addEventListener('abort', onAbort);
  });
  try {
    return await Promise.race([signing, aborted]);
  }
  catch (error) {
    signing.then(({ release }) => release?.()).catch(() => undefined);
    throw error;
  }
  finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
};

/**
 * Notes any change from now on of what allows the send: the lock, the selection and the AI
 * settings are all in storage, the consent of the browser is not.
 */
const watchPermission = (): { changed: boolean; stop: () => void } => {
  const onChanged = (): void => {
    watch.changed = true;
  };
  const unwatchConsent = watchDataConsentRemoved(onChanged);
  const watch = {
    changed: false,
    stop: (): void => {
      chrome.storage.onChanged.removeListener(onChanged);
      unwatchConsent();
    },
  };
  chrome.storage.onChanged.addListener(onChanged);
  return watch;
};

/** The background's last check. Only its yes allows the broadcast. */
const submit = async (requestKey: string, hash: string): Promise<boolean> => {
  const message: AiTransactionSubmitMessage = { type: AI_TRANSACTION_SUBMIT, requestKey, hash };
  const reply: unknown = await withTimeout(chrome.runtime.sendMessage(message), SUBMIT_TIMEOUT_MS).catch(() => null);
  return (reply as { accepted?: unknown } | null | undefined)?.accepted === true;
};

/**
 * Signs and broadcasts in this page while the background keeps the record.
 * Throws only when nothing was sent; how a sent one ended is in its record.
 */
export const requestAiTransaction = async (
  request: TransactionRequest,
  { signer, rpcUrl, threadId, sign, isStillSelected, signal }: AiSendOptions,
): Promise<{ status: 'started' | 'already_started' }> => {
  const port = chrome.runtime.connect({ name: AI_SEND_PORT });
  let connected = true;
  let notSent: string | undefined;
  const post = (message: AiSendPortMessage): void => {
    if (connected) port.postMessage(message);
  };
  const ping = setInterval(() => post({ type: 'ping' }), PING_INTERVAL_MS);
  try {
    const reply = await new Promise<AiTransactionReply>((resolve) => {
      port.onMessage.addListener(resolve);
      port.onDisconnect.addListener(() => {
        connected = false;
        resolve({ ok: false, reason: 'failed' });
      });
      post({ type: 'request', request, signer, rpcUrl, threadId });
    });
    if (!reply.ok) throw new AiTransactionError(reply.reason);
    if (reply.status === 'already_started') return { status: 'already_started' };

    let answer: TransactionAnswer = { outcome: 'failure', notSent: true };
    let signed: SignedAiTransaction | undefined;
    try {
      signed = await signUnlessAborted(sign, signal);
      const accepted = await submit(reply.requestKey, signed.hash);
      if (signal.aborted) throw new AiTransactionError('cancelled');
      if (!accepted) throw new AiTransactionError('refused');
      // The wallet or the AI settings can change while the yes is on its way. The wallet is read last and
      // nothing is awaited after it. A change reported meanwhile reads both again, within one deadline.
      const deadline = Date.now() + SELECTION_TIMEOUT_MS;
      const permission = watchPermission();
      let maySend = false;
      try {
        for (let attempt = 0; attempt < MAX_LAST_READS && !maySend; attempt++) {
          permission.changed = false;
          const allowed = await withTimeout(isAiAllowed(request.owner), deadline - Date.now()).catch(() => false);
          if (!allowed) break;
          const selected = await withTimeout(isStillSelected(), deadline - Date.now()).catch(() => false);
          if (!selected) break;
          maySend = !permission.changed;
        }
      }
      finally {
        permission.stop();
      }
      if (signal.aborted) throw new AiTransactionError('cancelled');
      if (!maySend) throw new AiTransactionError('refused');
      if (Date.now() >= request.expiresAt) throw new AiTransactionError('expired');
      answer = { outcome: 'failure' };
      try {
        await withTimeout(signed.broadcast(), BROADCAST_TIMEOUT_MS);
        answer = { outcome: 'success' };
      }
      catch (error) {
        // It may still get into a block, so the background looks for it.
        console.warn(error);
      }
    }
    finally {
      if (answer.notSent) notSent = reply.requestKey;
      post({ type: 'answer', ...answer });
      await signed?.release?.();
    }
    return { status: 'started' };
  }
  finally {
    clearInterval(ping);
    if (connected) {
      port.disconnect();
    }
    else {
      // A background that restarted has not heard the answer.
      const refresh: AiActivityRefreshMessage = { type: AI_ACTIVITY_REFRESH, ...(notSent ? { notSent } : {}) };
      chrome.runtime.sendMessage(refresh).catch(() => undefined);
    }
  }
};
