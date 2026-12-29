import type { InvalidRequestReason } from '@adena-wallet/ai-sdk';

import type { AiActivityState } from './ai-activity';

// Messages from Adena's own pages to its background. None has a top-level
// `key`: approvals treat any message carrying theirs as their answer.
export const AI_TRANSACTION_SUBMIT = 'ADENA_AI_TRANSACTION_SUBMIT';
export const AI_ACTIVITY_REFRESH = 'ADENA_AI_ACTIVITY_REFRESH';
export const AI_ACTIVITY_REPORTED = 'ADENA_AI_ACTIVITY_REPORTED';
export const AI_ACTIVITY_CLEAR = 'ADENA_AI_ACTIVITY_CLEAR';
export const AI_ACTIVITY_UNLINK = 'ADENA_AI_ACTIVITY_UNLINK';

/** One port per send, open as long as the page that signs is there. */
export const AI_SEND_PORT = 'ADENA_AI_SEND';

export interface AiSendRequestMessage {
  type: 'request';
  request: unknown;
  signer: string;
  /** The node the user approved the fee for. */
  rpcUrl: string;
  /** The chat of the proposal. Kept outside `request`, which only holds the transaction. */
  threadId?: string;
}

export interface TransactionAnswer {
  outcome: 'success' | 'failure';
  /** The page stopped before broadcasting. */
  notSent?: boolean;
}

/** `ping` keeps the background running while a Ledger is waited for. */
export type AiSendPortMessage
  = AiSendRequestMessage | ({ type: 'answer' } & TransactionAnswer) | { type: 'ping' };

export interface AiTransactionSubmitMessage {
  type: typeof AI_TRANSACTION_SUBMIT;
  requestKey: string;
  hash: string;
}

export interface AiActivityRefreshMessage {
  type: typeof AI_ACTIVITY_REFRESH;
  /** The request key of a send that stopped before its broadcast, when its port was gone. */
  notSent?: string;
}

/** The AI service has the outcome of the record `id` in this state. */
export interface AiActivityReportedMessage {
  type: typeof AI_ACTIVITY_REPORTED;
  id: string;
  state: AiActivityState;
}

/** The chat is gone: its records stay, without the link to it. */
export interface AiActivityUnlinkMessage {
  type: typeof AI_ACTIVITY_UNLINK;
  chainId: string;
  owner: string;
  threadId: string;
}

export interface AiActivityClearMessage {
  type: typeof AI_ACTIVITY_CLEAR;
}

export type AiBackgroundMessage
  = AiTransactionSubmitMessage
    | AiActivityRefreshMessage
    | AiActivityReportedMessage
    | AiActivityUnlinkMessage
    | AiActivityClearMessage;

export type AiTransactionRefusal
  = InvalidRequestReason | 'disabled' | 'wallet_locked' | 'unsupported_account' | 'approval_pending' | 'refused' | 'failed';

/** Why a page stopped after the background agreed. Nothing was sent. */
export type AiSigningFailure
  = 'cancelled' | 'device_rejected' | 'device_mismatch' | 'device_unreadable' | 'device_failed';

export type AiTransactionReply
  = | { ok: true; status: 'started'; requestKey: string }
    | { ok: true; status: 'already_started' }
    | { ok: false; reason: AiTransactionRefusal };

export class AiTransactionError extends Error {
  constructor(public readonly reason: AiTransactionRefusal | AiSigningFailure) {
    super(`The transaction was not sent: ${reason}`);
    this.name = 'AiTransactionError';
  }
}
