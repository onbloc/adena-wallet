import type { InvalidRequestReason, RequestTransactionResult } from '@adena-wallet/ai-sdk';

import type { AiActivityState } from './ai-activity';

// Messages from Adena's own pages to its background. None has a top-level
// `key`: approvals treat any message carrying theirs as their answer.
export const AI_TRANSACTION_REQUEST = 'ADENA_AI_TRANSACTION_REQUEST';
export const AI_TRANSACTION_SUBMIT = 'ADENA_AI_TRANSACTION_SUBMIT';
export const AI_ACTIVITY_REFRESH = 'ADENA_AI_ACTIVITY_REFRESH';
export const AI_ACTIVITY_REPORTED = 'ADENA_AI_ACTIVITY_REPORTED';
export const AI_ACTIVITY_CLEAR = 'ADENA_AI_ACTIVITY_CLEAR';

export interface AiTransactionRequestMessage {
  type: typeof AI_TRANSACTION_REQUEST;
  request: unknown;
  signer: string;
  /** The chat of the proposal. Kept outside `request`, which only holds the transaction. */
  threadId?: string;
  /** The window that asked, so the approval opens beside the chat. */
  windowId?: number;
}

export interface AiTransactionSubmitMessage {
  type: typeof AI_TRANSACTION_SUBMIT;
  requestKey: string;
  hash: string;
}

export interface AiActivityRefreshMessage {
  type: typeof AI_ACTIVITY_REFRESH;
}

/** The AI service has the outcome of the record `id` in this state. */
export interface AiActivityReportedMessage {
  type: typeof AI_ACTIVITY_REPORTED;
  id: string;
  state: AiActivityState;
}

export interface AiActivityClearMessage {
  type: typeof AI_ACTIVITY_CLEAR;
}

export type AiBackgroundMessage
  = AiTransactionRequestMessage
    | AiTransactionSubmitMessage
    | AiActivityRefreshMessage
    | AiActivityReportedMessage
    | AiActivityClearMessage;

export type AiTransactionRefusal
  = InvalidRequestReason | 'disabled' | 'wallet_locked' | 'unsupported_account' | 'approval_pending' | 'failed';

export type AiTransactionReply
  = { ok: true; status: RequestTransactionResult['status'] } | { ok: false; reason: AiTransactionRefusal };

export class AiTransactionError extends Error {
  constructor(public readonly reason: AiTransactionRefusal) {
    super(`The transaction could not be opened: ${reason}`);
    this.name = 'AiTransactionError';
  }
}
