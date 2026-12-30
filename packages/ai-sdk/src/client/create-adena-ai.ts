import { ActionRequest, executeAction } from '../actions/execute';
import { ActionName, ActionResult, WalletActionHandlers } from '../actions/registry';
import { createWalletAuth, SignLogin, TokenStore, WalletAuth } from '../auth/wallet-auth';
import { AnswerCardKind } from '../cards/registry';
import { WalletIdentity } from '../identity';
import { TransactionRequest } from '../proposal/transaction';
import { createHttpTransport, FetchLike } from '../transport/http';
import { ChatClient, createChatClient } from './chat';
import { ProposalRenewal, renewProposal } from './proposal-renewal';
import { ProposalReference, ProposalResult, RecordedResult, reportProposalResult } from './proposal-result';
import { getPromptSuggestions, PromptSuggestion } from './suggestions';
import { createThreadsClient, getRunLimits, RunLimits, ThreadsClient } from './threads';

export interface AdenaAiOptions {
  /** https URL of the AI service (http only for localhost). */
  baseUrl: string;
  /** Origin the browser sends with requests, e.g. `chrome-extension://<id>`. */
  origin: string;
  tokenStore: TokenStore;
  /** Signs the login document. The key never enters this package. */
  signLogin: SignLogin;
  /** The wallet functions this host implements; a missing one is refused. */
  handlers: WalletActionHandlers;
  /** The answer cards this host draws. Without any, answers are text and proposals only. */
  cards?: readonly AnswerCardKind[];
  /** Must support streamed response bodies. */
  fetch?: FetchLike;
  now?: () => number;
  assistantId?: string;
  requestTimeoutMs?: number;
  streamIdleTimeoutMs?: number;
  reconnectDelaysMs?: readonly number[];
}

export interface AdenaAi {
  chat: ChatClient;
  threads: ThreadsClient;
  signIn: WalletAuth['signIn'];
  signOut: WalletAuth['signOut'];
  getRunLimits(identity: WalletIdentity, signal?: AbortSignal): Promise<RunLimits>;
  /** Cards for the first screen. They do not count against the request limit. */
  getPromptSuggestions(identity: WalletIdentity, locale: string, signal?: AbortSignal): Promise<PromptSuggestion[]>;
  /** See `reportProposalResult`. Report only final outcomes. */
  reportProposalResult(
    identity: WalletIdentity,
    proposal: ProposalReference,
    result: ProposalResult,
    signal?: AbortSignal,
  ): Promise<RecordedResult>;
  /** Checks an expired proposal again without a run. Show the result and let the user approve it. */
  renewProposal(
    identity: WalletIdentity,
    threadId: string,
    expired: TransactionRequest,
    signal?: AbortSignal,
  ): Promise<ProposalRenewal>;
  /** Runs a registered wallet action. See `executeAction` for when to call it. */
  execute<Name extends ActionName>(
    identity: WalletIdentity,
    request: ActionRequest & { name: Name | string },
    source?: { threadId?: string },
  ): Promise<ActionResult<Name>>;
}

export const createAdenaAi = (options: AdenaAiOptions): AdenaAi => {
  const now = options.now ?? Date.now;
  const http = createHttpTransport({
    baseUrl: options.baseUrl,
    // Bound to the global: a bare reference throws "Illegal invocation" in browsers.
    fetch: options.fetch ?? ((input, init): Promise<Response> => globalThis.fetch(input, init)),
    now,
    requestTimeoutMs: options.requestTimeoutMs ?? 30_000,
    streamIdleTimeoutMs: options.streamIdleTimeoutMs ?? 30_000,
  });
  const auth = createWalletAuth({
    http,
    origin: options.origin,
    tokenStore: options.tokenStore,
    signLogin: options.signLogin,
    now,
  });

  const cards = options.cards ?? [];
  const ai: AdenaAi = {
    chat: createChatClient({
      http,
      auth,
      assistantId: options.assistantId ?? 'gnoland',
      cards,
      reconnectDelaysMs: options.reconnectDelaysMs ?? [500, 1_000, 2_000, 4_000, 8_000],
    }),
    threads: createThreadsClient(http, auth, cards),
    signIn: auth.signIn,
    signOut: auth.signOut,
    getRunLimits: (identity, signal) => getRunLimits(http, auth, identity, signal),
    getPromptSuggestions: (identity, locale, signal) => getPromptSuggestions(http, auth, identity, locale, signal),
    reportProposalResult: (identity, proposal, result, signal) =>
      reportProposalResult(http, auth, identity, proposal, result, signal),
    renewProposal: (identity, threadId, expired, signal) =>
      renewProposal(http, auth, identity, threadId, expired, signal),
    execute: (identity, request, { threadId } = {}) =>
      executeAction(options.handlers, request, { identity, now: now(), threadId }),
  };
  return ai;
};
