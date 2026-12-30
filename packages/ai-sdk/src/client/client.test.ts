import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';

import { readProposal } from '../proposal/read-proposal';
import { TransactionRequest } from '../proposal/transaction';
import answerCards from '../testing/answer-cards.json';
import {
  artifact,
  challengeFor,
  identity,
  MemoryTokenStore,
  NOW,
  ORIGIN,
  OWNER,
  sse,
  toolMessage,
} from '../testing/fixtures';
import progressEvents from '../testing/progress-events.json';
import { ChatEvent } from './chat';
import { AdenaAi, AdenaAiOptions, createAdenaAi } from './create-adena-ai';
import { contentText } from './messages';

interface Call {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: unknown;
}

type Route = (response: ServerResponse, call: Call) => void;

const human = { type: 'human', id: 'h1', content: '잔액 알려줘' };
const answer = { type: 'ai', id: 'a1', content: [{ type: 'text', text: '1 GNOT 있어요' }] };
const delta = (text: string): unknown => [{ type: 'AIMessageChunk', id: 'a1', content: text }, {}];
const run = { threadId: 'thread-1', runId: 'run-1' };
const RUN_STREAM = 'POST /threads/thread-1/runs/stream';
const RESUME_STREAM = 'GET /threads/thread-1/runs/run-1/stream';
const RUN = 'GET /threads/thread-1/runs/run-1';

const json = (value: unknown, status = 200, headers: Record<string, string> = {}): Route =>
  (response) => {
    response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    response.end(JSON.stringify(value));
  };
/** Sends the events, then ends the response, cuts it or leaves it open. */
const stream = (events: string[], finish: 'end' | 'cut' | 'open' = 'end'): Route =>
  (response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    response.write(`: heartbeat\r\n\r\n${events.join('')}`, () => {
      if (finish === 'end') response.end();
      if (finish === 'cut') response.destroy();
    });
  };

