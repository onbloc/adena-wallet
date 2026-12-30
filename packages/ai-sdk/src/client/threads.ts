import { WalletAuth } from '../auth/wallet-auth';
import { AnswerCardKind } from '../cards/registry';
import { asRecord, isLabel, isPositiveInteger } from '../guards';
import { WalletIdentity } from '../identity';
import { AiServiceError } from '../transport/errors';
import { HttpRequest, HttpTransport, pathSegment } from '../transport/http';
import { ChatMessage, readMessages } from './messages';

type SentOutcome
  = | { state: 'submitted' | 'failed' | 'unknown'; at: number; proposalId: string }
    | { state: 'confirmed'; at: number; proposalId: string; action: 'send' | 'swap' }
    | { state: 'confirmed'; at: number; proposalId: string; action: 'call'; func: string };

/**
 * What came of one proposal, which the host keeps on the thread for its other
 * devices. `unsent`: what was told as sent was not. Times are in milliseconds.
 */
export type TransactionOutcome = SentOutcome | { state: 'unsent'; at: number; proposalId: string };

/** What came of a chat: its latest transaction, or `viewed` when none was sent. */
export type ThreadResult = { state: 'viewed' } | SentOutcome;

/** A thread without this is from a host that kept no outcomes on it. */
export const THREAD_RESULT_KEY = 'wallet_result';
// A key for each outcome and for approvals: a write adds one and never replaces another.
const THREAD_ACTED_KEY = 'wallet_acted';
const OUTCOME_KEY = /^wallet_tx\.(submitted|failed|unknown|confirmed|unsent)\.(.+)$/;

const FUNCTION_NAME = /^[A-Za-z_]\w{0,63}$/;
// The last time a Date holds; a later one cannot be formatted.
const MAX_TIME = 8.64e15;

/** Null unless it is an outcome as the wallet writes it: the thread's metadata is not trusted. */
const toOutcome = (key: string, input: unknown): TransactionOutcome | null => {
  const [, state, proposalId] = OUTCOME_KEY.exec(key) ?? [];
  const { at, action, func } = asRecord(input) ?? {};
  if (!isLabel(proposalId) || !isPositiveInteger(at) || at > MAX_TIME) return null;
  if (state !== 'confirmed') return { state: state as 'submitted' | 'failed' | 'unknown' | 'unsent', at, proposalId };
  if (action === 'send' || action === 'swap') return { state, at, proposalId, action };
  return action === 'call' && typeof func === 'string' && FUNCTION_NAME.test(func)
    ? { state, at, proposalId, action, func }
    : null;
};

/** The latest that stands: what reached the chain, else what was last told as sent. */
const toThreadResult = (outcomes: readonly TransactionOutcome[]): ThreadResult => {
  const unsentAt = new Map(outcomes.flatMap(({ state, proposalId, at }) =>
    (state === 'unsent' ? [[proposalId, at] as const] : [])));
  const isOnChain = ({ state }: TransactionOutcome): boolean => state === 'confirmed' || state === 'failed';
  const onChain = new Set(outcomes.filter(isOnChain).map(({ proposalId }) => proposalId));
  const standing = outcomes.filter((outcome): outcome is SentOutcome =>
    outcome.state !== 'unsent' && (isOnChain(outcome)
      || (!onChain.has(outcome.proposalId) && outcome.at > (unsentAt.get(outcome.proposalId) ?? 0))));
  return standing.sort((a, b) => b.at - a.at)[0] ?? { state: 'viewed' };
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
  /** What the result was read from. */
  outcomes?: TransactionOutcome[];
  /** Something was approved in it that no result describes. */
  acted?: boolean;
}

export type RunLimits
  = | { unlimited: true }
    | {
      unlimited: false;
      /** What the counts cover. A service that does not say so counts a day. */
      period: 'day' | 'week';
      limit: number;
      used: number;
      remaining: number;
      resetsAt: number;
    };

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
  /** Keeps what else is on the thread, and moves it to the top of the list. */
  addOutcome(
    identity: WalletIdentity,
    threadId: string,
    outcome: TransactionOutcome,
    signal?: AbortSignal,
  ): Promise<void>;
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
  const outcomes = asRecord(metadata?.[THREAD_RESULT_KEY])?.state === 'viewed'
    ? Object.entries(metadata ?? {}).flatMap(([key, value]) => toOutcome(key, value) ?? [])
    : null;
  return {
    id,
    title: typeof title === 'string' ? title : '',
    createdAt,
    updatedAt,
    isRunning: thread?.status === 'busy',
    ...(outcomes && { result: toThreadResult(outcomes), outcomes }),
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

    addOutcome: async (identity, threadId, { state, proposalId, ...value }, signal) => {
      await call(identity, threadPath(threadId), {
        method: 'PATCH',
        body: { metadata: { [`wallet_tx.${state}.${proposalId}`]: value } },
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
  const period = limits.period === 'week' ? 'week' : 'day';
  return { unlimited: false, period, limit, used, remaining, resetsAt };
};
