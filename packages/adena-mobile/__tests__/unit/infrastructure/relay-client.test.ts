import { RelaySocket, WebSocketRelayClient } from '../../../src/infrastructure/relay/relay-client';

class FakeSocket implements RelaySocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  sent: { id: number; method: string; params: Record<string, unknown> }[] = [];
  closed = false;

  constructor(readonly url: string) {}

  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }

  close(): void {
    this.closed = true;
    this.readyState = 3;
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  drop(): void {
    this.readyState = 3;
    this.onclose?.();
  }

  reply(id: number, body: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify({ id, ...body }) });
  }

  methods(): string[] {
    return this.sent.map(frame => `${frame.method}:${String(frame.params.topic ?? '')}`);
  }
}

const TOPIC_A = 'a'.repeat(64);
const TOPIC_B = 'b'.repeat(64);

describe('WebSocketRelayClient', () => {
  let sockets: FakeSocket[];
  let client: WebSocketRelayClient;

  beforeEach(() => {
    jest.useFakeTimers();
    sockets = [];
    client = new WebSocketRelayClient('wss://relay.example/', () => 'c'.repeat(64), (url) => {
      const socket = new FakeSocket(url);

      sockets.push(socket);
      return socket;
    });
  });

  afterEach(() => {
    client.stop();
    jest.useRealTimers();
  });

  it('connects only while started with topics, and subscribes on open', () => {
    client.setTopics([TOPIC_A]);
    expect(sockets).toHaveLength(0);

    client.start();
    expect(sockets[0].url).toBe(`wss://relay.example/v1/relay?clientId=${'c'.repeat(64)}`);

    sockets[0].open();
    expect(sockets[0].methods()).toEqual([`subscribe:${TOPIC_A}`]);

    client.setTopics([TOPIC_B]);
    expect(sockets[0].methods()).toEqual([`subscribe:${TOPIC_A}`, `unsubscribe:${TOPIC_A}`, `subscribe:${TOPIC_B}`]);

    client.setTopics([]);
    expect(sockets[0].closed).toBe(true);
  });

  it('delivers messages, acks them and ignores malformed frames', () => {
    const received: unknown[] = [];

    client.onMessage(message => received.push(message));
    client.setTopics([TOPIC_A]);
    client.start();
    sockets[0].open();
    sockets[0].onmessage?.({ data: 'not json' });
    sockets[0].onmessage?.({ data: JSON.stringify({ method: 'message', params: { topic: TOPIC_A, messageId: 'm1', message: 'AA==' } }) });
    client.ack(TOPIC_A, 'm1');

    expect(received).toEqual([{ topic: TOPIC_A, messageId: 'm1', message: 'AA==' }]);
    expect(sockets[0].sent.at(-1)).toMatchObject({ method: 'ack', params: { topic: TOPIC_A, messageId: 'm1' } });
  });

  it('waits for the connection to publish and returns the message id', async () => {
    client.start();
    const published = client.publish(TOPIC_A, 'AA==', { ttl: 600 });

    sockets[0].open();
    await Promise.resolve();
    const frame = sockets[0].sent[0];

    expect(frame).toMatchObject({ method: 'publish', params: { topic: TOPIC_A, message: 'AA==', ttl: 600, prompt: false } });
    sockets[0].reply(frame.id, { result: { messageId: 'm9' } });
    await expect(published).resolves.toBe('m9');
  });

  it('rejects a publish the relay refuses or cannot reach', async () => {
    client.start();
    const refused = client.publish(TOPIC_A, 'AA==', { ttl: 600 });

    sockets[0].open();
    await Promise.resolve();
    sockets[0].reply(sockets[0].sent[0].id, { error: { code: 'topic_full', message: 'Topic is full' } });
    await expect(refused).rejects.toMatchObject({ code: 'topic_full' });

    client.stop();
    client.start();
    const unreachable = client.publish(TOPIC_A, 'AA==', { ttl: 600 });

    jest.advanceTimersByTime(10_000);
    await expect(unreachable).rejects.toMatchObject({ code: 'disconnected' });
  });

  it('tells a call that got no answer apart from a closed socket', async () => {
    client.start();
    const unanswered = client.publish(TOPIC_A, 'AA==', { ttl: 600 });

    sockets[0].open();
    await Promise.resolve();
    expect(sockets[0].sent).toHaveLength(1);
    jest.advanceTimersByTime(10_000);
    await expect(unanswered).rejects.toMatchObject({ code: 'timeout' });
  });

  it('reconnects with back-off and subscribes again', () => {
    client.setTopics([TOPIC_A]);
    client.start();
    sockets[0].open();
    sockets[0].drop();

    jest.advanceTimersByTime(999);
    expect(sockets).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);

    sockets[1].drop();
    jest.advanceTimersByTime(1999);
    expect(sockets).toHaveLength(2);
    jest.advanceTimersByTime(1);
    sockets[2].open();
    expect(sockets[2].methods()).toEqual([`subscribe:${TOPIC_A}`]);
  });

  it('keeps the socket for a publish started just before the last topic goes', async () => {
    client.setTopics([TOPIC_A]);
    client.start();
    sockets[0].open();

    // As when the last session ends: its session_delete is published, then its topic is dropped.
    const published = client.publish(TOPIC_A, 'AA==', { ttl: 600 });

    client.setTopics([]);
    await Promise.resolve();
    expect(sockets[0].closed).toBe(false);

    const frame = sockets[0].sent.find(item => item.method === 'publish')!;

    sockets[0].reply(frame.id, { result: { messageId: 'm1' } });
    await expect(published).resolves.toBe('m1');
    expect(sockets[0].closed).toBe(true);
  });

  it('finishes an in-flight publish when stopped, then closes', async () => {
    client.setTopics([TOPIC_A]);
    client.start();
    sockets[0].open();
    const published = client.publish(TOPIC_A, 'AA==', { ttl: 600 });

    await Promise.resolve();
    client.stop();
    expect(sockets[0].closed).toBe(false);

    sockets[0].reply(sockets[0].sent.find(item => item.method === 'publish')!.id, { result: { messageId: 'm1' } });
    await expect(published).resolves.toBe('m1');
    expect(sockets[0].closed).toBe(true);
    await expect(client.publish(TOPIC_A, 'AA==', { ttl: 600 })).rejects.toMatchObject({ code: 'disconnected' });
  });

  it('keeps the socket until an ack sent just before the last topic goes is answered', async () => {
    client.setTopics([TOPIC_A]);
    client.start();
    sockets[0].open();
    client.ack(TOPIC_A, 'm1');
    client.setTopics([]);

    expect(sockets[0].closed).toBe(false);
    sockets[0].reply(sockets[0].sent.find(item => item.method === 'ack')!.id, { result: {} });
    await Promise.resolve();
    await Promise.resolve();
    expect(sockets[0].closed).toBe(true);
  });

  it('drops oversized frames unread', () => {
    const received: unknown[] = [];

    client.onMessage(message => received.push(message));
    client.setTopics([TOPIC_A]);
    client.start();
    sockets[0].open();
    sockets[0].onmessage?.({ data: JSON.stringify({ method: 'message', params: { topic: TOPIC_A, messageId: 'm1', message: 'A'.repeat(140_000) } }) });

    expect(received).toEqual([]);
  });

  it('stays disconnected after stop', () => {
    client.setTopics([TOPIC_A]);
    client.start();
    sockets[0].open();
    client.stop();
    jest.advanceTimersByTime(60_000);

    expect(sockets).toHaveLength(1);
    expect(sockets[0].closed).toBe(true);
  });
});
