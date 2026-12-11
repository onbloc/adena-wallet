import { AppErrorCode } from '../../../../src/core/errors';
import { AgentServerClient, AgentStreamEvent } from '../../../../src/infrastructure/ai/agent-server.client';
import { SseEvent, SseRequest, SseTransport } from '../../../../src/infrastructure/ai/sse';
import { HttpClient, HttpRequest } from '../../../../src/infrastructure/http/http-client';

const BASE = 'https://ai.test';
const ACCOUNT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const META = { langgraph_node: 'model' };

// Events as the agent server sends them (recorded from an `adena` run on a scripted model).
const aiChunk = (fields: Record<string, unknown>): unknown => ({ content: '', type: 'AIMessageChunk', tool_calls: [], tool_call_chunks: [], ...fields });
const messages = (id: number, chunk: unknown): SseEvent => ({ event: 'messages', id: `run_event_${id}`, data: JSON.stringify([chunk, META]) });
const end = (id: number, status = 'success'): SseEvent => ({ event: 'end', id: `run_event_${id}`, data: JSON.stringify({ status }) });

const BALANCE = '{"assets":[{"asset_id":"ugnot","symbol":"GNOT","amount":"0","decimals":6,"vesting":null,"display":"0 GNOT"}],"complete":true}';
const FULL_RUN: SseEvent[] = [
  { event: 'metadata', id: 'run_event_1', data: '{"run_id":"run-1","attempt":1}' },
  { event: 'values', id: 'run_event_3', data: '{"messages":[]}' },
  messages(5, aiChunk({ tool_call_chunks: [{ name: 'get_balance', args: '{"scope":', id: 'call_1', index: 0 }] })),
  messages(7, aiChunk({ tool_call_chunks: [{ name: null, args: '"native"}', id: null, index: 0 }] })),
  messages(11, { content: BALANCE, type: 'ToolMessageChunk', name: 'get_balance', tool_call_id: 'call_1', status: 'success' }),
  messages(17, aiChunk({ content: 'You ' })),
  messages(19, aiChunk({ content: [{ type: 'text', text: 'hold GNOT.' }] })),
  end(27),
];

const setup = (script: SseEvent[][] | ((request: SseRequest, attempt: number) => Promise<void>)) => {
  const requests: { url: string; init?: HttpRequest }[] = [];
  const streams: SseRequest[] = [];
  const http = {
    request: jest.fn(async (url: string, init?: HttpRequest) => {
      requests.push({ url, init });

      if (url.endsWith('/threads')) {
        return { thread_id: 'thread-1' };
      }

      return url.endsWith('/runs') ? { run_id: 'run-1' } : {};
    }),
  };
  const transport: SseTransport = async (request) => {
    streams.push(request);

    if (typeof script === 'function') {
      return script(request, streams.length);
    }

    (script[streams.length - 1] ?? []).forEach(request.onEvent);
  };
  const client = new AgentServerClient(BASE, 'adena', http as unknown as HttpClient, transport, 0);
  const run = (signal?: AbortSignal) => client.run({ threadId: 'thread-1', prompt: 'What is my GNOT balance?', account: ACCOUNT, chainId: 'gnoland-1', signal });
  const collect = async (generator: AsyncGenerator<AgentStreamEvent>): Promise<AgentStreamEvent[]> => {
    const events: AgentStreamEvent[] = [];

    for await (const event of generator) {
      events.push(event);
    }

    return events;
  };

  return { client, requests, streams, run, collect };
};

