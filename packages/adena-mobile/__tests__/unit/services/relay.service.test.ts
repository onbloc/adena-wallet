import { buildCallbackUrl } from '../../../src/deeplink/dapp-protocol';
import { DappMethod, DappRequest, DappResponseStatus } from '../../../src/domain/dapp';
import { createRelayKeyPair, RELAY_MAX_MESSAGE_CHARS, sealRelayMessage } from '../../../src/relay/relay-crypto';
import { relayCallbackUrl } from '../../../src/relay/relay-protocol';
import { MemoryRelaySessionRepository } from '../../../src/repositories/relay-session.repository';
import { AccountService } from '../../../src/services/account.service';
import { MAX_RELAY_SESSIONS, PROPOSAL_WAIT_MS, RelayPairingError, RelayService } from '../../../src/services/relay.service';
import { randomBytes } from '../../../src/utils/id';
import { createDapp, createRelayHarness, DAPP, NOW, ORIGIN, RelayHarness } from '../../helpers/relay-harness';

const addpkg = (body: string) => [{
  type: '/vm.m_addpkg', value: { creator: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5', package: { name: 'main', path: 'gno.land/r/demo/x', files: [{ name: 'a.gno', body }] } },
}];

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

describe('RelayService', () => {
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
    expect(client.published.filter(item => item.topic === dapp.pairingTopic).map(item => item.options)).toEqual([{ ttl: 300 }]);
    expect(client.published.filter(item => item.topic === sessionTopic).map(item => item.options)).toEqual([{ ttl: 300 }]);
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
    expect(client.published.at(-1)?.options).toEqual({ ttl: 360 });
    expect(client.acked).toContain('m-req');
  });

  it('queues message signatures over a session', async () => {
    const { sessionKey, sessionTopic } = await connect();

    client.deliver(sessionTopic, 'm-sign', sealRelayMessage(sessionKey, {
      type: 'request',
      id: 's1',
      method: 'sign-arbitrary',
      expiresAt: NOW + 60_000,
      params: { signer: 'g1abc', data: 'Sign in', purpose: 'auth/SignIn' },
    }));

    expect(received).toEqual([expect.objectContaining({
      requestId: 's1',
      method: 'sign-arbitrary',
      callbackOrigin: ORIGIN,
      callbackUrl: relayCallbackUrl(sessionTopic),
      signer: 'g1abc',
      data: 'Sign in',
      purpose: 'auth/SignIn',
    })]);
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
    // Kept on the relay for the rest of the ended session plus the clock skew.
    expect(client.ttlsOn(sessions[0].topic, Buffer.from(sessions[0].key, 'hex'), 'session_delete')).toEqual([360]);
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

  it('answers invalid or unsupported session requests with a failure', async () => {
    const { sessionKey, sessionTopic } = await connect();

    client.deliver(sessionTopic, 'm1', sealRelayMessage(sessionKey, { type: 'request', id: 'r1', method: 'connect', expiresAt: NOW + 1000 }));
    expect(client.lastOn(sessionTopic, sessionKey)).toMatchObject({ id: 'r1', response: { status: 'failure', error: { code: 'INVALID_REQUEST', message: 'Unsupported method' } } });

    client.deliver(sessionTopic, 'm2', sealRelayMessage(sessionKey, { type: 'request', id: 'r2', method: 'sign-transaction', chainId: 'test', params: { messages: [] } }));
    expect(client.lastOn(sessionTopic, sessionKey)).toMatchObject({ id: 'r2', response: { error: { message: 'expiresAt is required for transaction requests' } } });
    expect(received).toHaveLength(0);
  });

  it('tells the app when the queue is full, and leaves requests unacked until a handler is set', async () => {
    const { sessionKey, sessionTopic } = await connect();
    const request = (id: string) => sealRelayMessage(sessionKey, {
      type: 'request', id, method: 'sign-transaction', chainId: 'test', expiresAt: NOW + 1000, params: { messages: [] },
    });

    service.setRequestHandler(() => 'full');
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
    expect(client.published.filter(item => item.topic === dapp.pairingTopic).map(item => item.options)).toEqual([{ ttl: 300 }]);
    expect(repository.getSessions()).toEqual([]);
    expect(client.topics).toEqual([]);
  });

  it('answers a connect request it could not show', async () => {
    const dapp = createDapp();
    const pending = service.pair(dapp.url);

    client.deliver(dapp.pairingTopic, 'proposal', dapp.proposal());
    await service.refusePairing(await pending);

    expect(client.lastOn(dapp.pairingTopic, dapp.pairingKey)).toMatchObject({ type: 'pair_response', id: 'p1', response: { status: 'failure', error: { code: 'REQUEST_IN_PROGRESS' } } });
    expect(repository.getSessions()).toEqual([]);
    expect(client.topics).toEqual([]);
  });

  it('knows an answer the relay has not taken yet', async () => {
    const { sessionKey, sessionTopic } = await connect();

    expect(service.hasUnsentAnswers()).toBe(false);
    client.deliver(sessionTopic, 'm1', sealRelayMessage(sessionKey, {
      type: 'request', id: 'r1', method: 'sign-transaction', chainId: 'test', expiresAt: NOW + 60_000, params: { messages: [] },
    }));

    const answer = service.handleCallback(buildCallbackUrl(received[0].callbackUrl!, { requestId: 'r1', status: DappResponseStatus.SUCCESS }));

    expect(service.hasUnsentAnswers()).toBe(true);
    await answer;
    expect(service.hasUnsentAnswers()).toBe(false);
  });

  it('drops the session again when its key cannot be sent, never touching the one it would replace', async () => {
    const first = await connect();
    const dapp = createDapp();
    const pending = service.pair(dapp.url);

    client.deliver(dapp.pairingTopic, 'proposal-2', dapp.proposal());
    const request = await pending;
    const before = client.history.length;

    client.failPublish = true;
    connectedApps.touch(request.callbackOrigin, request.dapp, 'acc1', 'net1');
    await expect(service.handleCallback(buildCallbackUrl(request.callbackUrl!, { requestId: 'p1', status: DappResponseStatus.SUCCESS }))).rejects.toThrow(RelayPairingError);
    expect(service.getTopics()).toEqual([first.sessionTopic]);
    expect(client.history.slice(before).every(topics => topics.includes(first.sessionTopic))).toBe(true);
    // The connection the first pairing made stays, and with it the first session.
    expect(connectedApps.isConnected(ORIGIN, 'acc1')).toBe(true);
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

  it('reports a live session only for its own app and account', async () => {
    await connect();

    expect(service.hasLiveSession(ORIGIN, 'acc1')).toBe(true);
    expect(service.hasLiveSession(ORIGIN, 'acc2')).toBe(false);
    expect(service.hasLiveSession('https://other.example.com', 'acc1')).toBe(false);

    const later = new RelayService(repository, client, connectedApps, {} as AccountService, () => NOW + 8 * 24 * 60 * 60 * 1000);

    expect(later.hasLiveSession(ORIGIN, 'acc1')).toBe(false);
  });

  it('keeps the earlier session when the replacing pairing is rejected', async () => {
    const first = await connect();
    const dapp = createDapp();
    const pending = service.pair(dapp.url);

    client.deliver(dapp.pairingTopic, 'proposal-2', dapp.proposal());
    const request = await pending;

    await service.handleCallback(buildCallbackUrl(request.callbackUrl!, { requestId: 'p1', status: DappResponseStatus.FAILURE, error: { code: 'USER_REJECTED', message: 'no' } }));

    expect(service.getTopics()).toEqual([first.sessionTopic]);
    expect(client.published.some(item => item.topic === first.sessionTopic && item.options.ttl === 604800)).toBe(false);
  });

  it('forgets expired sessions on start', async () => {
    const { sessionKey, sessionTopic } = await connect();
    const later = new RelayService(repository, client, connectedApps, {} as AccountService, () => NOW + 8 * 24 * 60 * 60 * 1000);

    expect(later.getTopics()).toEqual([]);
    later.start();
    expect(repository.getSessions()).toEqual([]);
    expect(client.ttlsOn(sessionTopic, sessionKey, 'session_delete')).toEqual([]);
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
describe('RelayService: a pairing whose answer cannot be sent', () => {
  const proposed = async (dapp = createDapp()) => {
    const pending = service.pair(dapp.url);

    client.deliver(dapp.pairingTopic, `proposal-${dapp.pairingTopic}`, dapp.proposal());
    return pending;
  };
  const approve = (request: DappRequest) =>
    service.handleCallback(buildCallbackUrl(request.callbackUrl!, { requestId: request.requestId, status: DappResponseStatus.SUCCESS }));
  // ConnectedAppService stamps connections with Date.now.
  const at = (time: number) => jest.spyOn(Date, 'now').mockReturnValue(time);

  afterEach(() => jest.restoreAllMocks());

  it('undoes the connection its approval made and asks for a new QR code', async () => {
    const request = await proposed();

    // What DappService.approveConnect does before the answer is sent.
    connectedApps.touch(request.callbackOrigin, request.dapp, 'acc1', 'net1');
    client.failPublish = true;

    const error = await service.handleCallback(buildCallbackUrl(request.callbackUrl!, { requestId: 'p1', status: DappResponseStatus.SUCCESS }))
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RelayPairingError);
    expect((error as Error).message).toBe('Could not connect to the app. Show a new QR code in the app and scan it again.');
    expect(connectedApps.isConnected(ORIGIN, 'acc1')).toBe(false);
    expect(repository.getSessions()).toEqual([]);
    expect(client.topics).toEqual([]);
  });

  const connections = () => connectedApps.getConnectedApps().map(app => `${app.accountId}/${app.networkId}`).sort();

  it('keeps a connection the approval only refreshed, even one made after the proposal arrived', async () => {
    at(1_000);
    connectedApps.touch(ORIGIN, DAPP, 'acc2', 'net2');
    const request = await proposed();

    // A deep link connects the same app while the pairing waits for review.
    connectedApps.touch(ORIGIN, DAPP, 'acc1', 'net1');
    at(2_000);
    connectedApps.touch(request.callbackOrigin, request.dapp, 'acc1', 'net1');
    client.failPublish = true;
    await expect(approve(request)).rejects.toThrow(RelayPairingError);

    expect(connections()).toEqual(['acc1/net1', 'acc2/net2']);
  });

  it('removes only the connection the approval created, on its network', async () => {
    at(1_000);
    connectedApps.touch(ORIGIN, DAPP, 'acc1', 'net1');
    const request = await proposed();

    at(2_000);
    connectedApps.touch(request.callbackOrigin, request.dapp, 'acc1', 'net2');
    client.failPublish = true;
    await expect(approve(request)).rejects.toThrow(RelayPairingError);

    expect(connections()).toEqual(['acc1/net1']);
  });

  it('removes the connection it created even when another one was used while the answer was on its way', async () => {
    at(1_000);
    connectedApps.touch(ORIGIN, DAPP, 'acc1', 'net0');
    const request = await proposed();
    let fail: (error: Error) => void = () => undefined;

    client.publishGate = new Promise((_, reject) => {
      fail = reject;
    });
    at(2_000);
    connectedApps.touch(request.callbackOrigin, request.dapp, 'acc1', 'net1');
    const answered = approve(request);

    // A transaction of the app's earlier session, approved on another network meanwhile.
    at(3_000);
    connectedApps.markUsed(ORIGIN, 'acc1', 'net2');
    fail(new Error('offline'));
    await expect(answered).rejects.toThrow(RelayPairingError);

    expect(connections()).toEqual(['acc1/net0', 'acc1/net2']);
  });

  it('keeps an earlier connection when the clock went back', async () => {
    at(5_000);
    connectedApps.touch(ORIGIN, DAPP, 'acc1', 'net0');
    const request = await proposed();

    at(4_000);
    connectedApps.touch(request.callbackOrigin, request.dapp, 'acc1', 'net1');
    client.failPublish = true;
    await expect(approve(request)).rejects.toThrow(RelayPairingError);

    expect(connections()).toEqual(['acc1/net0']);
  });

  it('keeps the session of another pairing from the same app when this one fails', async () => {
    const first = await proposed();
    const second = await proposed();

    at(1_000);
    connectedApps.touch(second.callbackOrigin, second.dapp, 'acc1', 'net1');
    await approve(second);
    const [kept] = service.getTopics();

    at(2_000);
    connectedApps.touch(first.callbackOrigin, first.dapp, 'acc1', 'net1');
    client.failPublish = true;
    await expect(approve(first)).rejects.toThrow(RelayPairingError);

    expect(connections()).toEqual(['acc1/net1']);
    expect(service.getTopics()).toEqual([kept]);
  });

  it('sends an approval made without an account as a failure, without its data', async () => {
    const accountless = new RelayService(repository, client, connectedApps, { getCurrentAccount: () => null } as unknown as AccountService, () => NOW);
    const dapp = createDapp();
    const pending = accountless.pair(dapp.url);

    client.deliver(dapp.pairingTopic, 'proposal-accountless', dapp.proposal());
    const request = await pending;

    await accountless.handleCallback(buildCallbackUrl(request.callbackUrl!, { requestId: 'p1', status: DappResponseStatus.SUCCESS, data: { address: 'g1me' } }));
    expect(client.lastOn(dapp.pairingTopic, dapp.pairingKey)).toEqual({
      type: 'pair_response', id: 'p1', response: { requestId: 'p1', status: 'failure', error: { code: 'WALLET_NOT_FOUND', message: 'No account available' } },
    });
  });

  it('settles a rejection the app cannot be told about without an error', async () => {
    const request = await proposed();

    client.failPublish = true;
    await expect(service.handleCallback(buildCallbackUrl(request.callbackUrl!, {
      requestId: 'p1', status: DappResponseStatus.FAILURE, error: { code: 'USER_REJECTED', message: 'no' },
    }))).resolves.toBe(true);
    expect(repository.getSessions()).toEqual([]);
  });
});

describe('RelayService: session_delete lifetime', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const ends: Record<string, () => Promise<unknown>> = {
    'a disconnect': async () => {
      connectedApps.disconnect(ORIGIN);
      await Promise.resolve();
    },
    'a new pairing of the same app': () => connect(),
    'a factory reset': () => service.reset(),
  };

  it.each(Object.keys(ends).flatMap(end => [
    [end, 'right after it was made', 0, [604800]],
    [end, '6 days in', 6 * DAY, [86700]],
    [end, '3 s before it expires', 7 * DAY - 3000, [303]],
    [end, 'once it has expired', 7 * DAY, []],
  ]))('keeps the notice of %s %s for the rest of the session plus the clock skew', async (end, _, elapsed, ttls) => {
    const { sessionKey, sessionTopic } = await connect();

    clock.now = NOW + (elapsed as number);
    await ends[end as string]();

    expect(client.ttlsOn(sessionTopic, sessionKey, 'session_delete')).toEqual(ttls);
  });

  it.each([
    ['2 minutes behind, 90 s late', 2 * 60_000, 90_000],
    ['5 minutes behind, 5 minutes late', 5 * 60_000, 5 * 60_000],
  ])('still reaches a dApp whose clock runs behind and that got the pairing response late: %s', async (_, behind, late) => {
    const { response, sessionKey, sessionTopic } = await connect();
    const receivedAt = NOW + late;
    // The dApp ends the session on its own clock, at most 7 days after it got the response.
    const dappExpiresAt = Math.min(response.expiresAt as number, receivedAt - behind + 7 * DAY);
    const dappEndsAt = dappExpiresAt + behind;

    expect(dappEndsAt).toBe(NOW + 7 * DAY + late);

    // Disconnected while the dApp is offline; it reconnects 45 s after the wallet's own deadline.
    clock.now = NOW + 7 * DAY - 60_000;
    connectedApps.disconnect(ORIGIN);
    await Promise.resolve();

    const [ttl] = client.ttlsOn(sessionTopic, sessionKey, 'session_delete');
    const keptUntil = clock.now + ttl * 1000;

    expect(keptUntil).toBeGreaterThan(NOW + 7 * DAY + 45_000);
    expect(keptUntil).toBeGreaterThanOrEqual(dappEndsAt);
  });
});

describe('RelayService: signed responses and the relay message cap', () => {
  it('refuses a sign-transaction request before the user is asked when its answer would not fit', async () => {
    const { sessionKey, sessionTopic } = await connect();
    const large = (id: string, method: string) => sealRelayMessage(sessionKey, {
      type: 'request', id, method, chainId: 'test', expiresAt: NOW + 60_000, params: { messages: addpkg('x'.repeat(60_000)) },
    });

    client.deliver(sessionTopic, 'm-sign', large('r1', 'sign-transaction'));
    expect(client.lastOn(sessionTopic, sessionKey)).toMatchObject({
      id: 'r1', response: { status: 'failure', error: { code: 'INVALID_REQUEST', message: 'The signed transaction is too large to send back over the relay.' } },
    });
    expect(received).toEqual([]);

    // A broadcast answers with its hash only.
    client.deliver(sessionTopic, 'm-broadcast', large('r2', 'sign-and-broadcast'));
    expect(received).toEqual([expect.objectContaining({ requestId: 'r2' })]);
  });

  it('answers with a failure instead of an answer the relay would refuse', async () => {
    const { sessionKey, sessionTopic } = await connect();

    client.deliver(sessionTopic, 'm-req', sealRelayMessage(sessionKey, {
      type: 'request', id: 'r1', method: 'sign-transaction', chainId: 'test', expiresAt: NOW + 60_000, params: { messages: [] },
    }));
    await service.handleCallback(buildCallbackUrl(received[0].callbackUrl!, {
      requestId: 'r1', status: DappResponseStatus.SUCCESS, data: { signedTx: 'A'.repeat(RELAY_MAX_MESSAGE_CHARS) },
    }));

    expect(client.lastOn(sessionTopic, sessionKey)).toMatchObject({
      id: 'r1', response: { status: 'failure', error: { message: 'The answer is too large to send back over the relay.' } },
    });
    expect(client.acked).toContain('m-req');
    expect(repository.getOutbox()).toEqual([]);
  });
});
