import { AI_REQUEST_PROTOCOL } from '@inject/agent-host/agent-host-protocol';

import { AI_TRANSACTION_SUBMIT, AiTransactionSubmitMessage } from './ai-transaction-messages';

export const AI_REQUESTER_NAME = 'Adena AI';

export interface AiApproval {
  /** Unix time in milliseconds. */
  expiresAt: number;
}

interface ApprovalRequest {
  key?: string;
  protocol?: string;
  data?: unknown;
}

/** Set when the approval came from AI mode. The protocol is one no web page can carry. */
export const readAiApproval = (request: ApprovalRequest | undefined): AiApproval | null => {
  if (request?.protocol !== AI_REQUEST_PROTOCOL) return null;
  const expiresAt = (request.data as { expiresAt?: unknown } | undefined)?.expiresAt;
  // Without a valid expiry it counts as expired.
  return { expiresAt: typeof expiresAt === 'number' ? expiresAt : 0 };
};

export const AI_NOT_SENT_MESSAGE
  = 'Nothing was sent. The proposal expired, or the account, network or lock state changed.';

const SUBMIT_TIMEOUT_MS = 10_000;

/** Call right before the broadcast, and send only when it returns true. */
export const submitAiTransaction = async (requestKey: string | undefined, hash: string): Promise<boolean> => {
  if (!requestKey) return false;
  const message: AiTransactionSubmitMessage = { type: AI_TRANSACTION_SUBMIT, requestKey, hash };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reply = await Promise.race([
      chrome.runtime.sendMessage(message),
      new Promise<null>(resolve => (timer = setTimeout(() => resolve(null), SUBMIT_TIMEOUT_MS))),
    ]);
    return (reply as { accepted?: unknown } | null | undefined)?.accepted === true;
  }
  catch {
    return false;
  }
  finally {
    clearTimeout(timer);
  }
};