describe('AgentServerClient', () => {
  it('starts a thread and reads its id', async () => {
    const { client, requests } = setup([]);

    await expect(client.createThread()).resolves.toBe('thread-1');
    expect(requests[0]).toEqual({ url: `${BASE}/threads`, init: { method: 'POST', body: {} } });
  });

  it('refuses a thread without an id', async () => {
    const client = new AgentServerClient(BASE, 'adena', { request: async () => ({}) as never }, async () => undefined);

    await expect(client.createThread()).rejects.toMatchObject({ code: AppErrorCode.NETWORK_ERROR });
  });

  it('starts a run for the wallet account and chain, and reads it as text, tool calls and tool results in order', async () => {
    const { run, collect, requests, streams } = setup([FULL_RUN]);

    await expect(collect(run())).resolves.toEqual([
      { type: 'tool-call', id: 'call_1', name: 'get_balance' },
      { type: 'tool-result', id: 'call_1', name: 'get_balance', content: BALANCE, failed: false, lookup: {} },
      { type: 'text', delta: 'You ' },
      { type: 'text', delta: 'hold GNOT.' },
    ]);
    expect(requests[0]).toEqual({
      url: `${BASE}/threads/thread-1/runs`,
      init: {
        method: 'POST',
        body: {
          assistant_id: 'adena',
          input: { messages: [{ role: 'user', content: 'What is my GNOT balance?' }] },
          context: { account: ACCOUNT, chain_id: 'gnoland-1' },
          stream_mode: ['messages-tuple'],
        },
      },
    });
    expect(streams[0].url).toBe(`${BASE}/threads/thread-1/runs/run-1/stream`);
    expect(streams[0].headers).toEqual({ 'Last-Event-ID': '0' });
  });

  it('marks a tool result the server flagged as an error', async () => {
    const failed = messages(5, { content: '{"error":"lookup_unavailable"}', type: 'ToolMessageChunk', name: 'get_balance', tool_call_id: 'c', status: 'error' });
    const { run, collect } = setup([[failed, end(7)]]);

    await expect(collect(run())).resolves.toEqual([{ type: 'tool-result', id: 'c', name: 'get_balance', content: '{"error":"lookup_unavailable"}', failed: true, lookup: null }]);
  });

  it('passes along what a tool handed to the app and not to the model, as the server sends it', async () => {
    const proposal = { id: 'p1', kind: 'transfer', messages: [{ type: '/bank.MsgSend' }] };
    const result = messages(5, { content: '{"status":"prepared"}', type: 'ToolMessageChunk', name: 'prepare_transfer', tool_call_id: 'c', status: 'success', artifact: proposal });
    const plain = messages(7, { content: BALANCE, type: 'ToolMessageChunk', name: 'get_balance', tool_call_id: 'd', status: 'success', artifact: null });
    const { run, collect } = setup([[result, plain, end(9)]]);

    await expect(collect(run())).resolves.toEqual([
      { type: 'tool-result', id: 'c', name: 'prepare_transfer', content: '{"status":"prepared"}', artifact: proposal, failed: false },
      { type: 'tool-result', id: 'd', name: 'get_balance', content: BALANCE, artifact: undefined, failed: false, lookup: null },
    ]);
  });

  it('fails with the server\'s message when the run reports an error', async () => {
    const { run } = setup([[
      messages(5, aiChunk({ content: 'Partial' })),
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
    expect(events).toEqual([{ type: 'text', delta: 'Partial' }]);
  });

  it('fails when the run ends without success', async () => {
    const { run, collect } = setup([[end(5, 'interrupted')]]);

    await expect(collect(run())).rejects.toThrow('stopped before it finished');
  });

  it('picks the stream up again after the last event received when it closes early, without repeating anything', async () => {
    const { run, collect, streams } = setup([FULL_RUN.slice(0, 5), FULL_RUN.slice(5)]);

    await expect(collect(run())).resolves.toEqual([
      { type: 'tool-call', id: 'call_1', name: 'get_balance' },
      { type: 'tool-result', id: 'call_1', name: 'get_balance', content: BALANCE, failed: false, lookup: {} },
      { type: 'text', delta: 'You ' },
      { type: 'text', delta: 'hold GNOT.' },
    ]);
    expect(streams.map(stream => stream.headers)).toEqual([{ 'Last-Event-ID': '0' }, { 'Last-Event-ID': 'run_event_11' }]);
  });

  it('binds interleaved lookup arguments to the right results across a reconnect', async () => {
    const external = 'g1manfred47kzduec920z88wfr64ylksmdcedlf5';
    const first = messages(5, aiChunk({
      id: 'model-1',
      tool_call_chunks: [
        { id: 'nft', name: 'get_nfts', index: 0, args: `{"address":"${external.slice(0, 15)}` },
        { id: 'balance', name: 'get_balance', index: 1, args: '{"address":"' },
      ],
    }));
    const continuation = messages(7, aiChunk({
      id: 'model-1',
      tool_call_chunks: [
        { id: null, name: null, index: 1, args: `${ACCOUNT}","scope":"native"}` },
        { id: null, name: null, index: 0, args: `${external.slice(15)}"}` },
      ],
    }));
    const result = (seq: number, name: string, id: string): SseEvent =>
      messages(seq, { type: 'ToolMessageChunk', name, tool_call_id: id, content: '{}', status: 'success' });
    const { run, collect } = setup([[first], [continuation, result(9, 'get_balance', 'balance'), result(10, 'get_nfts', 'nft'), end(11)]]);

    expect((await collect(run())).filter(event => event.type === 'tool-result')).toEqual([
      expect.objectContaining({ name: 'get_balance', lookup: { address: ACCOUNT } }),
      expect.objectContaining({ name: 'get_nfts', lookup: { address: external } }),
    ]);
  });

  it('does not assign a result to an invalid address from a complete tool call', async () => {
    const call = messages(5, { id: 'model-1', type: 'ai', tool_calls: [{ id: 'nft', name: 'get_nfts', args: { address: 'not-a-wallet' } }] });
    const result = messages(7, { type: 'tool', name: 'get_nfts', tool_call_id: 'nft', content: '{}', status: 'success' });
    const { run, collect } = setup([[call, result, end(9)]]);

    expect(await collect(run())).toContainEqual(expect.objectContaining({ type: 'tool-result', lookup: null }));
  });

  it('gives up after a few failed reconnects', async () => {
    const { run, collect, streams } = setup(async () => {
      throw new Error('offline');
    });

    await expect(collect(run())).rejects.toThrow('offline');
    expect(streams).toHaveLength(4);
  });

  it('stops reading and cancels the run on the server when the caller aborts', async () => {
    const controller = new AbortController();
    const { run, requests } = setup(async (request) => {
      request.onEvent(messages(5, aiChunk({ content: 'Hello' })));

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
    expect(requests.at(-1)).toEqual({ url: `${BASE}/threads/thread-1/runs/run-1/cancel`, init: { method: 'POST', body: {} } });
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
