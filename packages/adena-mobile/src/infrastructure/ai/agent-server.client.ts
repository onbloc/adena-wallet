import { AppError, AppErrorCode } from '../../core/errors';
import { AiRealmCallExecution, AiRunLimits, AiSessionReviewResult } from '../../domain/ai';
import { isValidAddress } from '../../utils/address';
import { createId } from '../../utils/id';
import { HttpClient, HttpStatusError } from '../http/http-client';
import { isAbortError, SseEvent, SseTransport } from './sse';

export type AgentAuthorization = (rejected?: string) => Promise<string>;

// The server rejected a new run before it started. retryAt is a Unix timestamp in milliseconds, if supplied.
export class AgentRunRateLimitError extends AppError {
  constructor(readonly retryAt?: number) {
    super(AppErrorCode.NETWORK_ERROR, 'Assistant run limit exceeded');
  }
}

export interface AgentRunInput {
  threadId: string;
  prompt: string;
  // The wallet's public address and the chain the run reads; the server checks both against its own configuration.
  account: string;
  chainId: string;
  authorize: AgentAuthorization;
  realmCallExecution?: AiRealmCallExecution;
  signal?: AbortSignal;
  onAccepted?: () => void;
}

// What a run reports, in order: the model's text, the tools it called, and what they returned.
export type AgentStreamEvent
  = { type: 'text'; delta: string }
    | { type: 'tool-call'; id: string; name: string }
    // `artifact` is what the tool handed to the app and not to the model, e.g. an unsigned transaction proposal.
    | { type: 'tool-result'; id: string; name: string; content: string; artifact?: unknown; failed: boolean; lookup?: { address?: string } | null };

type Json = Record<string, unknown>;

export interface AgentThread {
  id: string;
  createdAt: string;
}

const ADDRESS_LOOKUPS = { get_balance: true, get_nfts: true, list_transactions: true, list_transfers: true };

// How often a dropped stream is picked up again where it stopped, before the run is reported as lost.
const MAX_RECONNECTS = 3;
const RECONNECT_DELAY_MS = 500;

const MAX_DATE_MS = 8_640_000_000_000_000;

const runRetryAt = (retryAfter: string | null | undefined): number | undefined => {
  const seconds = retryAfter?.trim();

  // The agent server sends Retry-After as whole seconds, not an HTTP date.
  if (!seconds || !/^\d+$/.test(seconds)) {
    return undefined;
  }

  const retryAt = Date.now() + Number(seconds) * 1000;

  return retryAt <= MAX_DATE_MS ? retryAt : undefined;
};

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const RUN_RESET_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const parseRunLimits = (body: unknown): AiRunLimits => {
  if (isRecord(body)) {
    if (body.unlimited === true) {
      return { unlimited: true };
    }

    const { unlimited, limit, used, remaining, resets_at } = body;
    const resetsAt = typeof resets_at === 'string' && RUN_RESET_TIMESTAMP.test(resets_at) ? Date.parse(resets_at) : NaN;

    if (unlimited === false && isCount(limit) && isCount(used) && isCount(remaining)
      && remaining === Math.max(0, limit - used) && Number.isFinite(resetsAt)) {
      return { unlimited: false, limit, used, remaining, resetsAt };
    }
  }

  throw new AppError(AppErrorCode.NETWORK_ERROR, 'The assistant returned invalid run limits');
};

// A message's text: a plain string, or the text blocks of a structured content.
const contentText = (content: unknown): string => {
  if (typeof content === 'string') {
    return content;
  }

  return Array.isArray(content)
    ? content.map(block => (isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? block.text : '')).join('')
    : '';
};

export const agentUserText = (message: unknown): string | undefined =>
  isRecord(message) && message.type === 'human' ? contentText(message.content).trim() : undefined;

export function* replayAgentMessages(messages: unknown[]): Generator<AgentStreamEvent | { type: 'question'; prompt: string }> {
  const lookups = new Map<string, { address?: string } | null>();
  const queue: AgentStreamEvent[] = [];

  for (const message of messages) {
    const prompt = agentUserText(message);

    if (prompt !== undefined) {
      lookups.clear();
      yield { type: 'question', prompt };
    }
    else {
      appendMessageEvents(message, queue, lookups);
      yield* queue;
      queue.length = 0;
    }
  }
}

