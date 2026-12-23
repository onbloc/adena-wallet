import { buildCallbackUrl } from '../../../src/deeplink/dapp-protocol';
import { DappRequest, DappResponseStatus } from '../../../src/domain/dapp';
import { RelayError } from '../../../src/infrastructure/relay/relay-client';
import { openRelayMessage, sealRelayMessage } from '../../../src/relay/relay-crypto';
import { relayCallbackUrl } from '../../../src/relay/relay-protocol';
import { StorageRelaySessionRepository } from '../../../src/repositories/relay-session.repository';
import { AccountService } from '../../../src/services/account.service';
import { RATE_LIMIT_RETRY_MS, RelayService } from '../../../src/services/relay.service';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';
import { HOSTILE_TEXT } from '../../helpers/hostile-text';
import { createRelayHarness, FakeRelayClient, NOW, RelayHarness } from '../../helpers/relay-harness';

let client: RelayHarness['client'];
let clock: RelayHarness['clock'];
let connectedApps: RelayHarness['connectedApps'];
let repository: RelayHarness['repository'];
let service: RelayHarness['service'];
let received: RelayHarness['received'];
let connect: RelayHarness['connect'];

beforeEach(() => {
  ({ client, clock, connectedApps, repository, service, received, connect } = createRelayHarness());
});

// Clears a pending rate-limit retry.
afterEach(() => service.stop());

