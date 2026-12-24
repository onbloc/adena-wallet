import { WalletAuth } from '../auth/wallet-auth';
import { AnswerCardKind } from '../cards/registry';
import { asRecord, isLabel, isPositiveInteger } from '../guards';
import { WalletIdentity } from '../identity';
import { AiServiceError } from '../transport/errors';
import { HttpRequest, HttpTransport, pathSegment } from '../transport/http';
import { ChatMessage, readMessages } from './messages';

/**
 * What came of a chat, which the host keeps on the thread for its other devices.
 * `viewed`: no transaction of it was sent. Times are Unix time in milliseconds.
 */
export type ThreadResult
  = | { state: 'viewed' }
    | { state: 'submitted' | 'failed' | 'unknown'; at: number; proposalId: string }
    | { state: 'confirmed'; at: number; proposalId: string; action: 'send' | 'swap' }
    | { state: 'confirmed'; at: number; proposalId: string; action: 'call'; func: string };

/** The key of the thread's metadata that holds it. */
export const THREAD_RESULT_KEY = 'wallet_result';
// Its own key, so marking an approval can never replace a result written meanwhile.
const THREAD_ACTED_KEY = 'wallet_acted';

const FUNCTION_NAME = /^[A-Za-z_]\w{0,63}$/;
// The last time a Date holds; a later one cannot be formatted.
const MAX_TIME = 8.64e15;

/** Null unless it is a result as the wallet writes it: the thread's metadata is not trusted. */
const toThreadResult = (input: unknown): ThreadResult | null => {
  const { state, at, proposalId, action, func } = asRecord(input) ?? {};
  if (state === 'viewed') return { state };
  if (!isPositiveInteger(at) || at > MAX_TIME) return null;
  if (!isLabel(proposalId)) return null;
  if (state === 'submitted' || state === 'failed' || state === 'unknown') return { state, at, proposalId };
  if (state !== 'confirmed') return null;
  if (action === 'send' || action === 'swap') return { state, at, proposalId, action };
  return action === 'call' && typeof func === 'string' && FUNCTION_NAME.test(func)
    ? { state, at, proposalId, action, func }
    : null;
};

export interface ChatThread {
  id: string;
  title: string;
  /** Unix time in milliseconds. */
  createdAt: number;
  updatedAt: number;
  isRunning: boolean;
  /** Missing on a thread of an older host, which may have acted on it. */
  result?: ThreadResult;
  /** Something was approved in it that no result describes. */
  acted?: boolean;
}

export type RunLimits
  = | { unlimited: true }
    | { unlimited: false; limit: number; used: number; remaining: number; resetsAt: number };

export interface ThreadsClient {
  /** Most recently updated first. */
  list(
    identity: WalletIdentity,
    page?: { limit?: number; offset?: number },
    signal?: AbortSignal,
  ): Promise<ChatThread[]>;
  get(identity: WalletIdentity, threadId: string, signal?: AbortSignal): Promise<ChatThread>;
  getMessages(identity: WalletIdentity, threadId: string, signal?: AbortSignal): Promise<ChatMessage[]>;
  rename(identity: WalletIdentity, threadId: string, title: string, signal?: AbortSignal): Promise<void>;
  /** Keeps the title, and moves the thread to the top of the list. */
  setResult(identity: WalletIdentity, threadId: string, result: ThreadResult, signal?: AbortSignal): Promise<void>;
  /** Marks an approval in it, and moves the thread to the top of the list. */
  setActed(identity: WalletIdentity, threadId: string, signal?: AbortSignal): Promise<void>;
  delete(identity: WalletIdentity, threadId: string, signal?: AbortSignal): Promise<void>;
}

const DEFAULT_PAGE_SIZE = 20;

const invalid = (what: string): AiServiceError =>
  new AiServiceError('invalid_response', `The AI service sent an invalid ${what}`);

const threadPath = (threadId: string): string => `/threads/${pathSegment(threadId)}`;

const toThread = (input: unknown): ChatThread => {
  const thread = asRecord(input);
  const id = thread?.thread_id;
  const createdAt = Date.parse(String(thread?.created_at));
  const updatedAt = Date.parse(String(thread?.updated_at));
  if (typeof id !== 'string' || !id || Number.isNaN(createdAt) || Number.isNaN(updatedAt)) {
    throw invalid('thread');
  }
  const metadata = asRecord(thread?.metadata);
  const title = metadata?.title;
  const result = toThreadResult(metadata?.[THREAD_RESULT_KEY]);
  return {
    id,
    title: typeof title === 'string' ? title : '',
    createdAt,
    updatedAt,
    isRunning: thread?.status === 'busy',
    ...(result && { result }),
    ...(metadata?.[THREAD_ACTED_KEY] === true && { acted: true }),
  };
};

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

export const createThreadsClient = (
  http: HttpTransport,
  auth: WalletAuth,
  cards: readonly AnswerCardKind[],
): ThreadsClient => {
  const call = (identity: WalletIdentity, path: string, request: HttpRequest): Promise<unknown> =>
    auth.withToken(identity, token => http.json(path, { ...request, token }), request.signal);

  const client: ThreadsClient = {
    list: async (identity, { limit = DEFAULT_PAGE_SIZE, offset = 0 } = {}, signal) => {
      const threads = await call(identity, '/threads/search', {
        method: 'POST',
        body: { limit, offset, sort_by: 'updated_at', sort_order: 'desc' },
        signal,
      });
      if (!Array.isArray(threads)) throw invalid('thread list');
      return threads.map(toThread);
    },

    get: async (identity, threadId, signal) =>
      toThread(await call(identity, threadPath(threadId), { signal })),

    getMessages: async (identity, threadId, signal) => {
      const state = asRecord(await call(identity, `${threadPath(threadId)}/state`, { signal }));
      const values = asRecord(state?.values);
      if (!values) throw invalid('thread state');
      // A thread without a run yet has an empty state.
      if (values.messages === undefined) return [];
      const messages = readMessages(values, identity, cards);
      if (!messages) throw invalid('thread state');
      return messages;
    },

    rename: async (identity, threadId, title, signal) => {
      await call(identity, threadPath(threadId), {
        method: 'PATCH',
        body: { metadata: { title } },
        signal,
      });
    },

    setResult: async (identity, threadId, result, signal) => {
      await call(identity, threadPath(threadId), {
        method: 'PATCH',
        body: { metadata: { [THREAD_RESULT_KEY]: result } },
        signal,
      });
    },

    setActed: async (identity, threadId, signal) => {
      await call(identity, threadPath(threadId), {
        method: 'PATCH',
        body: { metadata: { [THREAD_ACTED_KEY]: true } },
        signal,
      });
    },

    delete: async (identity, threadId, signal) => {
      await call(identity, threadPath(threadId), { method: 'DELETE', signal });
    },
  };
  return client;
};

export const getRunLimits = async (
  http: HttpTransport,
  auth: WalletAuth,
  identity: WalletIdentity,
  signal?: AbortSignal,
): Promise<RunLimits> => {
  const limits = asRecord(await auth.withToken(
    identity,
    token => http.json('/me/run-limits', { token, signal }),
    signal,
  ));
  if (limits?.unlimited === true) return { unlimited: true };
  const resetsAt = Date.parse(String(limits?.resets_at));
  if (
    limits?.unlimited !== false || !isCount(limits.limit) || !isCount(limits.used)
    || !isCount(limits.remaining) || Number.isNaN(resetsAt)
  ) {
    throw invalid('run limit');
  }
  const { limit, used, remaining } = limits;
  return { unlimited: false, limit, used, remaining, resetsAt };
};
