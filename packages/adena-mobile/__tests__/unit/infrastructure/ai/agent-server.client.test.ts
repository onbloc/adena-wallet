import { AppErrorCode } from '../../../../src/core/errors';
import { AgentRunRateLimitError, AgentServerClient, AgentStreamEvent } from '../../../../src/infrastructure/ai/agent-server.client';
import { SseEvent, SseRequest, SseTransport } from '../../../../src/infrastructure/ai/sse';
import { HttpClient, HttpRequest, HttpStatusError } from '../../../../src/infrastructure/http/http-client';

const BASE = 'https://ai.test';
const ACCOUNT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const FOREIGN = 'g12dz0vh9gk50wsjc7jvefs7l8fafraalcrvtypr';
const TOKEN = 'Bearer current';
const AUTH_HEADERS = { Authorization: TOKEN };
const authorize = async (rejected?: string): Promise<string> => rejected ? 'Bearer renewed' : TOKEN;
const values = (id: number, ...messages: unknown[]): SseEvent => ({
  event: 'values',
  id: `run_event_${id}`,
  data: JSON.stringify({ messages: [{ type: 'human', id: 'CURRENT_TURN' }, ...messages] }),
});
const end = (id: number, status = 'success'): SseEvent => ({ event: 'end', id: `run_event_${id}`, data: JSON.stringify({ status }) });

const BALANCE = '{"assets":[{"asset_id":"ugnot","symbol":"GNOT","amount":"0","decimals":6,"vesting":null,"display":"0 GNOT"}],"complete":true}';
const CALL = { type: 'ai', content: 'Unverified preamble', tool_calls: [{ name: 'get_balance', args: { address: FOREIGN }, id: 'call_1' }] };
const RESULT = { content: BALANCE, type: 'tool', name: 'get_balance', tool_call_id: 'call_1', status: 'success' };
const FULL_RUN = [
  { event: 'values', id: 'run_event_1', data: '{"messages":[{"type":"ai","content":"An old answer"}]}' },
  values(5, CALL),
  values(11, CALL, RESULT),
  { event: 'messages', id: 'run_event_17', data: '[{"type":"AIMessageChunk","content":"Unverified draft"},{}]' },
  values(19, CALL, RESULT, { type: 'ai', content: [{ type: 'text', text: 'You hold GNOT.' }] }),
  end(27),
];

const setup = (script: SseEvent[][] | ((request: SseRequest, attempt: number) => Promise<void>)) => {
  const requests: { url: string; init?: HttpRequest }[] = [];
  const streams: SseRequest[] = [];
  let messageId = '';
  const http = {
    request: jest.fn(async (url: string, init?: HttpRequest): Promise<unknown> => {
      requests.push({ url, init });

      if (url.endsWith('/threads')) {
        return { thread_id: 'thread-1' };
      }

      if (url.endsWith('/runs')) {
        const body = init?.body as { input: { messages: { id: string }[] } };

        messageId = body.input.messages[0].id;
      }

      return url.endsWith('/runs') ? { run_id: 'run-1' } : {};
    }),
  };
  const transport: SseTransport = async (request) => {
    streams.push(request);
    const emit: SseRequest['onEvent'] = event => request.onEvent({ ...event, data: event.data.replace('CURRENT_TURN', messageId) });

    if (typeof script === 'function') {
      return script({ ...request, onEvent: emit }, streams.length);
    }

    (script[streams.length - 1] ?? []).forEach(emit);
  };
  const client = new AgentServerClient(BASE, 'gnoland', http as unknown as HttpClient, transport, 0);
  const run = (signal?: AbortSignal, onAccepted?: () => void) => client.run({ threadId: 'thread-1', prompt: 'What is my GNOT balance?', account: ACCOUNT, chainId: 'gnoland-1', authorize, signal, onAccepted });
  const collect = async (generator: AsyncGenerator<AgentStreamEvent>): Promise<AgentStreamEvent[]> => {
    const events: AgentStreamEvent[] = [];

    for await (const event of generator) {
      events.push(event);
    }

    return events;
  };

  return { client, http, requests, streams, run, collect };
};

