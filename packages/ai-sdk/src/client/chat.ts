import { AuthSession, WalletAuth } from '../auth/wallet-auth';
import { AnswerCardKind } from '../cards/registry';
import { asRecord } from '../guards';
import { WalletIdentity } from '../identity';
import { sleep, throwIfAborted } from '../transport/abort';
import { AiServiceError } from '../transport/errors';
import { HttpTransport, pathSegment } from '../transport/http';
import { parseSse, SseEvent } from '../transport/sse';
import { ChatMessage, MessageAccumulator } from './messages';
import { Progress, ProgressTracker } from './progress';
import { THREAD_RESULT_KEY, ThreadResult } from './threads';

export type RunEndStatus = 'success' | 'error' | 'interrupted';

export type ChatEvent
  = | { type: 'thread'; threadId: string }
    /** Store the run id: `resume` needs it after the screen was closed. */
    | { type: 'run'; threadId: string; runId: string }
    /** The whole visible conversation so far, not a delta. */
    | { type: 'messages'; messages: ChatMessage[] }
    /** Replaces every step shown before. Empty once they are over, however far they came. */
    | ({ type: 'progress' } & Progress)
    | { type: 'reconnecting'; attempt: number }
    /** With `needsReload`, part of the answer did not arrive: load the thread's messages. */
    | { type: 'end'; status: RunEndStatus; needsReload: boolean };

export interface SendMessageParams {
  text: string;
  /** Names a new thread instead of the text. */
  title?: string;
  /** Omit to start a new thread. */
  threadId?: string;
  /** Locale and IANA time zone hints for the answer. */
  locale?: string;
  timezone?: string;
}

export interface FollowUpParams {
  threadId: string;
  /** The proposal whose result the service has recorded. */
  proposalId: string;
  locale?: string;
  timezone?: string;
}

export interface RunReference {
  threadId: string;
  runId: string;
}

