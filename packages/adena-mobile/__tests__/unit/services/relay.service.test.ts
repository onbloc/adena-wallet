import { buildCallbackUrl } from '../../../src/deeplink/dapp-protocol';
import { DappMethod, DappRequest, DappResponseStatus } from '../../../src/domain/dapp';
import { RelayClient, RelayError, RelayInboundMessage, RelayPublishOptions } from '../../../src/infrastructure/relay/relay-client';
import { createRelayKeyPair, deriveSessionKey, openRelayMessage, relayTopicOf, sealRelayMessage } from '../../../src/relay/relay-crypto';
import { relayCallbackUrl } from '../../../src/relay/relay-protocol';
import { StorageConnectedAppRepository } from '../../../src/repositories/connected-app.repository';
import { MemoryRelaySessionRepository } from '../../../src/repositories/relay-session.repository';
import { AccountService } from '../../../src/services/account.service';
import { ConnectedAppService } from '../../../src/services/connected-app.service';
import { MAX_RELAY_SESSIONS, PROPOSAL_WAIT_MS, RelayService } from '../../../src/services/relay.service';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';
import { randomBytes } from '../../../src/utils/id';

const NOW = 1_765_000_000_000;
const ORIGIN = 'https://gnoswap.io';
const DAPP = { name: 'GnoSwap', url: 'https://gnoswap.io/swap' };

class FakeRelayClient implements RelayClient {
  topics: string[] = [];
  published: { topic: string; message: string; options: RelayPublishOptions }[] = [];
  acked: string[] = [];
  started = false;
  failPublish: boolean | Error = false;
  private listener: ((message: RelayInboundMessage) => void) | null = null;

  history: string[][] = [];

  setTopics(topics: readonly string[]): void {
    this.topics = [...topics];
    this.history.push([...topics]);
  }

  start(): void {
    this.started = true;
  }

  stop(): void {
    this.started = false;
  }

  async publish(topic: string, message: string, options: RelayPublishOptions): Promise<string> {
    if (this.failPublish) {
      throw this.failPublish instanceof Error ? this.failPublish : new Error('offline');
    }

    this.published.push({ topic, message, options });
    return `m${this.published.length}`;
  }

  ack(_topic: string, messageId: string): void {
    this.acked.push(messageId);
  }

  onMessage(listener: (message: RelayInboundMessage) => void): () => void {
    this.listener = listener;
    return () => undefined;
  }

  deliver(topic: string, messageId: string, message: string): void {
    this.listener?.({ topic, messageId, message });
  }

  lastOn(topic: string, key: Uint8Array): Record<string, unknown> {
    const last = this.published.filter(item => item.topic === topic).at(-1);

    return openRelayMessage(key, last!.message) as Record<string, unknown>;
  }
}

// The web app's side of the protocol.
const createDapp = () => {
  const pairingKey = randomBytes(32);
  const keys = createRelayKeyPair();

  return {
    pairingKey,
    keys,
    pairingTopic: relayTopicOf(pairingKey),
    url: `adena://pair?v=1&key=${Buffer.from(pairingKey).toString('base64url')}&pub=${Buffer.from(keys.publicKey).toString('base64url')}&expiresAt=${NOW + 60_000}`,
    proposal: (overrides: Record<string, unknown> = {}) => sealRelayMessage(pairingKey, {
      type: 'pair_proposal',
      id: 'p1',
      publicKey: Buffer.from(keys.publicKey).toString('base64url'),
      dapp: DAPP,
      chainId: 'test',
      expiresAt: NOW + 60_000,
      ...overrides,
    }),
  };
};