describe('AgentServerClient', () => {
  it('starts a thread and reads its id', async () => {
    const { client, requests } = setup([]);

    await expect(client.createThread(authorize)).resolves.toBe('thread-1');
    expect(requests[0]).toEqual({ url: `${BASE}/threads`, init: { method: 'POST', body: {}, headers: AUTH_HEADERS } });
  });

  it('refuses a thread without an id', async () => {
    const client = new AgentServerClient(BASE, 'gnoland', { request: async () => ({}) as never }, async () => undefined);

    await expect(client.createThread(authorize)).rejects.toMatchObject({ code: AppErrorCode.NETWORK_ERROR });
  });

  it('gets daily limits using Bearer auth and accepts usage above a lowered limit', async () => {
    const { client, http } = setup([]);

    http.request.mockResolvedValueOnce({ unlimited: false, limit: 5, used: 7, remaining: 0, resets_at: '2026-12-16T00:00:00+00:00' });

    await expect(client.getRunLimits(authorize)).resolves.toEqual({
      unlimited: false, limit: 5, used: 7, remaining: 0, resetsAt: Date.UTC(2026, 11, 16),
    });
    expect(http.request).toHaveBeenCalledWith(`${BASE}/me/run-limits`, { method: 'GET', headers: AUTH_HEADERS });
  });

  it.each([
    null,
    { unlimited: 'true' },
    { unlimited: false, limit: 5, used: 1, remaining: 3, resets_at: '2026-12-16T00:00:00Z' },
    { unlimited: false, limit: 5, used: -1, remaining: 6, resets_at: '2026-12-16T00:00:00Z' },
    { unlimited: false, limit: 5, used: 1, remaining: 4, resets_at: '2026-12-16' },
  ])('rejects invalid daily limits: %j', async (body) => {
    const { client, http } = setup([]);

    http.request.mockResolvedValueOnce(body);

    await expect(client.getRunLimits(authorize)).rejects.toMatchObject({ code: AppErrorCode.NETWORK_ERROR });
  });

  it('notifies acceptance before opening the SSE stream', async () => {
    const order: string[] = [];
    const { collect, run } = setup(async (stream) => {
      order.push('stream');
      stream.onEvent(end(1));
    });

    await collect(run(undefined, () => {
      order.push('accepted');
    }));

    expect(order).toEqual(['accepted', 'stream']);
  });

  it('does not notify acceptance without a run id', async () => {
    const { http, run, streams } = setup([]);
    const onAccepted = jest.fn();

    http.request.mockResolvedValueOnce({ run_id: '' });

    await expect(run(undefined, onAccepted).next()).rejects.toMatchObject({ code: AppErrorCode.NETWORK_ERROR });
    expect(onAccepted).not.toHaveBeenCalled();
    expect(streams).toEqual([]);
  });

  it.each([
    ['60', 1_700_000_060_000],
    ['0', 1_700_000_000_000],
    [null, undefined],
    ['', undefined],
    ['-30', undefined],
    ['1.5', undefined],
    ['1e2', undefined],
    ['Wed, 21 Oct 2015 07:28:00 GMT', undefined],
    ['999999999999999999', undefined],
  ])('rejects a new run without retrying when Retry-After is %s', async (header, retryAt) => {
    const { http, run, streams } = setup([]);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);

    http.request.mockRejectedValueOnce(new HttpStatusError(429, { error: 'rate_limit_exceeded' }, undefined, {
      get: name => name.toLowerCase() === 'retry-after' ? header : null,
    }));

    try {
      const onAccepted = jest.fn();
      const pending = run(undefined, onAccepted).next();

      await expect(pending).rejects.toBeInstanceOf(AgentRunRateLimitError);
      expect(onAccepted).not.toHaveBeenCalled();
      await expect(pending).rejects.toMatchObject({ retryAt });
      expect(http.request).toHaveBeenCalledTimes(1);
      expect(http.request).toHaveBeenCalledWith(`${BASE}/threads/thread-1/runs`, expect.objectContaining({ method: 'POST' }));
      expect(streams).toEqual([]);
    }
    finally {
      clock.mockRestore();
    }
  });

  it('reports a new-run limit without a deadline when the response has no headers', async () => {
    const { http, run } = setup([]);

    http.request.mockRejectedValueOnce(new HttpStatusError(429));

    await expect(run().next()).rejects.toMatchObject({ retryAt: undefined });
  });

  it('leaves a 429 from authorization or thread creation as its original HTTP error', async () => {
    const { client, http } = setup([]);
    const error = new HttpStatusError(429);
    const denied = client.run({
      threadId: 'thread-1',
      prompt: 'Hello',
      account: ACCOUNT,
      chainId: 'gnoland-1',
      authorize: async () => { throw error; },
    });

    await expect(denied.next()).rejects.toBe(error);
    expect(http.request).not.toHaveBeenCalled();

    http.request.mockRejectedValueOnce(error);
    await expect(client.createThread(authorize)).rejects.toBe(error);
  });

  it('starts a run for the wallet account and chain, and reads it as text, tool calls and tool results in order', async () => {
    const { run, collect, requests, streams } = setup([FULL_RUN]);

    await expect(collect(run())).resolves.toEqual([
      { type: 'tool-call', id: 'call_1', name: 'get_balance' },
      { type: 'tool-result', id: 'call_1', name: 'get_balance', content: BALANCE, failed: false, lookup: { address: FOREIGN } },
      { type: 'text', delta: 'You hold GNOT.' },
    ]);
    expect(requests[0]).toEqual({
      url: `${BASE}/threads/thread-1/runs`,
      init: {
        method: 'POST',
        headers: AUTH_HEADERS,
        body: {
          assistant_id: 'gnoland',
          input: { messages: [{ role: 'user', content: 'What is my GNOT balance?', id: expect.any(String) }] },
          context: { account: ACCOUNT, chain_id: 'gnoland-1', locale: 'en' },
          stream_mode: ['values'],
        },
      },
    });
    expect(streams[0].url).toBe(`${BASE}/threads/thread-1/runs/run-1/stream`);
    expect(streams[0].headers).toEqual({ ...AUTH_HEADERS, 'Last-Event-ID': '0' });
  });

  it('forwards the explicit realm signer and reports a confirmed session result using wallet authorization', async () => {
    const { client, collect, requests } = setup([[end(1)]]);
    const hash = 'a'.repeat(64);

    await collect(client.run({ threadId: 'thread-1', prompt: 'Call Increment', account: ACCOUNT, chainId: 'onyx-1', authorize, realmCallExecution: 'session' }));
    await client.reportSessionReview('thread-1', 'proposal-1', { status: 'confirmed', tx_hash: hash }, authorize);

    expect(requests).toEqual([
      expect.objectContaining({ init: expect.objectContaining({ body: expect.objectContaining({ context: { account: ACCOUNT, chain_id: 'onyx-1', locale: 'en', realm_call_execution: 'session' } }) }) }),
      { url: `${BASE}/session-reviews/thread-1/proposal-1`, init: { method: 'PUT', body: { status: 'confirmed', tx_hash: hash }, headers: AUTH_HEADERS } },
    ]);
  });

  it('marks a tool result the server flagged as an error', async () => {
    const failed = values(5, { ...RESULT, content: '{"error":"lookup_unavailable"}', status: 'error' });
    const { run, collect } = setup([[failed, end(7)]]);

    await expect(collect(run())).resolves.toEqual([{ type: 'tool-result', id: 'call_1', name: 'get_balance', content: '{"error":"lookup_unavailable"}', failed: true, lookup: null }]);
  });

  it('passes along what a tool handed to the app and not to the model, as the server sends it', async () => {
    const proposal = { id: 'p1', kind: 'transfer', messages: [{ type: '/bank.MsgSend' }] };
    const snapshot = values(7,
      { content: '{"status":"prepared"}', type: 'tool', name: 'prepare_transfer', tool_call_id: 'c', status: 'success', artifact: proposal },
      { ...RESULT, artifact: null });
    const { run, collect } = setup([[snapshot, end(9)]]);

    await expect(collect(run())).resolves.toEqual([
      { type: 'tool-result', id: 'c', name: 'prepare_transfer', content: '{"status":"prepared"}', artifact: proposal, failed: false },
      { type: 'tool-result', id: 'call_1', name: 'get_balance', content: BALANCE, artifact: undefined, failed: false, lookup: null },
    ]);
  });

  it('fails with the server\'s message when the run reports an error', async () => {
    const { run } = setup([[
      values(5, CALL),
      { event: 'error', id: 'run_event_7', data: '{"error":"ValueError","message":"ValueError: execution failed"}' },
      end(9, 'error'),
    ]]);
    const events: AgentStreamEvent[] = [];
    const reading = (async () => {
      for await (const event of run()) {
        events.push(event);
      }
    })();

    await expect(reading).rejects.toThrow('ValueError: execution failed');
    expect(events).toEqual([{ type: 'tool-call', id: 'call_1', name: 'get_balance' }]);
  });

  it('fails when the run ends without success', async () => {
    const { run, collect } = setup([[end(5, 'interrupted')]]);

    await expect(collect(run())).rejects.toThrow('stopped before it finished');
  });

  it('picks the stream up again after the last event received when it closes early, without repeating anything', async () => {
    const { run, collect, streams } = setup([FULL_RUN.slice(0, 3), FULL_RUN.slice(2)]);

    await expect(collect(run())).resolves.toEqual([
      { type: 'tool-call', id: 'call_1', name: 'get_balance' },
      { type: 'tool-result', id: 'call_1', name: 'get_balance', content: BALANCE, failed: false, lookup: { address: FOREIGN } },
      { type: 'text', delta: 'You hold GNOT.' },
    ]);
    expect(streams.map(stream => stream.headers)).toEqual([{ ...AUTH_HEADERS, 'Last-Event-ID': '0' }, { ...AUTH_HEADERS, 'Last-Event-ID': 'run_event_11' }]);
  });

  it('resumes the same run with a renewed bearer token after a 401', async () => {
    const { run, collect, streams, requests } = setup(async ({ onEvent }, attempt) => {
      if (attempt === 1) {
        onEvent(FULL_RUN[1]);
        return;
      }

      if (attempt === 2) {
        throw new HttpStatusError(401);
      }

      FULL_RUN.slice(2).forEach(onEvent);
    });

    await expect(collect(run())).resolves.toContainEqual({ type: 'text', delta: 'You hold GNOT.' });
    expect(requests).toHaveLength(1);
    expect(streams.map(stream => stream.headers)).toEqual([
      { ...AUTH_HEADERS, 'Last-Event-ID': '0' },
      { ...AUTH_HEADERS, 'Last-Event-ID': 'run_event_5' },
      { Authorization: 'Bearer renewed', 'Last-Event-ID': 'run_event_5' },
    ]);
  });

  it('gives up after a few failed reconnects', async () => {
    const { run, collect, streams } = setup(async () => {
      throw new Error('offline');
    });

    await expect(collect(run())).rejects.toThrow('offline');
    expect(streams).toHaveLength(4);
  });

  it('frees the caller at once when stopped during run creation, and cancels the run once the server answers', async () => {
    const { http, requests, streams, run, collect } = setup([]);
    const controller = new AbortController();
    const created = Promise.withResolvers<unknown>();
    const cancelled = Promise.withResolvers<void>();

    http.request
      .mockImplementationOnce(async (url: string, init?: HttpRequest) => {
        requests.push({ url, init });
        return created.promise;
      })
      .mockImplementationOnce(async (url: string, init?: HttpRequest) => {
        requests.push({ url, init });
        cancelled.resolve();
        return {};
      });

    const reading = collect(run(controller.signal));

    await Promise.resolve();
    controller.abort();
    await expect(reading).resolves.toEqual([]);
    expect(streams).toHaveLength(0);
    expect(requests).toHaveLength(1);

    created.resolve({ run_id: 'run-1' });
    await cancelled.promise;
    expect(requests.at(-1)).toEqual({ url: `${BASE}/threads/thread-1/runs/run-1/cancel`, init: { method: 'POST', body: {}, headers: AUTH_HEADERS } });
  });

  it('sends nothing when already stopped', async () => {
    const { requests, run, collect } = setup([]);
    const controller = new AbortController();

    controller.abort();
    await expect(collect(run(controller.signal))).resolves.toEqual([]);
    expect(requests).toHaveLength(0);
  });

  it('stops reading and cancels the run on the server when the caller aborts', async () => {
    const controller = new AbortController();
    const { run, requests } = setup(async (request) => {
      request.onEvent(values(5, { type: 'ai', content: 'Hello' }));

      await new Promise<void>((_resolve, reject) => {
        request.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
    });
    const seen: AgentStreamEvent[] = [];
    const reading = (async () => {
      for await (const event of run(controller.signal)) {
        seen.push(event);
        controller.abort();
      }
    })();

    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    expect(seen).toEqual([{ type: 'text', delta: 'Hello' }]);
    expect(requests.at(-1)).toEqual({ url: `${BASE}/threads/thread-1/runs/run-1/cancel`, init: { method: 'POST', body: {}, headers: AUTH_HEADERS } });
  });

  it('cancels the run on the server when the caller stops reading early', async () => {
    // The stream stays open after its first events, as a reply still being written does.
    const { run, requests, streams } = setup(async (request) => {
      FULL_RUN.slice(0, 3).forEach(request.onEvent);

      await new Promise<void>((_resolve, reject) => {
        request.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
    });

    for await (const event of run()) {
      expect(event.type).toBe('tool-call');
      break;
    }

    expect(requests.at(-1)?.url).toBe(`${BASE}/threads/thread-1/runs/run-1/cancel`);
    expect(streams[0].signal?.aborted).toBe(true);
  });
});