const parseJson = (data: string): unknown => {
  try {
    return JSON.parse(data) as unknown;
  }
  catch {
    return undefined;
  }
};

// Read only committed graph messages. Model deltas can contain drafts the server later rejects.
const appendMessageEvents = (message: unknown, queue: AgentStreamEvent[], lookups: Map<string, { address?: string } | null>): void => {
  if (!isRecord(message)) {
    return;
  }

  if (message.type === 'tool' && typeof message.tool_call_id === 'string' && typeof message.name === 'string') {
    const { tool_call_id: id, name } = message;

    queue.push({
      type: 'tool-result',
      id,
      name,
      content: contentText(message.content),
      artifact: message.artifact ?? undefined,
      failed: message.status === 'error',
      ...(Object.hasOwn(ADDRESS_LOOKUPS, name) && { lookup: lookups.get(id) ?? null }),
    });
    lookups.delete(id);
  }
  else if (message.type === 'ai') {
    const calls: unknown[] = Array.isArray(message.tool_calls) ? message.tool_calls : [];

    for (const call of calls) {
      if (!isRecord(call) || typeof call.id !== 'string' || typeof call.name !== 'string') {
        continue;
      }

      queue.push({ type: 'tool-call', id: call.id, name: call.name });

      if (Object.hasOwn(ADDRESS_LOOKUPS, call.name) && isRecord(call.args)) {
        const { address } = call.args;

        lookups.set(call.id, address == null ? {} : typeof address === 'string' && isValidAddress(address) ? { address } : null);
      }
    }

    const delta = calls.length === 0 ? contentText(message.content) : '';

    if (delta) {
      queue.push({ type: 'text', delta });
    }
  }
};

const delay = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((resolve) => {
  const timer = setTimeout(done, ms);

  function done(): void {
    clearTimeout(timer);
    signal?.removeEventListener('abort', done);
    resolve();
  }

  signal?.addEventListener('abort', done, { once: true });
});

// The AI agent server (an Aegra deployment): it owns threads, runs and the event stream, so the app only starts a run on
// a thread and reads its stream, picking it up again from the last event it saw if the connection drops.
export class AgentServerClient {
  constructor(
    private readonly baseUrl: string,
    private readonly assistantId: string,
    private readonly http: HttpClient,
    private readonly transport: SseTransport,
    private readonly reconnectDelayMs = RECONNECT_DELAY_MS,
  ) {}

  async createThread(authorize: AgentAuthorization, signal?: AbortSignal): Promise<string> {
    const thread = await this.withAuthorization(authorize, Authorization => this.http.request<{ thread_id?: unknown }>(`${this.baseUrl}/threads`, {
      method: 'POST', body: {}, headers: { Authorization }, signal,
    }));

    if (typeof thread.thread_id !== 'string' || thread.thread_id === '') {
      throw new AppError(AppErrorCode.NETWORK_ERROR, 'The assistant did not start a conversation');
    }

    return thread.thread_id;
  }

  async searchThreads(authorize: AgentAuthorization, offset: number, limit: number, signal?: AbortSignal): Promise<AgentThread[]> {
    const threads = await this.withAuthorization(authorize, Authorization => this.http.request<unknown>(`${this.baseUrl}/threads/search`, {
      method: 'POST', body: { offset, limit, sort_by: 'created_at', sort_order: 'desc' }, headers: { Authorization }, signal,
    }));

    if (!Array.isArray(threads)) {
      throw new AppError(AppErrorCode.NETWORK_ERROR, 'Could not load conversation history.');
    }

    return threads.map((thread: unknown) => {
      if (!isRecord(thread) || typeof thread.thread_id !== 'string' || typeof thread.created_at !== 'string') {
        throw new AppError(AppErrorCode.NETWORK_ERROR, 'Could not load conversation history.');
      }

      return { id: thread.thread_id, createdAt: thread.created_at };
    });
  }