describe('AI service client over HTTP', () => {
  let server: Server;
  let calls: Call[];
  let routes: Record<string, Route[]>;
  let ai: AdenaAi;

  const start = async (): Promise<void> => {
    calls = [];
    routes = {
      'POST /auth/challenge': [json(challengeFor(OWNER))],
      'POST /auth/verify': [json({ access_token: 'token', token_type: 'Bearer', expires_in: 3600 })],
      'POST /threads': [json({ thread_id: 'thread-1' })],
      'GET /threads/thread-1': [json({ thread_id: 'thread-1' })],
    };
    server = createServer(async (request, response) => {
      let text = '';
      for await (const chunk of request) text += chunk;
      const call = {
        method: request.method ?? '',
        path: request.url ?? '',
        headers: request.headers,
        body: text ? JSON.parse(text) as unknown : null,
      };
      calls.push(call);
      // The last route of a path answers every further request.
      const queue = routes[`${call.method} ${call.path}`] ?? [json({}, 404)];
      (queue.length > 1 ? queue.shift() as Route : queue[0])(response, call);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    ai = createClient();
  };

  const createClient = (options: Partial<AdenaAiOptions> = {}): AdenaAi =>
    createAdenaAi({
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
      origin: ORIGIN,
      tokenStore: new MemoryTokenStore(),
      signLogin: async () => ({ signed: {}, signature: { pubKey: {}, signature: 'sig' } }),
      handlers: {},
      now: () => NOW,
      requestTimeoutMs: 1_000,
      streamIdleTimeoutMs: 100,
      reconnectDelaysMs: [1, 1, 1],
      ...options,
    });

  beforeEach(start);

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });

  const count = (route: string): number =>
    calls.filter(call => `${call.method} ${call.path}` === route).length;

  const collect = async (
    events: AsyncGenerator<ChatEvent>,
    onEvent: (event: ChatEvent) => void = () => undefined,
  ): Promise<ChatEvent[]> => {
    const collected: ChatEvent[] = [];
    for await (const event of events) {
      collected.push(event);
      onEvent(event);
    }
    return collected;
  };

  const lastMessages = (events: ChatEvent[]): unknown =>
    events.flatMap(event => event.type === 'messages' ? [event.messages] : []).pop();

  it('names a thread by its title and sends the whole text', async () => {
    routes[RUN_STREAM] = [stream([sse('end', { status: 'success' }, 1)])];
    await collect(ai.chat.send(identity, { text: 'Pay jin\n\nRecipient: jin', title: 'Pay jin' }));
    expect(calls.find(({ path }) => path === '/threads')?.body).toEqual({ metadata: { title: 'Pay jin', wallet_result: { state: 'viewed' } } });
    expect(calls.find(({ path }) => path === '/threads/thread-1/runs/stream')?.body).toMatchObject({
      input: { messages: [{ type: 'human', content: 'Pay jin\n\nRecipient: jin' }] },
    });
  });

  it('starts a thread and streams the answer and the proposal', async () => {
    routes[RUN_STREAM] = [stream([
      sse('metadata', { run_id: 'run-1', attempt: 1 }, 1),
      sse('values', { messages: [human] }, 2),
      sse('messages', delta('1 GN'), 3),
      sse('messages', delta('OT'), 4),
      sse('values', { messages: [human, toolMessage, answer] }, 5),
      sse('end', { status: 'success' }, 6),
    ])];
    const events = await collect(ai.chat.send(identity, { text: ' 잔액\n알려줘 ', locale: 'ko', timezone: 'Asia/Seoul' }));

    expect(events.map(({ type }) => type)).toEqual([
      'thread', 'run', 'messages', 'messages', 'messages', 'messages', 'end',
    ]);
    expect(events[1]).toEqual({ type: 'run', ...run });
    expect(events[4]).toEqual({
      type: 'messages',
      messages: [
        { kind: 'user', id: 'h1', text: '잔액 알려줘' },
        { kind: 'assistant', id: 'a1', text: '1 GNOT' },
      ],
    });
    expect(events[events.length - 1]).toEqual({ type: 'end', status: 'success', needsReload: false });
    expect(lastMessages(events)).toMatchObject([
      { kind: 'user' },
      { kind: 'proposal', id: 'tool-1', proposal: { status: 'valid', request: { proposalId: artifact.id } } },
      { kind: 'assistant', text: '1 GNOT 있어요' },
    ]);

    expect(calls.find(({ path }) => path === '/threads')?.body).toEqual({ metadata: { title: '잔액 알려줘', wallet_result: { state: 'viewed' } } });
    const started = calls.find(({ path }) => path === '/threads/thread-1/runs/stream');
    expect(started?.headers.authorization).toBe('Bearer token');
    expect(started?.body).toEqual({
      assistant_id: 'gnoland',
      input: { messages: [{ type: 'human', content: ' 잔액\n알려줘 ' }] },
      context: { account: OWNER, chain_id: 'onyx-1', locale: 'ko', timezone: 'Asia/Seoul' },
      stream_mode: ['values', 'messages-tuple', 'custom'],
      on_disconnect: 'continue',
    });
  });

  it('continues a cut stream from the last event and ignores replayed ones', async () => {
    routes[RUN_STREAM] = [stream([
      sse('metadata', { run_id: 'run-1' }, 1),
      sse('messages', delta('Hello '), 2),
    ], 'cut')];
    routes[RESUME_STREAM] = [stream([
      sse('metadata', { run_id: 'run-1' }, 1),
      sse('messages', delta('Hello '), 2),
      sse('messages', delta('world'), 3),
      sse('end', { status: 'success' }, 4),
    ])];
    const events = await collect(ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' }));

    expect(lastMessages(events)).toEqual([{ kind: 'assistant', id: 'a1', text: 'Hello world' }]);
    expect(events[events.length - 1]).toEqual({ type: 'end', status: 'success', needsReload: true });
    expect(calls.find(({ path }) => path.endsWith('/run-1/stream'))?.headers['last-event-id']).toBe('run-1_event_2');
    expect(count(RUN_STREAM)).toBe(1);
  });

  it('reconnects when an open stream falls silent', async () => {
    routes[RUN_STREAM] = [stream([sse('metadata', { run_id: 'run-1' }, 1)], 'open')];
    routes[RESUME_STREAM] = [stream([sse('end', { status: 'interrupted' }, 2)])];
    const events = await collect(ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' }));
    expect(events.map(({ type }) => type)).toEqual(['run', 'reconnecting', 'end']);
  });

  it('asks for the run status when a finished run has no events left', async () => {
    routes[RUN_STREAM] = [stream([sse('metadata', { run_id: 'run-1' }, 1)])];
    routes[RESUME_STREAM] = [stream([])];
    routes[RUN] = [json({ run_id: 'run-1', status: 'success' })];
    const events = await collect(ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' }));
    expect(events[events.length - 1]).toEqual({ type: 'end', status: 'success', needsReload: true });
  });

  it('stops reconnecting to a run that makes no progress', async () => {
    routes[RESUME_STREAM] = [stream([sse('error', { error: 'E', message: 'execution failed' })])];
    routes[RUN] = [json({ run_id: 'run-1', status: 'running' })];
    await expect(collect(ai.chat.resume(identity, run)))
      .rejects.toMatchObject({ kind: 'network', runMayExist: true });
    expect(count(RESUME_STREAM)).toBe(4);
  });

  it.each([
    ['the connection drops before a response', ((response): void => {
      response.destroy();
    }) as Route, { kind: 'network', runMayExist: true }],
    ['the stream drops before the run id', stream([], 'cut'), { kind: 'network', runMayExist: true }],
    ['the server fails', json({}, 503), { kind: 'unavailable', runMayExist: true }],
    ['the limit is reached', json({}, 429, { 'Retry-After': '42' }), {
      kind: 'rate_limited', retryAfterSeconds: 42, runMayExist: false,
    }],
  ])('never sends the message again when %s', async (_, route, expected) => {
    routes[RUN_STREAM] = [route];
    await expect(collect(ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' })))
      .rejects.toMatchObject(expected);
    expect(count(RUN_STREAM)).toBe(1);
  });

  it.each([
    ['a refused reconnect', [sse('metadata', { run_id: 'run-1' }, 1)], json({}, 403), 'forbidden'],
    ['a malformed event', [sse('metadata', { run_id: 'run-1' }, 1), 'event: values\ndata: {\n\n'], json({}), 'invalid_response'],
  ])('reports that the run may exist after %s', async (_, events, resumed, kind) => {
    routes[RUN_STREAM] = [stream(events)];
    routes[RESUME_STREAM] = [resumed];
    await expect(collect(ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' })))
      .rejects.toMatchObject({ kind, runMayExist: true });
  });

  it('reports that the run may exist when the answer is not an event stream', async () => {
    routes[RUN_STREAM] = [json({})];
    await expect(collect(ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' })))
      .rejects.toMatchObject({ kind: 'invalid_response', runMayExist: true });
  });

  it('does not claim a run exists when signing in failed', async () => {
    routes['POST /auth/challenge'] = [json({}, 503)];
    await expect(collect(ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' })))
      .rejects.toMatchObject({ kind: 'unavailable', runMayExist: false });
  });

  it('does not follow a redirect with the message', async () => {
    routes[RUN_STREAM] = [json({}, 307, { Location: '/threads/thread-1/runs/stream' })];
    await expect(collect(ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' }))).rejects.toThrow();
    expect(count(RUN_STREAM)).toBe(1);
  });

  it('replays the rest of the answer when the run finished during a failed reconnect', async () => {
    routes[RUN_STREAM] = [stream([
      sse('metadata', { run_id: 'run-1' }, 1),
      sse('messages', delta('Hel'), 2),
    ], 'cut')];
    routes[RESUME_STREAM] = [json({}, 503), stream([
      sse('messages', delta('lo'), 3),
      sse('values', { messages: [human, { type: 'ai', id: 'a1', content: 'Hello' }] }, 4),
      sse('end', { status: 'success' }, 5),
    ])];
    routes[RUN] = [json({ run_id: 'run-1', status: 'success' })];
    const events = await collect(ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' }));
    expect(lastMessages(events)).toMatchObject([{ kind: 'user' }, { text: 'Hello' }]);
    expect(events[events.length - 1]).toEqual({ type: 'end', status: 'success', needsReload: false });
  });

  it('does not join text across lost events', async () => {
    routes[RUN_STREAM] = [stream([
      sse('metadata', { run_id: 'run-1' }, 1),
      sse('messages', delta('A'), 2),
    ], 'cut')];
    routes[RESUME_STREAM] = [stream([
      sse('messages', delta('D'), 5),
      sse('end', { status: 'success' }, 6),
    ])];
    const events = await collect(ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' }));
    expect(lastMessages(events)).toEqual([{ kind: 'assistant', id: 'a1', text: 'A' }]);
    expect(events[events.length - 1]).toMatchObject({ type: 'end', needsReload: true });
  });

  it('keeps text of a message that a state in between left out', async () => {
    routes[RESUME_STREAM] = [stream([
      sse('messages', delta('Hel'), 1),
      sse('values', { messages: [human] }, 2),
      sse('messages', delta('lo'), 3),
      sse('end', { status: 'success' }, 4),
    ])];
    const events = await collect(ai.chat.resume(identity, run));
    expect(lastMessages(events)).toMatchObject([{ kind: 'user' }, { text: 'Hello' }]);
  });

  it('does not sign in again for a stream that drops after signing out', async () => {
    routes[RUN_STREAM] = [stream([sse('metadata', { run_id: 'run-1' }, 1)], 'open')];
    const events = ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' });
    await expect((async (): Promise<void> => {
      for await (const { type } of events) if (type === 'run') await ai.signOut(identity);
    })()).rejects.toMatchObject({ kind: 'signed_out' });
    expect(count('POST /auth/verify')).toBe(1);
  });

  it('closes the connection when the caller stops reading', async () => {
    const closed = new Promise<void>((resolve) => {
      routes[RUN_STREAM] = [(response, call): void => {
        response.on('close', resolve);
        stream([sse('metadata', { run_id: 'run-1' }, 1)], 'open')(response, call);
      }];
    });
    for await (const { type } of ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' })) {
      if (type === 'run') break;
    }
    await closed;
  });

  it('times out a request that gets no response', async () => {
    routes['GET /me/run-limits'] = [(): void => undefined];
    await expect(ai.getRunLimits(identity)).rejects.toMatchObject({ kind: 'network' });
  });

  it('sends the message again only after a 401', async () => {
    routes[RUN_STREAM] = [json({}, 401), stream([
      sse('metadata', { run_id: 'run-1' }, 1),
      sse('end', { status: 'success' }, 2),
    ])];
    await collect(ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' }));
    expect(count(RUN_STREAM)).toBe(2);
    expect(count('POST /auth/verify')).toBe(2);
  });

  it('discards text of a restarted attempt', async () => {
    routes[RESUME_STREAM] = [stream([
      sse('metadata', { run_id: 'run-1', attempt: 1 }, 1),
      sse('messages', delta('stale'), 2),
      sse('metadata', { run_id: 'run-1', attempt: 2 }, 3),
      sse('messages', delta('fresh'), 4),
      sse('end', { status: 'success' }, 5),
    ])];
    const events = await collect(ai.chat.resume(identity, run));
    expect(lastMessages(events)).toEqual([{ kind: 'assistant', id: 'a1', text: 'fresh' }]);
  });

  it('names the cards of the host and reads the one it gets', async () => {
    const card = { ...answerCards.realms, chain_id: 'onyx-1' };
    routes[RUN_STREAM] = [stream([
      sse('metadata', { run_id: 'run-1' }, 1),
      sse('values', { messages: [human, { ...toolMessage, artifact: card }, answer] }, 2),
      sse('end', { status: 'success' }, 3),
    ])];
    const events = await collect(createClient({ cards: ['realms'] }).chat.send(identity, { text: 'hi' }));
    expect(lastMessages(events)).toMatchObject([
      { kind: 'user' }, { kind: 'card', id: 'tool-1', card: { kind: 'realms' } }, { kind: 'assistant' },
    ]);
    expect(calls.find(({ path }) => path.endsWith('/runs/stream'))?.body).toMatchObject({ context: { cards: ['realms', 'next_actions'] } });
  });

  it.each([
    ['another kind', ['token_price' as const]],
    ['no cards', undefined],
  ])('leaves out a card of the chat for a host that draws %s, and keeps the text', async (_name, cards) => {
    const card = { ...answerCards.realms, chain_id: 'onyx-1' };
    const state = { messages: [human, { ...toolMessage, artifact: card }, answer] };
    routes[RUN_STREAM] = [stream([
      sse('metadata', { run_id: 'run-1' }, 1),
      sse('values', state, 2),
      sse('end', { status: 'success' }, 3),
    ])];
    routes['GET /threads/thread-1/state'] = [json({ values: state })];
    const client = createClient({ cards });
    const kinds = [{ kind: 'user' }, { kind: 'assistant' }];
    expect(lastMessages(await collect(client.chat.send(identity, { text: 'hi' })))).toMatchObject(kinds);
    await expect(client.threads.getMessages(identity, 'thread-1')).resolves.toMatchObject(kinds);
  });

  it('goes on from the result of a proposal without a new message', async () => {
    routes[RUN_STREAM] = [stream([
      sse('metadata', { run_id: 'run-1' }, 1),
      sse('values', { messages: [human, answer] }, 2),
      sse('end', { status: 'success' }, 3),
    ])];
    const events = await collect(ai.chat.followUp(identity, { threadId: 'thread-1', proposalId: artifact.id, locale: 'en' }));
    expect(events[events.length - 1]).toMatchObject({ type: 'end', status: 'success' });
    expect(calls.find(({ path }) => path.endsWith('/runs/stream'))?.body).toMatchObject({
      input: { messages: [] },
      context: { chain_id: identity.chainId, locale: 'en', finished_proposal: artifact.id },
    });
  });

  it('sends nothing to a chat the service has deleted', async () => {
    routes['GET /threads/thread-1'] = [json({}, 404)];
    routes[RUN_STREAM] = [stream([])];
    await expect(collect(ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' })))
      .rejects.toMatchObject({ kind: 'not_found', runMayExist: false });
    expect(count(RUN_STREAM)).toBe(0);
  });

  // The service also answers 404 when its assistant or graph is missing.
  it.each([
    ['the chat was deleted after the check', json({}, 404), 'not_found'],
    ['the chat is still there', json({ thread_id: 'thread-1' }), 'unavailable'],
    ['the chat cannot be read again', json({}, 503), 'unavailable'],
  ])('takes a run refused with 404 as not sent: %s', async (_name, recheck, kind) => {
    routes['GET /threads/thread-1'] = [json({ thread_id: 'thread-1' }), recheck];
    routes[RUN_STREAM] = [json({}, 404)];
    await expect(collect(ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' })))
      .rejects.toMatchObject({ kind, runMayExist: false });
    expect(count(RUN_STREAM)).toBe(1);
    expect(count('GET /threads/thread-1')).toBe(2);
  });

  it('does not take a run refused for a new chat as the chat being gone', async () => {
    routes[RUN_STREAM] = [json({}, 404)];
    await expect(collect(ai.chat.send(identity, { text: 'hi' })))
      .rejects.toMatchObject({ kind: 'unavailable', runMayExist: false });
  });

  it('stops quietly when aborted while the refused run is looked into', async () => {
    const controller = new AbortController();
    routes['GET /threads/thread-1'] = [json({ thread_id: 'thread-1' }), () => controller.abort()];
    routes[RUN_STREAM] = [json({}, 404)];
    await expect(collect(ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' }, controller.signal)))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(count('GET /threads/thread-1')).toBe(2);
  });

  describe('progress', () => {
    const { read, trade_verifying, trade_failed } = progressEvents;
    const metadata = sse('metadata', { run_id: 'run-1' }, 1);
    const old = [{ ...human, id: 'h0' }, { ...answer, id: 'a0' }];
    const follow = async (...events: string[]): Promise<unknown[]> => {
      routes[RESUME_STREAM] = [stream([metadata, ...events])];
      routes[RUN] = [json({ status: 'success' })];
      return (await collect(ai.chat.resume(identity, run))).flatMap((event) => {
        if (event.type === 'progress') return [event.steps.map(({ status }) => status).join()];
        return event.type === 'messages' ? ['messages'] : event.type === 'run' ? [] : [event.type];
      });
    };

    it('replaces the steps and keeps them while the state only has earlier answers', async () => {
      expect(await follow(
        sse('values', { messages: [...old, human] }, 2),
        sse('custom', read, 3),
        sse('values', { messages: [...old, human] }, 4),
        sse('custom', trade_verifying, 5),
        sse('custom', read, 6),
        sse('custom', trade_failed, 7),
        sse('messages', delta('No'), 8),
        sse('messages', delta('pe'), 9),
        sse('end', { status: 'success' }, 10),
      )).toEqual([
        'messages', 'done,active', 'messages', 'done,done,active', 'done,active', 'done,done,failed',
        '', 'messages', 'messages', 'end',
      ]);
    });

    it('shows steps again after a text between them', async () => {
      expect(await follow(
        sse('custom', read, 2),
        sse('messages', delta('Let me look.'), 3),
        sse('custom', trade_verifying, 4),
        sse('values', { messages: [human, { ...answer, content: 'Let me look.' }] }, 5),
        sse('end', { status: 'error' }, 6),
      )).toEqual(['done,active', '', 'messages', 'done,done,active', 'messages', '', 'end']);
    });

    it('keeps them when a state leaves out text that was streaming', async () => {
      expect(await follow(
        sse('messages', delta('Let me '), 2),
        sse('custom', read, 3),
        sse('values', { messages: [human] }, 4),
        sse('messages', delta('look.'), 5),
        sse('end', { status: 'success' }, 6),
      )).toEqual(['messages', 'done,active', 'messages', '', 'messages', 'end']);
    });

    it('shows them again after a reconnect that brings no new steps', async () => {
      routes[RESUME_STREAM] = [
        stream([metadata, sse('custom', read, 2)]),
        stream([sse('end', { status: 'success' }, 3)]),
      ];
      const seen = (await collect(ai.chat.resume(identity, run))).map(event =>
        (event.type === 'progress' ? `${event.steps.length} steps` : event.type));
      expect(seen).toEqual(['2 steps', '0 steps', 'reconnecting', '2 steps', '0 steps', 'end']);
    });

    it('ends them on an error, a new attempt and a lost connection', async () => {
      expect(await follow(
        sse('custom', read, 2),
        sse('error', { error: 'E' }, 3),
        sse('custom', read, 4),
        sse('metadata', { run_id: 'run-1', attempt: 2 }, 5),
        sse('custom', read, 6),
      )).toEqual(['done,active', '', 'done,active', '', 'done,active', '', 'reconnecting', 'done,active', '', 'end']);
    });

    it('ends them before it fails on a broken event', async () => {
      routes[RESUME_STREAM] = [stream([metadata, sse('custom', read, 2), 'event: values\ndata: {\n\n'])];
      const seen: number[] = [];
      await expect(collect(ai.chat.resume(identity, run), (event) => {
        if (event.type === 'progress') seen.push(event.steps.length);
      })).rejects.toMatchObject({ kind: 'invalid_response', runMayExist: true });
      expect(seen).toEqual([2, 0]);
    });

    it.each([
      ['another kind', { ...read, kind: 'log' }],
      ['an unknown status', { kind: 'progress', steps: [{ id: 'a', title: 'A', status: 'maybe' }] }],
      ['no title', { kind: 'progress', steps: [{ id: 'a', status: 'done' }] }],
      ['no steps', { kind: 'progress' }],
      ['null', null],
    ])('ignores an event with %s', async (_, data) => {
      expect(await follow(sse('custom', data, 2), sse('end', { status: 'success' }, 3))).toEqual(['end']);
    });

    it('shows a step with an id it does not know', async () => {
      expect(await follow(
        sse('custom', { kind: 'progress', steps: [{ id: 'later', title: 'Later', status: 'skipped', extra: 1 }] }, 2),
        sse('end', { status: 'success' }, 3),
      )).toEqual(['skipped', '', 'end']);
    });
  });

  it('drops the text of a restarted attempt at once and asks for a reload', async () => {
    routes[RESUME_STREAM] = [stream([
      sse('values', { messages: [human] }, 1),
      sse('messages', delta('discarded'), 2),
      sse('metadata', { run_id: 'run-1', attempt: 2 }, 3),
      sse('end', { status: 'success' }, 4),
    ])];
    const events = await collect(ai.chat.resume(identity, run));
    expect(lastMessages(events)).toEqual([{ kind: 'user', id: 'h1', text: human.content }]);
    expect(events[events.length - 1]).toEqual({ type: 'end', status: 'success', needsReload: true });
  });

  it.each([
    ['a running run', [{ run_id: 'run-2', status: 'running' }, { run_id: 'run-1', status: 'success' }], 'run-2'],
    ['a queued run', [{ run_id: 'run-3', status: 'pending' }], 'run-3'],
    ['only ended runs', [{ run_id: 'run-1', status: 'interrupted' }], null],
    ['no runs', [], null],
  ])('finds the unfinished run among %s', async (_, runs, runId) => {
    const route = 'GET /threads/thread-1/runs?limit=10&select=run_id&select=status';
    routes[route] = [json(runs)];
    await expect(ai.chat.findActiveRun(identity, 'thread-1'))
      .resolves.toEqual(runId && { threadId: 'thread-1', runId });
    expect(count(route)).toBe(1);
  });

  it('stops listening on abort without cancelling the run', async () => {
    routes[RUN_STREAM] = [stream([
      sse('metadata', { run_id: 'run-1' }, 1),
      sse('messages', delta('late'), 2),
      sse('end', { status: 'success' }, 3),
    ], 'open')];
    const controller = new AbortController();
    await expect(collect(
      ai.chat.send(identity, { text: 'hi', threadId: 'thread-1' }, controller.signal),
      ({ type }) => {
        if (type === 'run') controller.abort();
      },
    )).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls.some(({ path }) => path.endsWith('/cancel'))).toBe(false);
  });

  it('reads, renames and deletes threads', async () => {
    routes['POST /threads/search'] = [json([{
      thread_id: 'thread-1',
      status: 'busy',
      metadata: { title: '잔액' },
      created_at: '2026-12-22T09:00:00Z',
      updated_at: '2026-12-22T09:30:00Z',
    }])];
    routes['GET /threads/thread-1/state'] = [json({ values: { messages: [human, answer] } }), json({ values: {} })];
    routes['PATCH /threads/thread-1'] = [json({})];
    routes['DELETE /threads/thread-1'] = [json({ status: 'deleted' })];

    expect(await ai.threads.list(identity)).toEqual([{
      id: 'thread-1',
      title: '잔액',
      createdAt: Date.parse('2026-12-22T09:00:00Z'),
      updatedAt: Date.parse('2026-12-22T09:30:00Z'),
      isRunning: true,
    }]);
    expect(await ai.threads.getMessages(identity, 'thread-1')).toHaveLength(2);
    expect(await ai.threads.getMessages(identity, 'thread-1')).toEqual([]);
    await ai.threads.rename(identity, 'thread-1', 'new');
    await ai.threads.delete(identity, 'thread-1');
    await expect(ai.threads.delete(identity, '..')).rejects.toMatchObject({ kind: 'rejected' });
    await expect(ai.threads.delete(identity, '../../me')).rejects.toMatchObject({ kind: 'not_found' });
    expect(calls[calls.length - 1].path).toBe('/threads/..%2F..%2Fme');
  });

  const threadWith = (metadata: object): ReturnType<typeof json> => json({
    thread_id: 'thread-1',
    metadata: { title: 't', ...metadata },
    created_at: '2026-12-22T09:00:00Z',
    updated_at: '2026-12-22T09:30:00Z',
  });
  const marked = { wallet_result: { state: 'viewed' } };
  const sent = { state: 'confirmed', at: 5, proposalId: 'p1', action: 'call', func: 'Deposit' };
  const confirmed = { 'wallet_tx.confirmed.p1': { at: 5, action: 'call', func: 'Deposit' } };

  it.each<[string, object, object]>([
    ['nothing was sent', {}, { state: 'viewed' }],
    ['it was confirmed', confirmed, sent],
    [
      'a later proposal waits for its result',
      { ...confirmed, 'wallet_tx.submitted.p2': { at: 6 } },
      { state: 'submitted', at: 6, proposalId: 'p2' },
    ],
    ['the later one was not sent', { ...confirmed, 'wallet_tx.submitted.p2': { at: 6 }, 'wallet_tx.unsent.p2': { at: 7 } }, sent],
    ['another device confirmed what was not sent here', { ...confirmed, 'wallet_tx.unsent.p1': { at: 9 } }, sent],
    ['a stale window told it as sent afterwards', { ...confirmed, 'wallet_tx.submitted.p1': { at: 8 } }, sent],
    [
      'it was sent again after not being sent',
      { 'wallet_tx.unsent.p1': { at: 7 }, 'wallet_tx.submitted.p1': { at: 8 } },
      { state: 'submitted', at: 8, proposalId: 'p1' },
    ],
    [
      'what is there is not as the wallet writes it',
      {
        'wallet_tx.lost.p1': { at: 5 },
        'wallet_tx.failed.': { at: 5 },
        'wallet_tx.failed.p1': { at: '5' },
        'wallet_tx.submitted.p2': { at: 9e15 },
        'wallet_tx.confirmed.p3': { at: 5 },
        'wallet_tx.confirmed.p4': { at: 5, action: 'call', func: 'Deposit now' },
      },
      { state: 'viewed' },
    ],
  ])('reads the result of a chat when %s', async (_name, metadata, result) => {
    routes['GET /threads/thread-1'] = [threadWith({ ...marked, ...metadata })];
    expect((await ai.threads.get(identity, 'thread-1')).result).toStrictEqual(result);
  });

  it('reads no result from a thread without the marker, and adds to one a key at a time', async () => {
    routes['GET /threads/thread-1'] = [threadWith(confirmed)];
    routes['PATCH /threads/thread-1'] = [json({}), json({})];
    expect(await ai.threads.get(identity, 'thread-1')).not.toHaveProperty('result');

    await ai.threads.setActed(identity, 'thread-1');
    expect(calls[calls.length - 1].body).toStrictEqual({ metadata: { wallet_acted: true } });
    await ai.threads.addOutcome(identity, 'thread-1', { state: 'unsent', at: 5, proposalId: 'p.1' });
    expect(calls[calls.length - 1]).toMatchObject({
      method: 'PATCH', body: { metadata: { 'wallet_tx.unsent.p.1': { at: 5 } } },
    });
  });

  it('reads limited and unlimited quotas', async () => {
    routes['GET /me/run-limits'] = [
      json({ unlimited: false, limit: 30, used: 12, remaining: 18, resets_at: '2026-12-23T00:00:00Z' }),
      json({
        unlimited: false, period: 'week', limit: 30, used: 12, remaining: 18, resets_at: '2026-12-28T00:00:00Z',
      }),
      json({ unlimited: true }),
      json({ remaining: 'many' }),
    ];
    expect(await ai.getRunLimits(identity)).toEqual({
      unlimited: false, period: 'day', limit: 30, used: 12, remaining: 18, resetsAt: Date.parse('2026-12-23T00:00:00Z'),
    });
    expect(await ai.getRunLimits(identity)).toMatchObject({
      period: 'week', resetsAt: Date.parse('2026-12-28T00:00:00Z'),
    });
    expect(await ai.getRunLimits(identity)).toEqual({ unlimited: true });
    await expect(ai.getRunLimits(identity)).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('reads suggestions, keeps unknown kinds and leaves out broken cards', async () => {
    const card = { kind: 'send', icon: 'send', title: 'Send', reason: 'Often', prompt: 'Send 1 GNOT' };
    const later = { ...card, kind: 'lottery', icon: 'dice' };
    routes['GET /me/prompt-suggestions?locale=en'] = [
      json({ items: [card, { ...card, prompt: ' ' }, null, { ...later, extra: 1 }], ad: { title: 'x' } }),
      json({ items: Array.from({ length: 7 }, () => card), ad: null }),
      json({ items: [], ad: null }),
      json({ ad: null }),
    ];
    expect(await ai.getPromptSuggestions(identity, 'en')).toEqual([card, later]);
    expect(await ai.getPromptSuggestions(identity, 'en')).toHaveLength(5);
    expect(await ai.getPromptSuggestions(identity, 'en')).toEqual([]);
    await expect(ai.getPromptSuggestions(identity, 'en')).rejects.toMatchObject({ kind: 'invalid_response' });
    expect(calls[calls.length - 1].headers.authorization).toBe('Bearer token');
  });

  it('reports how a proposal ended', async () => {
    const path = `/session-reviews/thread-1/${artifact.id}`;
    routes[`PUT ${path}`] = [json({ can_continue: false }), json({ can_continue: true }), json({}), json({}), json({}, 409), json({}, 404), json({}, 503)];
    const proposal = { threadId: 'thread-1', proposalId: artifact.id };
    const txHash = 'AB'.repeat(32);
    expect(await ai.reportProposalResult(identity, proposal, { status: 'rejected' })).toEqual({ canFollowUp: false });
    expect(await ai.reportProposalResult(identity, proposal, { status: 'confirmed', txHash })).toEqual({ canFollowUp: true });
    // A service that cannot go on from a result says nothing about it.
    expect(await ai.reportProposalResult(identity, proposal, { status: 'failed' })).toEqual({ canFollowUp: false });
    await ai.reportProposalResult(identity, proposal, { status: 'failed', txHash });
    expect(calls.filter(({ method }) => method === 'PUT').map(({ body }) => body)).toEqual([
      { status: 'rejected' },
      { status: 'confirmed', tx_hash: txHash },
      { status: 'failed' },
      { status: 'failed', tx_hash: txHash },
    ]);
    for (const status of [409, 404, 503]) {
      await expect(ai.reportProposalResult(identity, proposal, { status: 'rejected' }))
        .rejects.toMatchObject({ status });
    }
  });

  describe('renewing a proposal', () => {
    const PATH = `POST /session-reviews/thread-1/${artifact.id}/renewal`;
    const reading = readProposal(toolMessage, identity);
    const expired = (reading as { request: TransactionRequest }).request;
    const expiresAt = new Date(Date.now() + 300_000).toISOString();
    const renew = (body: unknown, status = 200): ReturnType<AdenaAi['renewProposal']> => {
      routes[PATH] = [json(body, status)];
      return ai.renewProposal(identity, 'thread-1', expired);
    };

    it('gives the same transaction a new expiry', async () => {
      const renewed = await renew({ status: 'renewed', proposal: { ...artifact, expires_at: expiresAt } });
      expect(renewed).toMatchObject({
        status: 'renewed',
        request: { proposalId: artifact.id, messages: expired.messages, expiresAt: Date.parse(expiresAt) },
      });
    });

    it('keeps the names of the calls, which are only shown', async () => {
      const calls = [null, { app: 'GnoSwap', args: [{ name: 'by', role: null, token: null }] }];
      const renewed = await renew({ status: 'renewed', proposal: { ...artifact, expires_at: expiresAt, calls } });
      expect(renewed).toMatchObject({ status: 'renewed', display: { calls } });
    });

    it('recovers a renewal whose first answer was lost', async () => {
      const proposal = { ...artifact, expires_at: expiresAt };
      routes[PATH] = [json({}, 503), json({ status: 'not_expired', proposal })];
      await expect(ai.renewProposal(identity, 'thread-1', expired)).rejects.toMatchObject({ kind: 'unavailable' });
      expect(await ai.renewProposal(identity, 'thread-1', expired)).toMatchObject({
        status: 'renewed',
        request: { proposalId: artifact.id, messages: expired.messages, expiresAt: Date.parse(expiresAt) },
      });
    });

    it.each<[string, object]>([
      ['an expiry in the past', { expires_at: new Date(Date.now() - 1000).toISOString() }],
      ['an expiry far away', { expires_at: '2100-01-01T00:00:00Z' }],
      ['another id', { id: 'f'.repeat(32) }],
      ['another amount', { messages: artifact.messages.map(({ type, value }) => ({ type, value: { ...value, amount: '9ugnot' } })) }],
      ['another account', { from_address: `g1${'p'.repeat(38)}` }],
      ['another kind', { kind: 'exchanges' }],
    ])('refuses %s', async (_name, patch) => {
      for (const status of ['renewed', 'not_expired']) {
        await expect(renew({ status, proposal: { ...artifact, expires_at: expiresAt, ...patch } }))
          .rejects.toMatchObject({ kind: 'invalid_response' });
      }
    });

    it.each(['new_proposal_required', 'finished', 'refused'])('passes on %s', async (status) => {
      expect(await renew({ status, proposal: null })).toEqual({ status });
    });

    it('needs a new proposal from a service that does not know it', async () => {
      expect(await renew({}, 404)).toEqual({ status: 'new_proposal_required' });
      await expect(renew({}, 503)).rejects.toMatchObject({ kind: 'unavailable' });
      await expect(renew({ status: 'later' })).rejects.toMatchObject({ kind: 'invalid_response' });
    });
  });
});

describe('client setup', () => {
  it.each([
    'http://aiagent.dev.onbloc.xyz',
    'https://user:pass@aiagent.onbloc.xyz',
    'https://aiagent.onbloc.xyz?x=1',
  ])('refuses the service URL %s', (baseUrl) => {
    expect(() => createAdenaAi({
      baseUrl,
      origin: ORIGIN,
      tokenStore: new MemoryTokenStore(),
      signLogin: vi.fn(),
      handlers: {},
    })).toThrow('https');
  });

  it('leaves reasoning blocks out of the text', () => {
    expect(contentText([{ type: 'reasoning', text: 'secret' }, { type: 'text', text: 'public' }])).toBe('public');
  });
});