describe('RelayService', () => {
  let client: FakeRelayClient;
  let connectedApps: ConnectedAppService;
  let repository: MemoryRelaySessionRepository;
  let service: RelayService;
  let received: DappRequest[];

  beforeEach(() => {
    client = new FakeRelayClient();
    connectedApps = new ConnectedAppService(new StorageConnectedAppRepository(new MemoryKeyValueStore()));
    repository = new MemoryRelaySessionRepository();
    service = new RelayService(repository, client, connectedApps, { getCurrentAccount: () => ({ id: 'acc1' }) } as unknown as AccountService, () => NOW);
    received = [];
    service.setRequestHandler((request) => {
      received.push(request);
      return true;
    });
  });

  // Scans, receives the proposal and approves it like DappService.approveConnect does.
  const connect = async (dapp = createDapp()) => {
    const pending = service.pair(dapp.url);

    // Relay message ids are unique per message.
    client.deliver(dapp.pairingTopic, `proposal-${dapp.pairingTopic}`, dapp.proposal());
    const request = await pending;

    connectedApps.touch(request.callbackOrigin, request.dapp, 'acc1', 'net1');
    await service.handleCallback(buildCallbackUrl(request.callbackUrl!, { requestId: request.requestId, status: DappResponseStatus.SUCCESS, data: { address: 'g1me' } }));

    const response = client.lastOn(dapp.pairingTopic, dapp.pairingKey);
    const sessionKey = deriveSessionKey(dapp.keys.privateKey, Buffer.from(response.publicKey as string, 'base64url'), dapp.pairingKey);

    return { dapp, request, response, sessionKey, sessionTopic: relayTopicOf(sessionKey) };
  };

  it('turns a proposal into a connect request answered over the pairing topic', async () => {
    const { request, response, sessionTopic, sessionKey, dapp } = await connect();

    expect(request).toEqual({
      requestId: 'p1',
      method: DappMethod.CONNECT,
      callbackUrl: relayCallbackUrl(dapp.pairingTopic),
      callbackOrigin: ORIGIN,
      dapp: DAPP,
      chainId: 'test',
      expiresAt: NOW + 60_000,
      receivedAt: NOW,
    });
    // The pairing topic is readable by anyone who saw the QR: no account data there.
    expect(response).toEqual({
      type: 'pair_response',
      id: 'p1',
      response: { requestId: 'p1', status: 'success' },
      publicKey: expect.any(String),
      expiresAt: NOW + 7 * 24 * 60 * 60 * 1000,
    });
    expect(client.lastOn(sessionTopic, sessionKey)).toEqual({
      type: 'response',
      id: 'p1',
      response: { requestId: 'p1', status: 'success', data: { address: 'g1me' } },
    });
    expect(service.getTopics()).toEqual([sessionTopic]);
    expect(client.topics).toEqual([sessionTopic]);
    expect(repository.getSessions()[0]).toMatchObject({ topic: sessionTopic, origin: ORIGIN, accountId: 'acc1' });
    expect(client.acked).toContain(`proposal-${dapp.pairingTopic}`);
  });

  it('never leaves the connection without topics while approving', async () => {
    const dapp = createDapp();
    const pending = service.pair(dapp.url);

    client.deliver(dapp.pairingTopic, 'proposal-x', dapp.proposal());
    const request = await pending;
    const before = client.history.length;

    connectedApps.touch(request.callbackOrigin, request.dapp, 'acc1', 'net1');
    await service.handleCallback(buildCallbackUrl(request.callbackUrl!, { requestId: 'p1', status: DappResponseStatus.SUCCESS }));

    expect(client.history.slice(before).every(topics => topics.length > 0)).toBe(true);
  });

  it('queues session requests and sends their answers back encrypted', async () => {
    const { sessionKey, sessionTopic } = await connect();

    client.deliver(sessionTopic, 'm-req', sealRelayMessage(sessionKey, {
      type: 'request',
      id: 'r1',
      method: 'sign-and-broadcast',
      chainId: 'test',
      expiresAt: NOW + 60_000,
      params: { messages: [{ type: '/vm.m_call' }], memo: 'swap' },
    }));

    expect(received).toEqual([expect.objectContaining({
      requestId: 'r1',
      method: DappMethod.SIGN_AND_BROADCAST,
      callbackUrl: relayCallbackUrl(sessionTopic),
      callbackOrigin: ORIGIN,
      accountId: 'acc1',
      dapp: DAPP,
      chainId: 'test',
      messages: [{ type: '/vm.m_call' }],
      memo: 'swap',
    })]);
    // Acked only once answered, so a restart before the user decides gets it again.
    expect(client.acked).not.toContain('m-req');

    // A redelivered message is not queued twice, nor acked early.
    client.deliver(sessionTopic, 'm-req', sealRelayMessage(sessionKey, { type: 'request', id: 'r1' }));
    expect(received).toHaveLength(1);
    expect(client.acked).not.toContain('m-req');

    await service.handleCallback(buildCallbackUrl(received[0].callbackUrl!, { requestId: 'r1', status: DappResponseStatus.SUCCESS, data: { hash: 'H' } }));
    expect(client.lastOn(sessionTopic, sessionKey)).toEqual({
      type: 'response',
      id: 'r1',
      response: { requestId: 'r1', status: 'success', data: { hash: 'H' } },
    });
    expect(client.published.at(-1)?.options).toEqual({ ttl: 3600 });
    expect(client.acked).toContain('m-req');
  });

  it('refuses a proposal whose key is not the one in the QR code', async () => {
    const dapp = createDapp();
    const pending = service.pair(dapp.url);

    client.deliver(dapp.pairingTopic, 'proposal', dapp.proposal({ publicKey: Buffer.from(createRelayKeyPair().publicKey).toString('base64url') }));
    await expect(pending).rejects.toThrow('does not match the QR code');
    expect(client.topics).toEqual([]);
  });

  it('rejects oversized session requests like deep links', async () => {
    const { sessionKey, sessionTopic } = await connect();

    client.deliver(sessionTopic, 'm1', sealRelayMessage(sessionKey, {
      type: 'request', id: 'r1', method: 'sign-transaction', chainId: 'test', expiresAt: NOW + 1000, params: { messages: [], memo: 'x'.repeat(70_000) },
    }));
    expect(client.lastOn(sessionTopic, sessionKey)).toMatchObject({ id: 'r1', response: { error: { message: 'payload is too large' } } });
    expect(received).toHaveLength(0);
  });

  it('keeps the newest sessions and ends the oldest beyond the limit', async () => {
    const sessions = Array.from({ length: MAX_RELAY_SESSIONS }, (_, index) => ({
      topic: index.toString(16).padStart(64, '0'),
      key: '11'.repeat(32),
      origin: `https://app${index}.io`,
      dapp: { name: `App ${index}` },
      accountId: 'acc1',
      createdAt: NOW - 1000 + index,
      expiresAt: NOW + 60_000,
    }));

    repository.saveSessions(sessions);
    sessions.forEach(item => connectedApps.touch(item.origin, item.dapp, 'acc1', 'net1'));
    const { sessionTopic } = await connect();

    expect(service.getTopics()).toHaveLength(MAX_RELAY_SESSIONS);
    expect(service.getTopics()).toContain(sessionTopic);
    expect(service.getTopics()).not.toContain(sessions[0].topic);
    expect(client.published.some(item => item.topic === sessions[0].topic && item.options.ttl === 604800)).toBe(true);
  });

  it('tells every app and forgets all sessions on a factory reset', async () => {
    const { sessionKey, sessionTopic } = await connect();
    const pending = service.pair(createDapp().url);

    await service.reset();

    await expect(pending).rejects.toThrow('The wallet was reset.');
    expect(client.lastOn(sessionTopic, sessionKey)).toMatchObject({ type: 'session_delete' });
    expect(repository.getSessions()).toEqual([]);
    expect(client.topics).toEqual([]);
  });

  describe('answers that cannot be sent yet', () => {
    const signRequest = (sessionKey: Uint8Array, id = 'r1') => sealRelayMessage(sessionKey, {
      type: 'request', id, method: 'sign-transaction', chainId: 'test', expiresAt: NOW + 60_000, params: { messages: [] },
    });
    const answer = (request: DappRequest) =>
      buildCallbackUrl(request.callbackUrl!, { requestId: request.requestId, status: DappResponseStatus.SUCCESS, data: { signedTx: 'SIGNED' } });

    it('keeps the answer and sends it when the relay delivers the request again', async () => {
      const { sessionKey, sessionTopic } = await connect();

      client.deliver(sessionTopic, 'm-req', signRequest(sessionKey));
      client.failPublish = true;
      await expect(service.handleCallback(answer(received[0]))).rejects.toThrow('offline');
      expect(repository.getOutbox()).toHaveLength(1);
      expect(client.acked).not.toContain('m-req');

      // Reconnected: the relay redelivers the unacked request; the stored answer goes out, nothing is asked again.
      client.failPublish = false;
      client.deliver(sessionTopic, 'm-req', signRequest(sessionKey));
      await Promise.resolve();
      await Promise.resolve();

      expect(received).toHaveLength(1);
      expect(client.lastOn(sessionTopic, sessionKey)).toEqual({ type: 'response', id: 'r1', response: { requestId: 'r1', status: 'success', data: { signedTx: 'SIGNED' } } });
      expect(client.acked).toContain('m-req');
      expect(repository.getOutbox()).toEqual([]);
    });

    it('sends a stored answer after a restart instead of queueing the request again', async () => {
      const { sessionKey, sessionTopic } = await connect();

      client.deliver(sessionTopic, 'm-req', signRequest(sessionKey));
      client.failPublish = true;
      await expect(service.handleCallback(answer(received[0]))).rejects.toThrow('offline');

      client.failPublish = false;
      const restartedClient = new FakeRelayClient();
      const restarted = new RelayService(repository, restartedClient, connectedApps, { getCurrentAccount: () => ({ id: 'acc1' }) } as unknown as AccountService, () => NOW);
      const queued: DappRequest[] = [];

      restarted.setRequestHandler(request => queued.push(request) > 0);
      restartedClient.deliver(sessionTopic, 'm-req', signRequest(sessionKey));
      await Promise.resolve();
      await Promise.resolve();

      expect(queued).toEqual([]);
      expect(restartedClient.lastOn(sessionTopic, sessionKey)).toMatchObject({ type: 'response', id: 'r1', response: { data: { signedTx: 'SIGNED' } } });
      expect(restartedClient.acked).toContain('m-req');
    });

    it('retries stored answers on start and drops those whose session ended', async () => {
      const { sessionKey, sessionTopic } = await connect();

      repository.saveOutbox([
        { topic: sessionTopic, response: { requestId: 'r1', status: DappResponseStatus.SUCCESS }, createdAt: NOW },
        { topic: 'f'.repeat(64), response: { requestId: 'r2', status: DappResponseStatus.SUCCESS }, createdAt: NOW },
      ]);
      service.start();
      await Promise.resolve();
      await Promise.resolve();

      expect(client.lastOn(sessionTopic, sessionKey)).toMatchObject({ type: 'response', id: 'r1' });
      expect(repository.getOutbox()).toEqual([]);
    });

    const flush = async () => {
      await Promise.resolve();
      await Promise.resolve();
    };

    it('keeps a queue-full refusal and acks the request only once the refusal is sent', async () => {
      const { sessionKey, sessionTopic } = await connect();

      service.setRequestHandler(() => false);
      client.failPublish = true;
      client.deliver(sessionTopic, 'm-busy', signRequest(sessionKey));
      await flush();

      expect(client.acked).not.toContain('m-busy');
      expect(repository.getOutbox()).toEqual([expect.objectContaining({ topic: sessionTopic, refused: true, response: expect.objectContaining({ requestId: 'r1' }) })]);

      // Redelivered in the same run: the stored refusal goes out, the request is not offered to the queue again.
      const offered: DappRequest[] = [];

      service.setRequestHandler(request => offered.push(request) > 0);
      client.failPublish = false;
      client.deliver(sessionTopic, 'm-busy', signRequest(sessionKey));
      await flush();

      expect(offered).toEqual([]);
      expect(client.lastOn(sessionTopic, sessionKey)).toMatchObject({ id: 'r1', response: { status: 'failure', error: { code: 'REQUEST_IN_PROGRESS' } } });
      expect(client.acked).toContain('m-busy');
      expect(repository.getOutbox()).toEqual([]);
    });

    it('resends an invalid-request refusal after a restart', async () => {
      const { sessionKey, sessionTopic } = await connect();
      const invalid = sealRelayMessage(sessionKey, { type: 'request', id: 'r9', method: 'connect', expiresAt: NOW + 1000 });

      client.failPublish = true;
      client.deliver(sessionTopic, 'm-bad', invalid);
      await flush();
      expect(client.acked).not.toContain('m-bad');

      const restartedClient = new FakeRelayClient();
      const restarted = new RelayService(repository, restartedClient, connectedApps, { getCurrentAccount: () => ({ id: 'acc1' }) } as unknown as AccountService, () => NOW);

      restartedClient.deliver(sessionTopic, 'm-bad', invalid);
      await flush();

      expect(restarted.getTopics()).toEqual([sessionTopic]);
      expect(restartedClient.lastOn(sessionTopic, sessionKey)).toMatchObject({ id: 'r9', response: { error: { message: 'Unsupported method connect' } } });
      expect(restartedClient.acked).toContain('m-bad');
      expect(repository.getOutbox()).toEqual([]);
    });

    it('does not refuse a request whose id still waits for the user', async () => {
      const { sessionKey, sessionTopic } = await connect();

      client.deliver(sessionTopic, 'm-req', signRequest(sessionKey));
      const before = client.published.length;

      client.deliver(sessionTopic, 'm-dup', sealRelayMessage(sessionKey, { type: 'request', id: 'r1', method: 'connect', expiresAt: NOW + 1000 }));
      await flush();

      expect(client.published).toHaveLength(before);
      expect(client.acked).toContain('m-dup');
      expect(client.acked).not.toContain('m-req');

      await service.handleCallback(answer(received[0]));
      expect(client.acked).toContain('m-req');
    });

    it('evicts refusals before wallet results when the outbox is full', async () => {
      const { sessionKey, sessionTopic } = await connect();
      const results = Array.from({ length: 50 }, (_, index) => ({
        topic: sessionTopic, response: { requestId: `s${index}`, status: DappResponseStatus.SUCCESS }, createdAt: NOW,
      }));
      const before = client.published.length;

      repository.saveOutbox(results);
      service.setRequestHandler(() => false);
      client.deliver(sessionTopic, 'm-busy', signRequest(sessionKey, 'busy'));
      await flush();

      expect(repository.getOutbox()).toEqual(results);
      // Given up at once: not sent, and acked rather than left looking pending.
      expect(client.published).toHaveLength(before);
      expect(client.acked).toContain('m-busy');
    });

    it('gives up a rate-limited refusal and resends wallet results ahead of refusals', async () => {
      const { sessionKey, sessionTopic } = await connect();

      service.setRequestHandler(() => false);
      client.failPublish = new RelayError('rate_limited', 'slow down');
      client.deliver(sessionTopic, 'm-busy', signRequest(sessionKey));
      await flush();

      expect(client.acked).toContain('m-busy');
      expect(repository.getOutbox()).toEqual([]);

      // Stored refusal still waiting (offline), then a wallet result stored after it.
      client.failPublish = true;
      client.deliver(sessionTopic, 'm-bad', sealRelayMessage(sessionKey, { type: 'request', id: 'r2', method: 'connect', expiresAt: NOW + 1000 }));
      service.setRequestHandler(request => received.push(request) > 0);
      client.deliver(sessionTopic, 'm-req', signRequest(sessionKey, 'r3'));
      await expect(service.handleCallback(answer(received[0]))).rejects.toThrow('offline');

      client.failPublish = false;
      const before = client.published.length;

      service.start();
      await flush();

      expect(client.published.slice(before).map(item => (openRelayMessage(sessionKey, item.message) as { id: string }).id)).toEqual(['r3', 'r2']);
    });

    it('gives up a refusal and acks its request when the topic is full, so the topic can drain', async () => {
      const { sessionKey, sessionTopic } = await connect();

      service.setRequestHandler(() => false);
      client.failPublish = new RelayError('topic_full', 'topic is full');
      client.deliver(sessionTopic, 'm-busy', signRequest(sessionKey));
      await flush();

      expect(client.acked).toContain('m-busy');
      expect(repository.getOutbox()).toEqual([]);
    });

    it('keeps a stored refusal after a restart until its request is delivered again', async () => {
      const { sessionKey, sessionTopic } = await connect();

      service.setRequestHandler(() => false);
      client.failPublish = true;
      client.deliver(sessionTopic, 'm-busy', signRequest(sessionKey));
      await flush();

      const restartedClient = new FakeRelayClient();
      const restarted = new RelayService(repository, restartedClient, connectedApps, { getCurrentAccount: () => ({ id: 'acc1' }) } as unknown as AccountService, () => NOW);
      const offered: DappRequest[] = [];

      restarted.setRequestHandler(request => offered.push(request) > 0);
      restarted.start();
      await flush();

      // Sent now, the redelivered request would find nothing stored and be asked as a new one.
      expect(restartedClient.published).toEqual([]);

      restartedClient.deliver(sessionTopic, 'm-busy', signRequest(sessionKey));
      await flush();

      expect(offered).toEqual([]);
      expect(restartedClient.lastOn(sessionTopic, sessionKey)).toMatchObject({ id: 'r1', response: { error: { code: 'REQUEST_IN_PROGRESS' } } });
      expect(restartedClient.acked).toContain('m-busy');
    });

    it('acks a second message with an id whose stored answer is still unsent, keeping the first for that answer', async () => {
      const { sessionKey, sessionTopic } = await connect();

      client.failPublish = true;
      client.deliver(sessionTopic, 'm-bad', sealRelayMessage(sessionKey, { type: 'request', id: 'r1', method: 'connect', expiresAt: NOW + 1000 }));
      await flush();
      client.deliver(sessionTopic, 'm-dup', signRequest(sessionKey));
      await flush();

      expect(client.acked).toContain('m-dup');
      expect(client.acked).not.toContain('m-bad');

      client.failPublish = false;
      client.deliver(sessionTopic, 'm-bad', sealRelayMessage(sessionKey, { type: 'request', id: 'r1', method: 'connect', expiresAt: NOW + 1000 }));
      await flush();

      expect(received).toEqual([]);
      expect(client.acked).toContain('m-bad');
    });
  });

  it('answers invalid or unsupported session requests with a failure', async () => {
    const { sessionKey, sessionTopic } = await connect();

    client.deliver(sessionTopic, 'm1', sealRelayMessage(sessionKey, { type: 'request', id: 'r1', method: 'connect', expiresAt: NOW + 1000 }));
    expect(client.lastOn(sessionTopic, sessionKey)).toMatchObject({ id: 'r1', response: { status: 'failure', error: { code: 'INVALID_REQUEST', message: 'Unsupported method connect' } } });

    client.deliver(sessionTopic, 'm2', sealRelayMessage(sessionKey, { type: 'request', id: 'r2', method: 'sign-transaction', chainId: 'test', params: { messages: [] } }));
    expect(client.lastOn(sessionTopic, sessionKey)).toMatchObject({ id: 'r2', response: { error: { message: 'expiresAt is required for transaction requests' } } });
    expect(received).toHaveLength(0);
  });

  it('tells the app when the queue is full, and leaves requests unacked until a handler is set', async () => {
    const { sessionKey, sessionTopic } = await connect();
    const request = (id: string) => sealRelayMessage(sessionKey, {
      type: 'request', id, method: 'sign-transaction', chainId: 'test', expiresAt: NOW + 1000, params: { messages: [] },
    });

    service.setRequestHandler(() => false);
    client.deliver(sessionTopic, 'm1', request('r1'));
    expect(client.lastOn(sessionTopic, sessionKey)).toMatchObject({ id: 'r1', response: { error: { code: 'REQUEST_IN_PROGRESS' } } });
    await Promise.resolve();
    await Promise.resolve();
    expect(client.acked).toContain('m1');

    service.setRequestHandler(null);
    client.deliver(sessionTopic, 'm2', request('r2'));
    expect(client.acked).not.toContain('m2');
  });

  it('ignores messages it cannot decrypt', async () => {
    const { sessionTopic } = await connect();

    client.deliver(sessionTopic, 'm1', sealRelayMessage(randomBytes(32), { type: 'request', id: 'r1' }));
    expect(received).toHaveLength(0);
    expect(client.acked).toContain('m1');
  });

  it('sends a rejection without creating a session', async () => {
    const dapp = createDapp();
    const pending = service.pair(dapp.url);

    client.deliver(dapp.pairingTopic, 'proposal', dapp.proposal());
    const request = await pending;

    await service.handleCallback(buildCallbackUrl(request.callbackUrl!, { requestId: 'p1', status: DappResponseStatus.FAILURE, error: { code: 'USER_REJECTED', message: 'no' } }));

    const response = client.lastOn(dapp.pairingTopic, dapp.pairingKey);

    expect(response).toEqual({ type: 'pair_response', id: 'p1', response: { requestId: 'p1', status: 'failure', error: { code: 'USER_REJECTED', message: 'no' } } });
    expect(repository.getSessions()).toEqual([]);
    expect(client.topics).toEqual([]);
  });

  it('drops the session again when its key cannot be sent, never touching the one it would replace', async () => {
    const first = await connect();
    const dapp = createDapp();
    const pending = service.pair(dapp.url);

    client.deliver(dapp.pairingTopic, 'proposal-2', dapp.proposal());
    const request = await pending;
    const before = client.history.length;

    client.failPublish = true;
    await expect(service.handleCallback(buildCallbackUrl(request.callbackUrl!, { requestId: 'p1', status: DappResponseStatus.SUCCESS }))).rejects.toThrow('offline');
    expect(service.getTopics()).toEqual([first.sessionTopic]);
    expect(client.history.slice(before).every(topics => topics.includes(first.sessionTopic))).toBe(true);
  });

  describe('assertActive', () => {
    const requestOn = (topic: string, accountId?: string): DappRequest => ({
      requestId: 'r1',
      method: DappMethod.SIGN_TRANSACTION,
      callbackUrl: relayCallbackUrl(topic),
      callbackOrigin: ORIGIN,
      dapp: DAPP,
      chainId: 'test',
      messages: [],
      memo: '',
      receivedAt: NOW,
      ...(accountId ? { accountId } : {}),
    });

    it('accepts a live session on its account and a pending pairing', async () => {
      const dapp = createDapp();
      const pending = service.pair(dapp.url);

      client.deliver(dapp.pairingTopic, 'proposal-a', dapp.proposal());
      const connectRequest = await pending;

      expect(() => service.assertActive(connectRequest)).not.toThrow();

      connectedApps.touch(ORIGIN, DAPP, 'acc1', 'net1');
      await service.handleCallback(buildCallbackUrl(connectRequest.callbackUrl!, { requestId: 'p1', status: DappResponseStatus.SUCCESS }));
      const [topic] = service.getTopics();

      expect(() => service.assertActive(requestOn(topic, 'acc1'))).not.toThrow();
      expect(() => service.assertActive(requestOn(topic, 'acc2'))).toThrow('disconnected');
      expect(() => service.assertActive({ ...requestOn(topic), callbackUrl: 'https://app.example/cb' })).not.toThrow();
    });

    it('refuses a queued request once its session has ended', async () => {
      const { sessionKey, sessionTopic } = await connect();

      client.deliver(sessionTopic, 'd1', sealRelayMessage(sessionKey, { type: 'session_delete', id: 'd1' }));
      expect(() => service.assertActive(requestOn(sessionTopic, 'acc1'))).toThrow('This app was disconnected from Adena. Connect it again to continue.');
    });
  });

  it('gives up when the app never sends its proposal', async () => {
    jest.useFakeTimers();

    try {
      const dapp = createDapp();
      const pending = service.pair(dapp.url);

      expect(client.topics).toEqual([dapp.pairingTopic]);
      jest.advanceTimersByTime(PROPOSAL_WAIT_MS);
      await expect(pending).rejects.toThrow('The app did not respond');
      expect(client.topics).toEqual([]);
    }
    finally {
      jest.useRealTimers();
    }
  });

  it('rejects an invalid proposal', async () => {
    const dapp = createDapp();
    const pending = service.pair(dapp.url);

    client.deliver(dapp.pairingTopic, 'proposal', dapp.proposal({ dapp: { name: 'X', url: 'http://x.io' } }));
    await expect(pending).rejects.toThrow('dapp.url must be an https URL');
  });

  it('ends the session when the dApp deletes it, acking before the topic goes', async () => {
    const { sessionKey, sessionTopic } = await connect();
    const changed = jest.fn();
    const order: string[] = [];
    const ack = client.ack.bind(client);
    const setTopics = client.setTopics.bind(client);

    client.ack = (topic, messageId) => {
      order.push(`ack:${messageId}`);
      ack(topic, messageId);
    };

    client.setTopics = (topics) => {
      order.push(`topics:${topics.length}`);
      setTopics(topics);
    };

    service.onSessionsChanged(changed);
    client.deliver(sessionTopic, 'm1', sealRelayMessage(sessionKey, { type: 'session_delete', id: 'd1' }));

    expect(order).toEqual(['ack:m1', 'topics:0']);

    expect(repository.getSessions()).toEqual([]);
    expect(client.topics).toEqual([]);
    expect(changed).toHaveBeenCalled();
  });

  it('tells the dApp when the user disconnects the app', async () => {
    const { sessionKey, sessionTopic } = await connect();

    connectedApps.disconnect(ORIGIN);
    await Promise.resolve();

    expect(repository.getSessions()).toEqual([]);
    expect(client.lastOn(sessionTopic, sessionKey)).toMatchObject({ type: 'session_delete' });
  });

  it('replaces an earlier session of the same app and account', async () => {
    const first = await connect();
    const second = await connect();

    expect(service.getTopics()).toEqual([second.sessionTopic]);
    expect(client.lastOn(first.sessionTopic, first.sessionKey)).toMatchObject({ type: 'session_delete' });
  });

  it('forgets expired sessions on start', async () => {
    const { sessionTopic } = await connect();
    const later = new RelayService(repository, client, connectedApps, {} as AccountService, () => NOW + 8 * 24 * 60 * 60 * 1000);

    expect(later.getTopics()).toEqual([]);
    later.start();
    expect(repository.getSessions()).toEqual([]);
    expect(client.published.some(item => item.topic === sessionTopic && item.options.ttl === 604800)).toBe(false);
  });

  it('refuses to pair without a relay', async () => {
    const offline = new RelayService(new MemoryRelaySessionRepository(), null, connectedApps, {} as AccountService, () => NOW);

    expect(offline.isAvailable()).toBe(false);
    await expect(offline.pair(createDapp().url)).rejects.toThrow('not available');
  });

  it('keeps one client id per install', () => {
    const id = service.clientId();

    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(service.clientId()).toBe(id);
  });
});