  async getThreadMessages(authorize: AgentAuthorization, threadId: string, signal?: AbortSignal): Promise<unknown[]> {
    try {
      const { values } = await this.withAuthorization(authorize, Authorization => this.http.request<{ values: Json }>(
        `${this.baseUrl}/threads/${encodeURIComponent(threadId)}/state`,
        { headers: { Authorization }, signal },
      ));

      if (isRecord(values) && (!Object.hasOwn(values, 'messages') || Array.isArray(values.messages))) {
        return (values.messages as unknown[] | undefined) ?? [];
      }

      throw new AppError(AppErrorCode.NETWORK_ERROR, 'Could not load conversation history.');
    }
    catch (error) {
      if (error instanceof HttpStatusError && error.status === 404) {
        return [];
      }

      throw error;
    }
  }

  async reportSessionReview(threadId: string, proposalId: string, result: AiSessionReviewResult, authorize: AgentAuthorization): Promise<void> {
    const url = `${this.baseUrl}/session-reviews/${encodeURIComponent(threadId)}/${encodeURIComponent(proposalId)}`;

    await this.withAuthorization(authorize, Authorization => this.http.request(url, { method: 'PUT', body: result, headers: { Authorization } }));
  }

  async getRunLimits(authorize: (rejected?: string) => Promise<string | undefined>): Promise<AiRunLimits | undefined> {
    const request = (Authorization: string): Promise<unknown> => this.http.request(`${this.baseUrl}/me/run-limits`, {
      method: 'GET', headers: { Authorization },
    });
    const authorization = await authorize();

    if (!authorization) {
      return undefined;
    }

    let body: unknown;

    try {
      body = await request(authorization);
    }
    catch (error) {
      if (!(error instanceof HttpStatusError) || error.status !== 401) {
        throw error;
      }

      const renewed = await authorize(authorization);

      if (!renewed) {
        return undefined;
      }

      body = await request(renewed);
    }

    return parseRunLimits(body);
  }