export interface ChatClient {
  /**
   * Sends one message and streams the answer. It is never repeated after a lost
   * response, because an accepted run counts against the request limit. `not_found`
   * means the service no longer has the thread; a run it refuses with 404 while the
   * thread is still there fails with `unavailable`. Aborting `signal` only stops
   * listening; call `cancel` to stop the run.
   */
  send(
    identity: WalletIdentity,
    params: SendMessageParams,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatEvent, void, undefined>;
  /**
   * Has the AI reply to the result of a proposal, without a new user message. Only
   * after `reportProposalResult` allowed it. The first reply to a result does not count
   * against the request limit; another one does.
   */
  followUp(
    identity: WalletIdentity,
    params: FollowUpParams,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatEvent, void, undefined>;
  /** Follows a run again. If it ended meanwhile only `end` arrives, so reload the thread then. */
  resume(
    identity: WalletIdentity,
    run: RunReference,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatEvent, void, undefined>;
  cancel(identity: WalletIdentity, run: RunReference, signal?: AbortSignal): Promise<void>;
  /**
   * The run of a thread that has not ended, to watch or cancel one whose id was
   * lost. Null when there is none, which also holds for a thread that is gone.
   */
  findActiveRun(identity: WalletIdentity, threadId: string, signal?: AbortSignal): Promise<RunReference | null>;
}

export interface ChatClientOptions {
  http: HttpTransport;
  auth: WalletAuth;
  assistantId: string;
  /** The cards the host can draw. The service makes none without them. */
  cards: readonly AnswerCardKind[];
  /** Waits before each reconnect; its length is the number of attempts in a row. */
  reconnectDelaysMs: readonly number[];
}

const TITLE_LENGTH = 60;
// Listed newest first; an unfinished run is not older than this many.
const RECENT_RUNS = 10;

const titleOf = (text: string): string => {
  const characters = Array.from(text.replace(/\s+/g, ' ').trim());
  return characters.length > TITLE_LENGTH
    ? `${characters.slice(0, TITLE_LENGTH - 1).join('')}…`
    : characters.join('');
};

const runPath = ({ threadId, runId }: RunReference): string =>
  `/threads/${pathSegment(threadId)}/runs/${pathSegment(runId)}`;

const parseData = (event: SseEvent): unknown => {
  if (event.data === '') return null;
  try {
    return JSON.parse(event.data) as unknown;
  }
  catch (cause) {
    throw new AiServiceError('invalid_response', 'The AI service sent an invalid event', { cause });
  }
};

/** Ids look like `<run>_event_<sequence>`. */
const sequenceOf = (id: string | null): number | null => {
  const match = id === null ? null : /_event_(\d+)$/.exec(id);
  return match ? Number(match[1]) : null;
};

const toEndStatus = (status: unknown): RunEndStatus | null => {
  switch (status) {
    case 'success':
    case 'interrupted':
      return status;
    case 'error':
    case 'timeout':
      return 'error';
    default:
      return null;
  }
};

const isRetryable = (error: unknown): boolean =>
  error instanceof AiServiceError && (error.kind === 'network' || error.kind === 'unavailable');

const withRunMayExist = (error: unknown): unknown => {
  if (!(error instanceof AiServiceError) || error.runMayExist) return error;
  const { kind, message, status, retryAfterSeconds } = error;
  return new AiServiceError(kind, message, { status, retryAfterSeconds, runMayExist: true, cause: error });
};

export const createChatClient = (options: ChatClientOptions): ChatClient => {
  const { http, auth, assistantId, cards, reconnectDelaysMs } = options;

  const createThread = async (
    session: AuthSession,
    title: string,
    signal?: AbortSignal,
  ): Promise<string> => {
    // A thread with a result was made by a host that keeps it up to date.
    const viewed: ThreadResult = { state: 'viewed' };
    const metadata = { title, [THREAD_RESULT_KEY]: viewed };
    const thread = asRecord(await session.withToken(
      token => http.json('/threads', { method: 'POST', body: { metadata }, token, signal }),
      signal,
    ));
    if (typeof thread?.thread_id !== 'string' || !thread.thread_id) {
      throw new AiServiceError('invalid_response', 'The AI service did not create a thread');
    }
    return thread.thread_id;
  };

  /** A run for a deleted id would start over in an empty thread with the same id. */
  const assertThreadExists = async (
    session: AuthSession,
    threadId: string,
    signal?: AbortSignal,
  ): Promise<void> => {
    await session.withToken(token => http.json(`/threads/${pathSegment(threadId)}`, { token, signal }), signal);
  };

  /** The service also answers 404 for a missing assistant or graph, so ask for the thread again. */
  const refusedRunError = async (
    session: AuthSession,
    threadId: string,
    error: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> => {
    if (!(error instanceof AiServiceError) || error.kind !== 'not_found') return error;
    try {
      await assertThreadExists(session, threadId, signal);
    }
    catch (reason) {
      throwIfAborted(signal);
      if (reason instanceof AiServiceError && reason.kind === 'not_found') return error;
    }
    return new AiServiceError('unavailable', error.message, { status: error.status, cause: error });
  };

  const finishedStatus = async (
    session: AuthSession,
    run: RunReference,
    signal?: AbortSignal,
  ): Promise<RunEndStatus | null> => {
    const record = asRecord(await session.withToken(
      token => http.json(runPath(run), { token, signal }),
      signal,
    ));
    return toEndStatus(record?.status);
  };

  async function* follow(
    identity: WalletIdentity,
    session: AuthSession,
    threadId: string,
    first: { body: AsyncIterable<Uint8Array> } | { runId: string },
    signal?: AbortSignal,
  ): AsyncGenerator<ChatEvent, void, undefined> {
    const accumulator = new MessageAccumulator(identity, cards);
    const progress = new ProgressTracker();
    let body = 'body' in first ? first.body : null;
    let runId = 'runId' in first ? first.runId : null;
    let lastEventId: string | null = null;
    let lastSequence = -1;
    let failures = 0;

    while (true) {
      let failure: unknown = null;
      let connected = body !== null;
      const reconnected = !connected;
      let progressed = false;
      try {
        if (!body && runId) {
          const path = `${runPath({ threadId, runId })}/stream`;
          const headers: Record<string, string> = lastEventId ? { 'Last-Event-ID': lastEventId } : {};
          body = await session.withToken(token => http.stream(path, { token, headers, signal }), signal);
          connected = true;
          // The stream goes on after the last event, so the steps are not sent again.
          const state = progress.resume();
          if (state) yield { type: 'progress', ...state };
        }
        if (!body) throw new AiServiceError('network', 'The run has no stream');
        for await (const event of parseSse(body)) {
          throwIfAborted(signal);
          // The server replays everything once the last id has left its buffer.
          const sequence = sequenceOf(event.id);
          if (sequence !== null) {
            if (sequence <= lastSequence) continue;
            if (reconnected && !progressed && lastEventId && sequence > lastSequence + 1) {
              accumulator.markGap();
              if (progress.end()) yield { type: 'progress', steps: [] };
            }
            lastSequence = sequence;
            lastEventId = event.id;
            // Only new events count as progress; an error event without an id does not.
            progressed = true;
            failures = 0;
          }
          const data = parseData(event);
          if (event.event === 'metadata') {
            const metadata = asRecord(data);
            if (!runId && typeof metadata?.run_id === 'string' && metadata.run_id) {
              runId = metadata.run_id;
              yield { type: 'run', threadId, runId };
            }
            if (typeof metadata?.attempt === 'number' && metadata.attempt > 1) {
              if (accumulator.restart()) yield { type: 'messages', messages: accumulator.snapshot() };
              if (progress.restart()) yield { type: 'progress', steps: [] };
            }
          }
          else if (event.event === 'values' || event.event === 'messages') {
            const changed = event.event === 'values' ? accumulator.applyValues(data) : accumulator.applyDelta(data);
            if (changed) {
              const messages = accumulator.snapshot();
              if (progress.isAnswered(messages) && progress.end()) yield { type: 'progress', steps: [] };
              yield { type: 'messages', messages };
            }
          }
          else if (event.event === 'custom') {
            const state = progress.apply(data, accumulator.snapshot());
            if (state) yield { type: 'progress', ...state };
          }
          else if (event.event === 'error') {
            if (progress.end()) yield { type: 'progress', steps: [] };
          }
          else if (event.event === 'end') {
            // The server sends an `end` without an id instead of the events it no longer has.
            const needsReload = sequence === null || !accumulator.isSettled;
            if (progress.end()) yield { type: 'progress', steps: [] };
            yield { type: 'end', status: toEndStatus(asRecord(data)?.status) ?? 'error', needsReload };
            return;
          }
        }
      }
      catch (error) {
        throwIfAborted(signal);
        if (!isRetryable(error)) {
          if (progress.end()) yield { type: 'progress', steps: [] };
          throw withRunMayExist(error);
        }
        failure = error;
      }

      // The stream stopped without an `end` event.
      throwIfAborted(signal);
      body = null;
      if (progress.suspend()) yield { type: 'progress', steps: [] };
      if (!runId) {
        throw new AiServiceError('network', 'The connection closed before the run was confirmed', {
          runMayExist: true,
          cause: failure,
        });
      }

      // A finished run whose events have expired never sends `end`. Ask only
      // after a stream had nothing new, or replayable text would be skipped.
      if (reconnected && connected && !progressed) {
        try {
          const status = await finishedStatus(session, { threadId, runId }, signal);
          if (status) {
            yield { type: 'end', status, needsReload: true };
            return;
          }
        }
        catch (error) {
          throwIfAborted(signal);
          if (!isRetryable(error)) throw withRunMayExist(error);
          failure = error;
        }
      }

      if (failures >= reconnectDelaysMs.length) {
        throw new AiServiceError('network', 'Lost the connection to the answer', {
          runMayExist: true,
          cause: failure,
        });
      }
      const delay = reconnectDelaysMs[failures];
      failures++;
      yield { type: 'reconnecting', attempt: failures };
      await sleep(delay, signal);
    }
  }

  async function* startRun(
    identity: WalletIdentity,
    session: AuthSession,
    threadId: string,
    messages: object[],
    { locale, timezone, proposalId }: Partial<FollowUpParams>,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatEvent, void, undefined> {
    const path = `/threads/${pathSegment(threadId)}/runs/stream`;
    const request = {
      assistant_id: assistantId,
      input: { messages },
      context: {
        account: identity.owner,
        chain_id: identity.chainId,
        ...(locale ? { locale } : {}),
        ...(timezone ? { timezone } : {}),
        // Not a card: it asks for the next actions of a proposal.
        ...(cards.length > 0 ? { cards: [...cards, 'next_actions'] } : {}),
        ...(proposalId ? { finished_proposal: proposalId } : {}),
      },
      stream_mode: ['values', 'messages-tuple', 'custom'],
      on_disconnect: 'continue',
    };
    // Only a 401 is sent again: the server refused it before creating a run.
    const body = await session.withToken(async (token) => {
      try {
        return await http.stream(path, { method: 'POST', body: request, token, signal });
      }
      catch (error) {
        const refused = error instanceof AiServiceError && error.status !== undefined && error.status < 500;
        throw refused ? error : withRunMayExist(error);
      }
    }, signal).catch(async (error: unknown) => {
      throw await refusedRunError(session, threadId, error, signal);
    });
    yield* follow(identity, session, threadId, { body }, signal);
  }

  const client: ChatClient = {
    send: async function* (identity, { text, title = text, threadId: existingThreadId, ...hints }, signal) {
      if (!text.trim()) throw new AiServiceError('rejected', 'The message is empty');
      const session = auth.startSession(identity);
      if (existingThreadId) await assertThreadExists(session, existingThreadId, signal);
      const threadId = existingThreadId ?? await createThread(session, titleOf(title), signal);
      if (!existingThreadId) yield { type: 'thread', threadId };
      yield* startRun(identity, session, threadId, [{ type: 'human', content: text }], hints, signal);
    },

    followUp: async function* (identity, params, signal) {
      if (!params.proposalId) throw new AiServiceError('rejected', 'A follow-up needs its proposal');
      const session = auth.startSession(identity);
      await assertThreadExists(session, params.threadId, signal);
      yield* startRun(identity, session, params.threadId, [], params, signal);
    },

    resume: (identity, { threadId, runId }, signal) =>
      follow(identity, auth.startSession(identity), threadId, { runId }, signal),

    cancel: async (identity, run, signal) => {
      await auth.withToken(
        identity,
        token => http.json(`${runPath(run)}/cancel`, { method: 'POST', token, signal }),
        signal,
      );
    },

    findActiveRun: async (identity, threadId, signal) => {
      // A run holds the whole thread as its output, so only what is read is asked for.
      const path = `/threads/${pathSegment(threadId)}/runs?limit=${RECENT_RUNS}&select=run_id&select=status`;
      const runs = await auth.withToken(identity, token => http.json(path, { token, signal }), signal);
      if (!Array.isArray(runs)) {
        throw new AiServiceError('invalid_response', 'The AI service sent an invalid run list');
      }
      for (const input of runs) {
        const { run_id: runId, status } = asRecord(input) ?? {};
        if (status !== 'pending' && status !== 'running') continue;
        if (typeof runId !== 'string' || !runId) {
          throw new AiServiceError('invalid_response', 'The AI service sent an invalid run');
        }
        return { threadId, runId };
      }
      return null;
    },
  };
  return client;
};
