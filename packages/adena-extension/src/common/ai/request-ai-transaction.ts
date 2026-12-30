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
import { sendGate, stillHolds } from './send-gate';
import { withTimeout } from './with-timeout';

export { withTimeout } from './with-timeout';

// Chrome stops an idle worker after 30 seconds.
const PING_INTERVAL_MS = 20_000;
const SUBMIT_TIMEOUT_MS = 10_000;
// After this the background looks for the transaction instead.
export const BROADCAST_TIMEOUT_MS = 60_000;

export interface SignedAiTransaction {
  hash: string;
  /** Of the signing account. Once it has moved past this, the transaction landed or never will. */
  sequence: number;
  /** Resolves once a block has it. `maySend` is asked right before every request. */
  broadcast: (maySend: () => Promise<boolean>) => Promise<unknown>;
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
      // For every request, as the fallback node can be asked long after the first one.
      // AI settings first, the wallet last.
      const gate = sendGate(
        () => stillHolds([() => isAiAllowed(request.owner), isStillSelected]),
        {
          signal,
          expiresAt: request.expiresAt,
          // From here on it may get into a block, so the background looks for it unless it succeeds.
          onSending: (): void => {
            answer = { outcome: 'failure' };
          },
        },
      );
      try {
        await withTimeout(signed.broadcast(gate.maySend), BROADCAST_TIMEOUT_MS);
        answer = { outcome: 'success' };
      }
      catch (error) {
        console.warn(error);
      }
      // The answer below is final, so nothing may leave after it.
      gate.close();
      if (answer.notSent) throw new AiTransactionError(signal.aborted ? 'cancelled' : gate.held ?? 'refused');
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