  async* run({ threadId, prompt, account, chainId, authorize, signal, realmCallExecution, onAccepted }: AgentRunInput): AsyncGenerator<AgentStreamEvent> {
    const thread = `${this.baseUrl}/threads/${encodeURIComponent(threadId)}`;
    const messageId = createId();
    let authorization = '';
    const cancelRun = (runId: string): void => {
      this.http.request(`${thread}/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST', body: {}, headers: { Authorization: authorization } }).catch(() => undefined);
    };

    if (signal?.aborted) {
      return;
    }

    // Not tied to the stop signal: once sent, the server may accept the run and only its answer carries the id to cancel.
    const creating = this.withAuthorization(authorize, (Authorization) => {
      authorization = Authorization;

      return this.http.request<{ run_id?: unknown }>(`${thread}/runs`, {
        method: 'POST',
        headers: { Authorization },
        body: {
          assistant_id: this.assistantId,
          input: { messages: [{ role: 'user', content: prompt, id: messageId }] },
          // Chat's UI is English regardless of the device language.
          context: { account, chain_id: chainId, locale: 'en', ...(realmCallExecution && { realm_call_execution: realmCallExecution }) },
          stream_mode: ['values'],
        },
      }).catch((error: unknown) => {
        if (error instanceof HttpStatusError && error.status === 429) {
          throw new AgentRunRateLimitError(runRetryAt(error.headers?.get('Retry-After')));
        }

        throw error;
      });
    });
    const stopped = new Promise<'stopped'>((resolve) => {
      signal?.addEventListener('abort', () => resolve('stopped'), { once: true });
    });
    const run = await Promise.race([creating, stopped]);

    // Stopped while the run was being created: the screen is freed at once, and the run is ended on the server whenever it answers.
    if (run === 'stopped') {
      creating.then((late) => {
        if (isRecord(late) && typeof late.run_id === 'string' && late.run_id.trim() !== '') {
          cancelRun(late.run_id);
        }
      }).catch(() => undefined);
      return;
    }

    if (!isRecord(run) || typeof run.run_id !== 'string' || run.run_id.trim() === '') {
      throw new AppError(AppErrorCode.NETWORK_ERROR, 'The assistant did not start a reply');
    }

    const runId = run.run_id;
    const runPath = `${thread}/runs/${encodeURIComponent(runId)}`;

    // Stops the stream read when the caller stops or leaves, whichever comes first.
    const control = new AbortController();
    const forward = (): void => control.abort();
    const queue: AgentStreamEvent[] = [];
    const lookups = new Map<string, { address?: string } | null>();
    let nextMessage = 0;

    signal?.addEventListener('abort', forward, { once: true });

    if (signal?.aborted) {
      forward();
    }

    let wake: (() => void) | undefined;
    let finished = false;
    let failure: Error | undefined;
    let lastEventId = '0';
    let reconnects = 0;

    const notify = (): void => {
      wake?.();
      wake = undefined;
    };

    const onEvent = (event: SseEvent): void => {
      if (event.id) {
        lastEventId = event.id;
      }

      if (event.event === 'values') {
        const state = parseJson(event.data);

        if (isRecord(state) && Array.isArray(state.messages)) {
          if (nextMessage === 0) {
            const start = state.messages.findIndex((message: unknown) => isRecord(message) && message.type === 'human' && message.id === messageId);

            if (start === -1) {
              return;
            }

            nextMessage = start + 1;
          }

          for (; nextMessage < state.messages.length; nextMessage += 1) {
            appendMessageEvents(state.messages[nextMessage], queue, lookups);
          }
        }
      }
      else if (event.event === 'error') {
        const body = parseJson(event.data);

        failure = new AppError(AppErrorCode.NETWORK_ERROR, isRecord(body) && typeof body.message === 'string' ? body.message : 'The assistant could not finish its reply');
        finished = true;
      }
      else if (event.event === 'end') {
        const body = parseJson(event.data);

        if (!(isRecord(body) && body.status === 'success') && !failure) {
          failure = new AppError(AppErrorCode.NETWORK_ERROR, 'The assistant stopped before it finished its reply');
        }

        finished = true;
      }

      notify();
    };

    const read = async (): Promise<void> => {
      let refresh = false;
      let renewed = false;

      // A dropped stream is attached again after the last event received; the server replays what came after it.
      while (!finished) {
        try {
          if (refresh) {
            authorization = await authorize(authorization);
            refresh = false;
            renewed = true;
          }

          await this.transport({ url: `${runPath}/stream`, headers: { Authorization: authorization, 'Last-Event-ID': lastEventId }, signal: control.signal, onEvent });

          // A stream that closed without an end event was cut short.
          if (!finished) {
            throw new AppError(AppErrorCode.NETWORK_ERROR, 'The connection to the assistant closed early');
          }
        }
        catch (error) {
          const status = error instanceof HttpStatusError ? error.status : undefined;

          if (finished || refresh || isAbortError(error) || reconnects >= MAX_RECONNECTS
            || status === 403 || status === 404 || (status === 401 && renewed)) {
            failure ??= error instanceof Error ? error : new Error('The assistant connection failed');
            finished = true;
            break;
          }

          reconnects += 1;
          refresh = status === 401;
          await delay(this.reconnectDelayMs, control.signal);
        }
      }

      finished = true;
      notify();
    };

    try {
      onAccepted?.();
      const reading = read();

      for (;;) {
        const next = queue.shift();

        if (next) {
          yield next;
          continue;
        }

        if (finished) {
          break;
        }

        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }

      await reading;

      if (failure) {
        throw failure;
      }
    }
    finally {
      // Closing early (stop, leaving the chat) stops the reply on the server too.
      if (!finished || signal?.aborted) {
        cancelRun(runId);
      }

      control.abort();
      signal?.removeEventListener('abort', forward);
    }
  }

  private async withAuthorization<T>(authorize: AgentAuthorization, request: (authorization: string) => Promise<T>): Promise<T> {
    const authorization = await authorize();

    try {
      return await request(authorization);
    }
    catch (error) {
      if (!(error instanceof HttpStatusError) || error.status !== 401) {
        throw error;
      }

      return request(await authorize(authorization));
    }
  }
}
