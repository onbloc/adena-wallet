import { AppError, AppErrorCode } from '../../core/errors';
import { HttpClient } from '../http/http-client';
import { isAbortError, SseEvent, SseTransport } from './sse';

export interface AgentRunInput {
  threadId: string;
  prompt: string;
  // The wallet's public address and the chain the run reads; the server checks both against its own configuration.
  account: string;
  chainId: string;
  signal?: AbortSignal;
}

// What a run reports, in order: the model's text, the tools it called, and what they returned.
export type AgentStreamEvent
  = { type: 'text'; delta: string }
    | { type: 'tool-call'; id: string; name: string }
    // `artifact` is what the tool handed to the app and not to the model, e.g. an unsigned transaction proposal.
    | { type: 'tool-result'; id: string; name: string; content: string; artifact?: unknown; failed: boolean };

type Json = Record<string, unknown>;

// How often a dropped stream is picked up again where it stopped, before the run is reported as lost.
const MAX_RECONNECTS = 3;
const RECONNECT_DELAY_MS = 500;

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

// A message's text: a plain string, or the text blocks of a structured content.
const contentText = (content: unknown): string => {
  if (typeof content === 'string') {
    return content;
  }

  return Array.isArray(content)
    ? content.map(block => (isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? block.text : '')).join('')
    : '';
};

const parseJson = (data: string): unknown => {
  try {
    return JSON.parse(data) as unknown;
  }
  catch {
    return undefined;
  }
};

// One `messages` event is [message chunk, metadata]. A chunk may carry text, the start of a tool call, or a tool's result.
const toStreamEvents = (data: string): AgentStreamEvent[] => {
  const tuple = parseJson(data);
  const chunk: unknown = Array.isArray(tuple) ? tuple[0] : undefined;

  if (!isRecord(chunk)) {
    return [];
  }

  if (chunk.type === 'ToolMessageChunk' || chunk.type === 'tool') {
    return typeof chunk.tool_call_id === 'string' && typeof chunk.name === 'string'
      ? [{ type: 'tool-result', id: chunk.tool_call_id, name: chunk.name, content: contentText(chunk.content), artifact: chunk.artifact ?? undefined, failed: chunk.status === 'error' }]
      : [];
  }

  if (chunk.type !== 'AIMessageChunk' && chunk.type !== 'ai') {
    return [];
  }

  const events: AgentStreamEvent[] = [];
  const delta = contentText(chunk.content);

  if (delta !== '') {
    events.push({ type: 'text', delta });
  }

  // The id and name arrive with the first chunk of a call; later chunks only add arguments.
  for (const call of Array.isArray(chunk.tool_call_chunks) ? chunk.tool_call_chunks : []) {
    if (isRecord(call) && typeof call.id === 'string' && typeof call.name === 'string') {
      events.push({ type: 'tool-call', id: call.id, name: call.name });
    }
  }

  return events;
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

  async createThread(): Promise<string> {
    const thread = await this.http.request<{ thread_id?: unknown }>(`${this.baseUrl}/threads`, { method: 'POST', body: {} });

    if (typeof thread.thread_id !== 'string' || thread.thread_id === '') {
      throw new AppError(AppErrorCode.NETWORK_ERROR, 'The assistant did not start a conversation');
    }

    return thread.thread_id;
  }

  async* run({ threadId, prompt, account, chainId, signal }: AgentRunInput): AsyncGenerator<AgentStreamEvent> {
    const thread = `${this.baseUrl}/threads/${encodeURIComponent(threadId)}`;
    const run = await this.http.request<{ run_id?: unknown }>(`${thread}/runs`, {
      method: 'POST',
      body: {
        assistant_id: this.assistantId,
        input: { messages: [{ role: 'user', content: prompt }] },
        context: { account, chain_id: chainId },
        stream_mode: ['messages-tuple'],
      },
    });

    if (typeof run.run_id !== 'string' || run.run_id === '') {
      throw new AppError(AppErrorCode.NETWORK_ERROR, 'The assistant did not start a reply');
    }

    const runPath = `${thread}/runs/${encodeURIComponent(run.run_id)}`;
    // Stops the stream read when the caller stops or leaves, whichever comes first.
    const control = new AbortController();
    const forward = (): void => control.abort();
    const queue: AgentStreamEvent[] = [];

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

      if (event.event === 'messages') {
        queue.push(...toStreamEvents(event.data));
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
      // A dropped stream is attached again after the last event received; the server replays what came after it.
      while (!finished) {
        try {
          await this.transport({ url: `${runPath}/stream`, headers: { 'Last-Event-ID': lastEventId }, signal: control.signal, onEvent });

          // A stream that closed without an end event was cut short.
          if (!finished) {
            throw new AppError(AppErrorCode.NETWORK_ERROR, 'The connection to the assistant closed early');
          }
        }
        catch (error) {
          if (finished || isAbortError(error) || reconnects >= MAX_RECONNECTS) {
            failure ??= error instanceof Error ? error : new Error('The assistant connection failed');
            finished = true;
            break;
          }

          reconnects += 1;
          await delay(this.reconnectDelayMs, control.signal);
        }
      }

      finished = true;
      notify();
    };

    const reading = read();

    try {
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
        this.http.request(`${runPath}/cancel`, { method: 'POST', body: {} }).catch(() => undefined);
      }

      control.abort();
      signal?.removeEventListener('abort', forward);
    }
  }
}