describe('RelayService: answers that cannot be sent yet', () => {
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

  it('keeps an answer on the relay until its request expires, also when it is sent later', async () => {
    const { sessionKey, sessionTopic } = await connect();
    const HOUR = 60 * 60_000;
    const request = (id: string) => sealRelayMessage(sessionKey, {
      type: 'request', id, method: 'sign-and-broadcast', chainId: 'test', expiresAt: NOW + HOUR, params: { messages: [] },
    });
    // The first one answers the pairing.
    const ttls = () => client.ttlsOn(sessionTopic, sessionKey, 'response').slice(1);

    client.deliver(sessionTopic, 'm1', request('r1'));
    clock.now = NOW + 10 * 60_000;
    await service.handleCallback(answer(received[0]));
    expect(ttls()).toEqual([3300]);

    client.deliver(sessionTopic, 'm2', request('r2'));
    client.failPublish = true;
    await expect(service.handleCallback(answer(received[1]))).rejects.toThrow('offline');
    expect(repository.getOutbox()).toEqual([expect.objectContaining({ expiresAt: NOW + HOUR })]);

    // Sent after a restart, from the stored entry alone.
    const restartedClient = new FakeRelayClient();
    const restarted = new RelayService(repository, restartedClient, connectedApps, { getCurrentAccount: () => ({ id: 'acc1' }) } as unknown as AccountService, () => NOW + 30 * 60_000);

    restarted.start();
    await Promise.resolve();
    await Promise.resolve();
    restarted.stop();
    expect(restartedClient.ttlsOn(sessionTopic, sessionKey, 'response')).toEqual([2100]);
  });

  it.each([
    ['4 minutes', 4 * 60_000],
    ['5 minutes', 5 * 60_000],
  ])('still answers a dApp %s behind that reconnects before its own request deadline', async (_, behind) => {
    const { sessionKey, sessionTopic } = await connect();
    const lifetime = 10 * 60_000;

    // Made at NOW with the dApp's slow clock, so its deadline really passes at NOW + lifetime.
    client.deliver(sessionTopic, 'm1', sealRelayMessage(sessionKey, {
      type: 'request', id: 'r1', method: 'sign-and-broadcast', chainId: 'test', expiresAt: NOW - behind + lifetime, params: { messages: [] },
    }));
    await service.handleCallback(answer(received[0]));

    const ttl = client.ttlsOn(sessionTopic, sessionKey, 'response').at(-1)!;

    expect(NOW + ttl * 1000).toBeGreaterThan(NOW + 8 * 60_000);
    expect(NOW + ttl * 1000).toBeGreaterThanOrEqual(NOW + lifetime);
  });

  it('keeps a queue-full refusal until its request expires, and an invalid request\'s for 5 minutes', async () => {
    const { sessionKey, sessionTopic } = await connect();
    const request = (id: string, method: string) => sealRelayMessage(sessionKey, {
      type: 'request', id, method, chainId: 'test', expiresAt: NOW + 3_600_000, params: { messages: [] },
    });

    service.setRequestHandler(() => 'full');
    client.deliver(sessionTopic, 'm1', request('r1', 'sign-transaction'));
    client.deliver(sessionTopic, 'm2', request('r2', 'connect'));
    await Promise.resolve();
    expect(client.ttlsOn(sessionTopic, sessionKey, 'response').slice(1)).toEqual([3900, 300]);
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

    restarted.setRequestHandler((request) => {
      queued.push(request);
      return 'queued';
    });
    restartedClient.deliver(sessionTopic, 'm-req', signRequest(sessionKey));
    await Promise.resolve();
    await Promise.resolve();

    expect(queued).toEqual([]);
    expect(restartedClient.lastOn(sessionTopic, sessionKey)).toMatchObject({ type: 'response', id: 'r1', response: { data: { signedTx: 'SIGNED' } } });
    expect(restartedClient.acked).toContain('m-req');
  });

  it('drops sessions and unsent answers made on another relay after the build switches relays', async () => {
    const store = new MemoryKeyValueStore();
    const dev = createRelayHarness(new StorageRelaySessionRepository(store, 'wss://dev-relay'));
    const { sessionKey, sessionTopic } = await dev.connect();
    const clientId = dev.service.clientId();

    dev.client.deliver(sessionTopic, 'm-req', signRequest(sessionKey));
    dev.client.failPublish = true;
    await expect(dev.service.handleCallback(answer(dev.received[0]))).rejects.toThrow('offline');
    expect(dev.repository.getOutbox()).toHaveLength(1);
    dev.service.stop();

    // Same storage after an update to a build on another relay: nothing is resent there, the dApp pairs again.
    const prdRepository = new StorageRelaySessionRepository(store, 'wss://prd-relay');
    const prdClient = new FakeRelayClient();
    const prd = new RelayService(prdRepository, prdClient, dev.connectedApps, { getCurrentAccount: () => ({ id: 'acc1' }) } as unknown as AccountService, () => NOW);

    prd.start();
    prdClient.deliver(sessionTopic, 'm-req', signRequest(sessionKey));

    for (let index = 0; index < 20; index += 1) {
      await Promise.resolve();
    }

    prd.stop();

    expect(prd.getTopics()).toEqual([]);
    expect(prdClient.topics).toEqual([]);
    expect(prdClient.published).toEqual([]);
    expect(prdRepository.getOutbox()).toEqual([]);
    expect(prd.clientId()).toBe(clientId);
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

  // Stored answers are resent one after another.
  const flush = async () => {
    for (let index = 0; index < 20; index += 1) {
      await Promise.resolve();
    }
  };

  it('keeps a queue-full refusal and acks the request only once the refusal is sent', async () => {
    const { sessionKey, sessionTopic } = await connect();

    service.setRequestHandler(() => 'full');
    client.failPublish = true;
    client.deliver(sessionTopic, 'm-busy', signRequest(sessionKey));
    await flush();

    expect(client.acked).not.toContain('m-busy');
    expect(repository.getOutbox()).toEqual([expect.objectContaining({ topic: sessionTopic, refused: true, response: expect.objectContaining({ requestId: 'r1' }) })]);

    // Redelivered in the same run: the stored refusal goes out, the request is not offered to the queue again.
    const offered: DappRequest[] = [];

    service.setRequestHandler((request) => {
      offered.push(request);
      return 'queued';
    });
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
    expect(restartedClient.lastOn(sessionTopic, sessionKey)).toMatchObject({ id: 'r9', response: { error: { message: 'Unsupported method' } } });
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
    service.setRequestHandler(() => 'full');
    client.deliver(sessionTopic, 'm-busy', signRequest(sessionKey, 'busy'));
    await flush();

    expect(repository.getOutbox()).toEqual(results);
    // Given up at once: not sent, and acked rather than left looking pending.
    expect(client.published).toHaveLength(before);
    expect(client.acked).toContain('m-busy');
  });

  describe('rate limited', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const limited = () => new RelayError('rate_limited', 'slow down');
    const later = async (ms: number) => {
      jest.advanceTimersByTime(ms);
      await flush();
    };

    it('tells when a retry sent the answer, not while it is only stored', async () => {
      const { sessionTopic } = await connect();
      const unsent: boolean[] = [];
      const stop = service.onAnswerSent(() => unsent.push(service.hasUnsentAnswers()));
      const answer = (requestId: string) => service.handleCallback(buildCallbackUrl(relayCallbackUrl(sessionTopic), { requestId, status: DappResponseStatus.SUCCESS }));

      client.failPublish = limited();
      await expect(answer('r1')).rejects.toThrow('slow down');
      await answer('r2');
      expect(unsent).toEqual([]);

      client.failPublish = false;
      await later(RATE_LIMIT_RETRY_MS);
      expect(unsent).toEqual([true, false]);

      stop();
      await answer('r3');
      expect(unsent).toHaveLength(2);
    });

    it('keeps a refusal and sends it again after a growing back-off, acking its request only then', async () => {
      const { sessionKey, sessionTopic } = await connect();

      service.setRequestHandler(() => 'full');
      client.failPublish = limited();
      client.deliver(sessionTopic, 'm-busy', signRequest(sessionKey));
      await flush();

      expect(client.acked).not.toContain('m-busy');
      expect(repository.getOutbox()).toEqual([expect.objectContaining({ refused: true })]);

      const attempts = client.attempts;

      await later(RATE_LIMIT_RETRY_MS - 1);
      expect(client.attempts).toBe(attempts);
      await later(1);
      expect(client.attempts).toBe(attempts + 1);

      // Still limited: the next try waits twice as long.
      client.failPublish = false;
      await later(2 * RATE_LIMIT_RETRY_MS - 1);
      expect(client.acked).not.toContain('m-busy');
      await later(1);

      expect(client.lastOn(sessionTopic, sessionKey)).toMatchObject({ id: 'r1', response: { error: { code: 'REQUEST_IN_PROGRESS' } } });
      expect(client.acked).toContain('m-busy');
      expect(repository.getOutbox()).toEqual([]);
    });

    it('sends wallet results ahead of refusals, and holds new refusals for the retry', async () => {
      const { sessionKey, sessionTopic } = await connect();

      client.deliver(sessionTopic, 'm-req', signRequest(sessionKey, 'r3'));
      client.failPublish = limited();
      await expect(service.handleCallback(answer(received[0]))).rejects.toThrow('slow down');

      // Refused while limited: stored, not sent ahead of the wallet result.
      client.failPublish = false;
      const before = client.published.length;

      client.deliver(sessionTopic, 'm-bad', sealRelayMessage(sessionKey, { type: 'request', id: 'r2', method: 'connect', expiresAt: NOW + 1000 }));
      await flush();
      expect(client.published).toHaveLength(before);

      await later(RATE_LIMIT_RETRY_MS);

      expect(client.published.slice(before).map(item => (openRelayMessage(sessionKey, item.message) as { id: string }).id)).toEqual(['r3', 'r2']);
      expect(client.acked).toEqual(expect.arrayContaining(['m-req', 'm-bad']));
    });

    it('schedules no retry for a publish that ends rate limited after stop', async () => {
      const { sessionKey, sessionTopic } = await connect();
      let release: () => void = () => undefined;

      client.deliver(sessionTopic, 'm-req', signRequest(sessionKey, 'r3'));
      client.publishGate = new Promise((resolve) => {
        release = resolve;
      });
      client.failPublish = limited();
      const answered = service.handleCallback(answer(received[0]));

      service.stop();
      release();
      await expect(answered).rejects.toThrow('slow down');

      const attempts = client.attempts;

      await later(10 * RATE_LIMIT_RETRY_MS);
      expect(client.attempts).toBe(attempts);
    });

    it('keeps a refusal that arrives while stored results are resent behind them', async () => {
      const { sessionKey, sessionTopic } = await connect();
      let release: () => void = () => undefined;

      client.deliver(sessionTopic, 'm-1', signRequest(sessionKey, 'r1'));
      client.deliver(sessionTopic, 'm-3', signRequest(sessionKey, 'r3'));
      client.failPublish = true;
      await expect(service.handleCallback(answer(received[0]))).rejects.toThrow('offline');
      await expect(service.handleCallback(answer(received[1]))).rejects.toThrow('offline');

      client.failPublish = false;
      client.publishGate = new Promise((resolve) => {
        release = resolve;
      });
      const before = client.published.length;

      service.start();
      client.deliver(sessionTopic, 'm-bad', sealRelayMessage(sessionKey, { type: 'request', id: 'r2', method: 'connect', expiresAt: NOW + 1000 }));
      client.publishGate = null;
      release();
      await flush();

      expect(client.published.slice(before).map(item => (openRelayMessage(sessionKey, item.message) as { id: string }).id)).toEqual(['r1', 'r3', 'r2']);
      expect(client.acked).toEqual(expect.arrayContaining(['m-1', 'm-3', 'm-bad']));
    });

    it('goes on with the other stored answers when one publish times out, then sends that one again', async () => {
      const { sessionKey, sessionTopic } = await connect();

      client.deliver(sessionTopic, 'm-1', signRequest(sessionKey, 'r1'));
      client.deliver(sessionTopic, 'm-2', signRequest(sessionKey, 'r2'));
      client.failPublish = true;
      await expect(service.handleCallback(answer(received[0]))).rejects.toThrow('offline');
      await expect(service.handleCallback(answer(received[1]))).rejects.toThrow('offline');

      client.failPublish = false;
      client.failures = [new RelayError('timeout', 'The relay did not answer')];
      const before = client.published.length;

      service.start();
      await flush();

      // r1 timed out; r2 still went, and its success let r1 go again without waiting for the back-off.
      expect(client.published.slice(before).map(item => (openRelayMessage(sessionKey, item.message) as { id: string }).id)).toEqual(['r2', 'r1']);
      expect(client.acked).toEqual(expect.arrayContaining(['m-1', 'm-2']));
      expect(repository.getOutbox()).toEqual([]);
    });

    it('sends a lone timed-out answer again after the back-off', async () => {
      const { sessionKey, sessionTopic } = await connect();

      client.deliver(sessionTopic, 'm-1', signRequest(sessionKey, 'r1'));
      client.failures = [new RelayError('timeout', 'The relay did not answer')];
      await expect(service.handleCallback(answer(received[0]))).rejects.toThrow('did not answer');
      expect(client.acked).not.toContain('m-1');

      await later(RATE_LIMIT_RETRY_MS);
      expect(client.acked).toContain('m-1');
      expect(repository.getOutbox()).toEqual([]);
    });

    it('sends wallet results ahead of refusals on start', async () => {
      const { sessionKey, sessionTopic } = await connect();

      client.failPublish = true;
      client.deliver(sessionTopic, 'm-bad', sealRelayMessage(sessionKey, { type: 'request', id: 'r2', method: 'connect', expiresAt: NOW + 1000 }));
      client.deliver(sessionTopic, 'm-req', signRequest(sessionKey, 'r3'));
      await expect(service.handleCallback(answer(received[0]))).rejects.toThrow('offline');

      client.failPublish = false;
      const before = client.published.length;

      service.start();
      await flush();

      expect(client.published.slice(before).map(item => (openRelayMessage(sessionKey, item.message) as { id: string }).id)).toEqual(['r3', 'r2']);
    });
  });

  it('gives up a refusal and acks its request when the topic is full, so the topic can drain', async () => {
    const { sessionKey, sessionTopic } = await connect();

    service.setRequestHandler(() => 'full');
    client.failPublish = new RelayError('topic_full', 'topic is full');
    client.deliver(sessionTopic, 'm-busy', signRequest(sessionKey));
    await flush();

    expect(client.acked).toContain('m-busy');
    expect(repository.getOutbox()).toEqual([]);
  });

  it('keeps a stored refusal after a restart until its request is delivered again', async () => {
    const { sessionKey, sessionTopic } = await connect();

    service.setRequestHandler(() => 'full');
    client.failPublish = true;
    client.deliver(sessionTopic, 'm-busy', signRequest(sessionKey));
    await flush();

    const restartedClient = new FakeRelayClient();
    const restarted = new RelayService(repository, restartedClient, connectedApps, { getCurrentAccount: () => ({ id: 'acc1' }) } as unknown as AccountService, () => NOW);
    const offered: DappRequest[] = [];

    restarted.setRequestHandler((request) => {
      offered.push(request);
      return 'queued';
    });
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
  it('acks a waiting request sent again under a new message id, keeping the first for its answer', async () => {
    const { sessionKey, sessionTopic } = await connect();

    client.deliver(sessionTopic, 'm-first', signRequest(sessionKey));
    client.deliver(sessionTopic, 'm-again', signRequest(sessionKey));

    expect(client.acked).toContain('m-again');
    expect(client.acked).not.toContain('m-first');

    await service.handleCallback(answer(received[0]));
    expect(client.acked).toContain('m-first');
  });

  it('acks a request whose id cannot be answered without replying', async () => {
    const { sessionKey, sessionTopic } = await connect();
    const before = client.published.length;

    client.deliver(sessionTopic, 'm-long-id', sealRelayMessage(sessionKey, { type: 'request', id: 'x'.repeat(129), method: 'connect', expiresAt: NOW + 1000 }));
    await flush();

    expect(client.published).toHaveLength(before);
    expect(client.acked).toContain('m-long-id');
    expect(repository.getOutbox()).toEqual([]);
  });

  it('does not repeat what the dApp sent in a refusal', async () => {
    const { sessionKey, sessionTopic } = await connect();

    client.deliver(sessionTopic, 'm-method', sealRelayMessage(sessionKey, { type: 'request', id: 'r1', method: HOSTILE_TEXT, expiresAt: NOW + 1000 }));
    await flush();

    const refusal = client.lastOn(sessionTopic, sessionKey) as { response: { error: { message: string } } };

    expect(refusal.response.error.message).toBe('Unsupported method');
    expect(client.acked).toContain('m-method');
  });
});
