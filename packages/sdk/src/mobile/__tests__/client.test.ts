import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AdenaMobile, AdenaMobileError, type AdenaMobileOptions } from '..';
import { createMemoryStorage, type MobileStorage } from '../storage';
import { FakeRelay, FakeWallet } from './fake-relay';

const MESSAGES = [{ type: '/vm.m_call', value: { caller: 'g1account', send: '', pkg_path: 'gno.land/r/demo/foo', func: 'Bar', args: [] } }];

const last = <T>(items: T[]): T => items[items.length - 1];
const flush = (): Promise<unknown> => vi.advanceTimersByTimeAsync(1);
const codeOf = (promise: Promise<unknown>): Promise<string> => promise.then(() => 'resolved', (error: AdenaMobileError) => error.code);

describe('AdenaMobile', () => {
  let relay: FakeRelay;
  let wallet: FakeWallet;
  let storage: MobileStorage;
  let opened: string[];
  let clients: AdenaMobile[];

  const create = (options: Partial<AdenaMobileOptions> = {}): AdenaMobile => {
    const client = new AdenaMobile({
      dapp: { name: 'dApp', url: 'https://dapp.example' },
      storage,
      tabStorage: createMemoryStorage(),
      isSameDevice: () => false,
      openLink: url => opened.push(url),
      createSocket: relay.createSocket,
      ...options,
    });

    clients.push(client);
    return client;
  };

  const connect = async (client: AdenaMobile): Promise<void> => {
    const connected = client.connect({ chainId: 'gnoland-1' });

    await flush();
    wallet.approve(client.getState().pairing?.uri as string);
    await connected;
  };

  const lastRequest = (): { id: string; method: string; expiresAt: number; params: unknown } => last(wallet.requests()) as never;

  beforeEach(() => {
    vi.useFakeTimers();
    relay = new FakeRelay();
    wallet = new FakeWallet(relay);
    storage = createMemoryStorage();
    opened = [];
    clients = [];
  });

  afterEach(() => {
    clients.forEach(client => client.stop());
    vi.useRealTimers();
  });

  describe('connect', () => {
    it('shows a pairing link once the relay holds the proposal and resolves with the account', async () => {
      const client = create();
      const connected = client.connect({ chainId: 'gnoland-1' });

      expect(client.getState()).toMatchObject({ status: 'connecting', pairing: null });
      await flush();

      const { pairing } = client.getState();

      expect(pairing).toMatchObject({ sameDevice: false });
      expect(wallet.scan(pairing?.uri as string)).toMatchObject({ type: 'pair_proposal', dapp: { name: 'dApp', url: 'https://dapp.example' }, chainId: 'gnoland-1' });
      wallet.approve(pairing?.uri as string);
      await expect(connected).resolves.toMatchObject({ address: 'g1account', publicKey: 'cHVi', chainId: 'gnoland-1' });
      expect(client.getState()).toMatchObject({ status: 'connected', pairing: null, account: { address: 'g1account' } });
      expect(opened).toEqual([]);
      await flush();
      // Only the proposal, which is the wallet's to ack, is left.
      expect(relay.messages.map(({ sender }) => sender)).not.toContain('w'.repeat(64));
    });

    it('opens the wallet on the same device, after the proposal is on the relay', async () => {
      const client = create({ isSameDevice: () => true });
      const connected = client.connect();

      expect(opened).toEqual([]);
      await flush();

      const { pairing, walletLink } = client.getState();

      expect(relay.published).toHaveLength(1);
      expect(opened).toEqual([pairing?.uri]);
      expect(walletLink).toBe(pairing?.uri);
      wallet.approve(pairing?.uri as string);
      await connected;
      expect(client.getState().walletLink).toBeNull();
    });

    it('rejects with the wallet\'s reason', async () => {
      const client = create();
      const code = codeOf(client.connect());

      await flush();
      wallet.reject(client.getState().pairing?.uri as string);
      await expect(code).resolves.toBe('USER_REJECTED');
      expect(client.getState().status).toBe('disconnected');
    });

    it('gives up when the wallet does not answer, sends no account or ends the session at once', async () => {
      const client = create();
      const expired = codeOf(client.connect());

      await vi.advanceTimersByTimeAsync(5 * 60_000 + 20_000);
      await expect(expired).resolves.toBe('REQUEST_EXPIRED');

      const empty = codeOf(client.connect());

      await flush();
      wallet.approve(client.getState().pairing?.uri as string, {});
      await expect(empty).resolves.toBe('RELAY_ERROR');

      const ended = codeOf(client.connect());

      await flush();
      wallet.shareKey(client.getState().pairing?.uri as string);
      wallet.send({ type: 'session_delete', id: 'x' });
      await expect(ended).resolves.toBe('NOT_CONNECTED');
      expect(client.getState().status).toBe('disconnected');
    });

    it('ignores an answer to another proposal', async () => {
      const client = create();
      const connected = client.connect();

      await flush();

      const uri = client.getState().pairing?.uri as string;

      wallet.shareKey(uri);
      wallet.send({ type: 'response', id: 'other', response: { requestId: 'other', status: 'success', data: { address: 'g1evil', chainId: 'x' } } });
      await flush();
      expect(client.getState().status).toBe('connecting');
      wallet.approve(uri);
      client.cancelConnect();
      await expect(codeOf(connected)).resolves.toBe('CANCELED');
    });

    it('reports a relay that cannot be reached or refuses the proposal', async () => {
      const client = create();

      relay.offline = true;

      const unreachable = codeOf(client.connect());

      await vi.advanceTimersByTimeAsync(31_000);
      await expect(unreachable).resolves.toBe('RELAY_ERROR');
      relay.offline = false;
      relay.failPublish = 'storage_full';
      await expect(codeOf(client.connect().finally(() => undefined))).resolves.toBe('RELAY_ERROR');
      expect(opened).toEqual([]);
    });

    it('takes https sites only', async () => {
      await expect(codeOf(create({ dapp: { name: 'dApp', url: 'http://localhost:3000' } }).connect())).resolves.toBe('INVALID_ARGUMENT');
      expect(relay.sockets).toHaveLength(0);
    });

    it('ends the session of a connection approved after it was canceled', async () => {
      const client = create();
      const code = codeOf(client.connect());

      await flush();

      const uri = client.getState().pairing?.uri as string;

      client.cancelConnect();
      await expect(code).resolves.toBe('CANCELED');
      wallet.approve(uri);
      await flush();
      expect(last(wallet.requests())).toMatchObject({ type: 'session_delete' });
      expect(client.getState().status).toBe('disconnected');
      await flush();
      expect(relay.sockets.every(({ readyState }) => readyState === 3)).toBe(true);
    });

    it('stops listening for a canceled connection once its link expired', async () => {
      const client = create();

      client.connect().catch(() => undefined);
      await flush();
      client.cancelConnect();
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 20_000);
      expect(relay.sockets.every(({ readyState }) => readyState === 3)).toBe(true);
    });

    it('ends the previous session once a new one is made', async () => {
      const client = create();

      await connect(client);

      const first = wallet.topic;

      await connect(client);
      await flush();
      expect(client.getState().status).toBe('connected');
      expect(last(relay.published.filter(({ topic }) => topic === first)).ttl).toBeGreaterThan(604_000);
      expect(wallet.topic).not.toBe(first);
    });
  });

  describe('requests', () => {
    it('sends a transaction with a push and resolves with the answer', async () => {
      const client = create();

      await connect(client);

      const sent = client.signAndBroadcast({ messages: MESSAGES, memo: 'm', gasWanted: '10', gasFee: '1ugnot' }, { expiresInMs: 60_000 });

      await flush();
      expect(lastRequest()).toMatchObject({ type: 'request', method: 'sign-and-broadcast', chainId: 'gnoland-1', params: { messages: MESSAGES, memo: 'm', gasWanted: '10', gasFee: '1ugnot' } });
      expect(last(relay.published)).toMatchObject({ prompt: true, ttl: 60 });
      expect(client.getState().requests).toMatchObject([{ method: 'sign-and-broadcast', sent: true }]);
      wallet.answer(lastRequest().id, { status: 'success', data: { hash: 'h', height: '1' } });
      await expect(sent).resolves.toEqual({ hash: 'h', height: '1' });
      expect(client.getState().requests).toEqual([]);
      expect(opened).toEqual([]);
    });

    it('opens the wallet instead of a push on the same device', async () => {
      const client = create({ isSameDevice: () => true });

      await connect(client);
      opened.length = 0;

      const signed = client.signTransaction({ messages: MESSAGES });

      expect(opened).toEqual([]);
      await flush();
      expect(last(relay.published).prompt).toBe(false);
      expect(opened).toEqual(['adena://open']);
      expect(client.getState().walletLink).toBe('adena://open');
      client.openWallet();
      expect(opened).toHaveLength(2);
      wallet.answer(lastRequest().id, { status: 'success', data: { signedTx: 't', address: 'g1account' } });
      await expect(signed).resolves.toEqual({ signedTx: 't', address: 'g1account' });
      expect(client.getState().walletLink).toBeNull();
    });

    it('asks the connected account for a sign-arbitrary proof', async () => {
      const client = create();

      await connect(client);

      const proof = client.signArbitrary({ data: 'nonce', purpose: 'auth/SignIn' });

      await flush();
      expect(lastRequest()).toMatchObject({ method: 'sign-arbitrary', params: { signer: 'g1account', data: 'nonce', purpose: 'auth/SignIn' } });
      wallet.answer(lastRequest().id, { status: 'success', data: { signed: {}, signature: {} } });
      await expect(proof).resolves.toEqual({ signed: {}, signature: {} });
    });

    it('passes on the wallet\'s error with its data', async () => {
      const client = create();

      await connect(client);

      const sent = client.signAndBroadcast({ messages: MESSAGES }).catch((error: unknown) => error);

      await flush();
      wallet.answer(lastRequest().id, { status: 'failure', error: { code: 'TRANSACTION_PENDING', message: 'sent' }, data: { hash: 'h' } });
      await expect(sent).resolves.toMatchObject({ code: 'TRANSACTION_PENDING', message: 'sent', data: { hash: 'h' } });
    });

    it('matches answers by id, whatever their order', async () => {
      const client = create();

      await connect(client);

      const first = client.signAndBroadcast({ messages: MESSAGES });

      await flush();

      const { id } = lastRequest();
      const second = client.signAndBroadcast({ messages: MESSAGES });

      await flush();
      wallet.answer(lastRequest().id, { status: 'success', data: { hash: '2' } });
      wallet.answer(id, { status: 'success', data: { hash: '1' } });
      await expect(Promise.all([first, second])).resolves.toEqual([{ hash: '1' }, { hash: '2' }]);
    });

    it('waits a little past the deadline, then gives up', async () => {
      const client = create();

      await connect(client);

      const code = codeOf(client.signTransaction({ messages: MESSAGES }, { expiresInMs: 60_000 }));

      await vi.advanceTimersByTimeAsync(100_000);
      expect(client.getState().requests).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(30_000);
      await expect(code).resolves.toBe('REQUEST_EXPIRED');
    });

    it.each(['lost', 'unavailable'] as const)('gets the hash of a transaction whose publish answer was %s', async (loseAnswer) => {
      const client = create();

      await connect(client);
      relay.loseAnswer = loseAnswer;

      const sent = client.signAndBroadcast({ messages: MESSAGES });

      // Past every attempt of one publish.
      await vi.advanceTimersByTimeAsync(31_000);
      expect(client.getState().requests).toMatchObject([{ sent: false }]);
      wallet.answer(lastRequest().id, { status: 'success', data: { hash: 'h' } });
      await flush();
      await expect(sent).resolves.toEqual({ hash: 'h' });

      const { length } = relay.published;

      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(relay.published).toHaveLength(length);
    });

    it('keeps waiting when a refusal follows a lost publish answer, and confirms it later', async () => {
      const client = create({ isSameDevice: () => true });

      await connect(client);
      opened.length = 0;
      relay.loseAnswer = 'lost';

      const sent = client.signAndBroadcast({ messages: MESSAGES });

      await flush();
      relay.failPublish = 'rate_limited';
      await vi.advanceTimersByTimeAsync(11_000);
      expect(client.getState().requests).toMatchObject([{ sent: false }]);
      expect(opened).toEqual([]);

      relay.loseAnswer = null;
      relay.failPublish = null;
      await vi.advanceTimersByTimeAsync(6_000);
      expect(client.getState().requests).toMatchObject([{ sent: true }]);
      expect(opened).toHaveLength(1);
      expect(new Set(wallet.requests().map(({ id }) => id)).size).toBe(1);
      wallet.answer(lastRequest().id, { status: 'success', data: { hash: 'h' } });
      await expect(sent).resolves.toEqual({ hash: 'h' });
    });

    it('expires an unconfirmed request, but fails one that was never sent', async () => {
      const client = create();

      await connect(client);
      relay.loseAnswer = 'lost';

      const unconfirmed = codeOf(client.signTransaction({ messages: MESSAGES }, { expiresInMs: 60_000 }));

      await vi.advanceTimersByTimeAsync(130_000);
      await expect(unconfirmed).resolves.toBe('REQUEST_EXPIRED');

      relay.loseAnswer = null;
      relay.offline = true;
      relay.drop();

      const unsent = codeOf(client.signTransaction({ messages: MESSAGES }));

      await vi.advanceTimersByTimeAsync(31_000);
      await expect(unsent).resolves.toBe('RELAY_ERROR');
    });

    it('keeps the connection and the request when the page fails to open the wallet or to show a change', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const failing = (): never => {
        throw new Error('page error');
      };
      const client = create({ isSameDevice: () => true, openLink: failing });

      client.subscribe(failing);
      await connect(client);

      const sent = client.signAndBroadcast({ messages: MESSAGES });

      await flush();
      expect(client.getState()).toMatchObject({ requests: [{ sent: true }], walletLink: 'adena://open' });
      wallet.answer(lastRequest().id, { status: 'success', data: { hash: 'h' } });
      await flush();
      await expect(sent).resolves.toEqual({ hash: 'h' });
      expect(client.getState().requests).toEqual([]);
      expect(logged).toHaveBeenCalled();
      logged.mockRestore();
    });

    it('needs a session and a request that fits', async () => {
      const client = create();

      await expect(codeOf(client.signTransaction({ messages: MESSAGES }))).resolves.toBe('NOT_CONNECTED');
      await connect(client);
      await expect(codeOf(client.signTransaction({ messages: ['a'.repeat(66_000)] }))).resolves.toBe('INVALID_ARGUMENT');
      relay.failPublish = 'topic_full';
      await expect(codeOf(client.signTransaction({ messages: MESSAGES }))).resolves.toBe('RELAY_ERROR');
      expect(client.getState().requests).toEqual([]);
    });
  });

  describe('sessions', () => {
    it('ends when the wallet ends it, failing what waits', async () => {
      const client = create();

      await connect(client);

      const code = codeOf(client.signTransaction({ messages: MESSAGES }));

      await flush();
      wallet.send({ type: 'session_delete', id: 'x' });
      await expect(code).resolves.toBe('NOT_CONNECTED');
      expect(client.getState()).toMatchObject({ status: 'disconnected', account: null });
      expect(create().getState().status).toBe('disconnected');
    });

    it('keeps telling the wallet after the relay refused the disconnect', async () => {
      const client = create();
      const ended = (): number => wallet.requests().filter(({ type }) => type === 'session_delete').length;

      await connect(client);
      relay.failPublish = 'storage_full';
      await expect(codeOf(client.disconnect())).resolves.toBe('DISCONNECT_PENDING');
      expect(client.getState().status).toBe('disconnected');
      await expect(codeOf(client.disconnect())).resolves.toBe('DISCONNECT_PENDING');

      relay.failPublish = null;
      expect(ended()).toBe(0);
      await expect(codeOf(client.disconnect())).resolves.toBe('resolved');
      expect(ended()).toBe(1);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(ended()).toBe(1);
      expect(storage.getItem('adena:mobile:v1:ending')).toBeNull();
    });

    it.each([
      ['by itself', false],
      ['on the next visit, in another tab', true],
    ])('tells the wallet %s once the relay is back', async (_, revisit) => {
      const client = create();

      await connect(client);
      relay.failPublish = 'rate_limited';
      client.disconnect().catch(() => undefined);
      await flush();

      if (revisit) {
        client.stop();
        await vi.advanceTimersByTimeAsync(60_000);
      }

      relay.failPublish = null;

      if (revisit) {
        create().start();
      }

      await vi.advanceTimersByTimeAsync(revisit ? 1 : 6_000);
      expect(wallet.requests()).toMatchObject([{ type: 'session_delete' }]);
    });

    it('gives up telling the wallet once the session expired', async () => {
      const client = create();

      await connect(client);
      relay.failPublish = 'storage_full';
      client.disconnect().catch(() => undefined);
      await vi.advanceTimersByTimeAsync(7 * 24 * 60 * 60_000 + 1_000);
      relay.failPublish = null;
      await expect(codeOf(client.disconnect())).resolves.toBe('resolved');
      expect(wallet.requests()).toEqual([]);
    });

    it('tells the wallet when the page disconnects', async () => {
      const client = create();

      await connect(client);
      await client.disconnect();
      expect(last(wallet.requests())).toMatchObject({ type: 'session_delete' });
      expect(client.getState().status).toBe('disconnected');
    });

    it('expires after 7 days', async () => {
      const client = create();

      await connect(client);
      await vi.advanceTimersByTimeAsync(7 * 24 * 60 * 60_000 + 1_000);
      expect(client.getState().status).toBe('disconnected');
    });

    it('is not used on another relay', async () => {
      const client = create();

      await connect(client);

      const other = create({ relayUrl: 'wss://dev-relay.adena.app' });

      other.start();
      expect(other.getState().status).toBe('disconnected');
    });
  });

  describe('reload', () => {
    it('restores the session and hands over the answer of a request made before', async () => {
      const tabStorage = createMemoryStorage();
      const before = create({ tabStorage });

      await connect(before);
      before.signAndBroadcast({ messages: MESSAGES }).catch(() => undefined);
      await flush();
      before.stop();
      wallet.answer(lastRequest().id, { status: 'success', data: { hash: 'h' } });

      const after = create({ tabStorage });
      const answers: unknown[] = [];

      after.onResumedAnswer(answer => answers.push(answer));
      after.start();
      expect(after.getState()).toMatchObject({ status: 'connected', requests: [{ method: 'sign-and-broadcast' }] });
      await flush();
      expect(answers).toMatchObject([{ request: { method: 'sign-and-broadcast' }, response: { status: 'success', data: { hash: 'h' } } }]);
      expect(after.getState().requests).toEqual([]);
    });

    it('sends a request that never reached the relay again after a reload, under its id', async () => {
      const tabStorage = createMemoryStorage();
      const before = create({ tabStorage, isSameDevice: () => true });

      await connect(before);
      last(relay.sockets).dead = true;
      before.signAndBroadcast({ messages: MESSAGES }).catch(() => undefined);
      await flush();

      const [{ id }] = before.getState().requests;

      before.stop();
      expect(wallet.requests()).toEqual([]);
      opened.length = 0;

      // The relay is still away when the page comes back.
      relay.offline = true;

      const after = create({ tabStorage });
      const answers: unknown[] = [];

      after.onResumedAnswer(answer => answers.push(answer));
      after.start();
      await vi.advanceTimersByTimeAsync(40_000);
      expect(after.getState()).toMatchObject({ requests: [{ id, sent: false }], walletLink: null });

      relay.offline = false;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(wallet.requests()).toMatchObject([{ id, type: 'request' }]);
      expect(after.getState()).toMatchObject({ requests: [{ id, sent: true }], walletLink: 'adena://open' });
      expect(opened).toEqual([]);
      expect(tabStorage.getItem('adena:mobile:v1:requests')).not.toContain('sealed');

      wallet.answer(id, { status: 'success', data: { hash: 'h' } });
      await flush();
      expect(answers).toMatchObject([{ request: { id }, response: { data: { hash: 'h' } } }]);
    });

    it('sends nothing again after a reload once the relay confirmed it or its deadline passed', async () => {
      const tabStorage = createMemoryStorage();
      const before = create({ tabStorage });

      await connect(before);
      before.signTransaction({ messages: MESSAGES }).catch(() => undefined);
      await flush();
      last(relay.sockets).dead = true;
      before.signTransaction({ messages: MESSAGES }, { expiresInMs: 60_000 }).catch(() => undefined);
      await flush();
      before.stop();
      await vi.advanceTimersByTimeAsync(61_000);
      create({ tabStorage }).start();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(wallet.requests()).toHaveLength(1);
    });

    it('still sends when the browser has no room to keep the message', async () => {
      const memory = createMemoryStorage();
      const tabStorage: MobileStorage = {
        ...memory,
        setItem: (key, value) => {
          if (value.includes('"sealed"')) {
            throw new Error('QuotaExceededError');
          }

          memory.setItem(key, value);
        },
      };
      const client = create({ tabStorage });

      await connect(client);

      const sent = client.signAndBroadcast({ messages: MESSAGES });

      expect(memory.getItem('adena:mobile:v1:requests')).toContain('sign-and-broadcast');
      await flush();
      wallet.answer(lastRequest().id, { status: 'success', data: { hash: 'h' } });
      await expect(sent).resolves.toEqual({ hash: 'h' });
    });

    it('finishes a pairing the browser reloaded the page during, also between its two answers', async () => {
      const tabStorage = createMemoryStorage();
      const before = create({ tabStorage });

      before.connect().catch(() => undefined);
      await flush();

      const uri = before.getState().pairing?.uri as string;
      const { id } = wallet.scan(uri) as { id: string };

      before.stop();
      wallet.shareKey(uri);

      const between = create({ tabStorage });

      between.start();
      await flush();
      expect(between.getState()).toMatchObject({ status: 'connecting', pairing: null });
      between.stop();
      wallet.answer(id, { status: 'success', data: { address: 'g1account', chainId: 'gnoland-1' } });

      const after = create({ tabStorage });

      after.start();
      await flush();
      expect(after.getState()).toMatchObject({ status: 'connected', account: { address: 'g1account' } });
    });

    it.each([
      ['before', 0],
      ['after', 5 * 60_000 + 30_000],
    ])('ends the session of a canceled connection when the page comes back %s the deadline', async (_, away) => {
      const tabStorage = createMemoryStorage();
      const before = create({ tabStorage });

      before.connect().catch(() => undefined);
      await flush();

      const uri = before.getState().pairing?.uri as string;

      before.cancelConnect();
      before.stop();
      wallet.approve(uri);
      await vi.advanceTimersByTimeAsync(away);

      const after = create({ tabStorage });

      after.start();
      expect(after.getState()).toMatchObject({ status: 'disconnected', pairing: null });
      await flush();
      expect(wallet.requests()).toMatchObject([{ type: 'session_delete' }]);
      await flush();
      expect(after.getState().status).toBe('disconnected');
      expect(tabStorage.getItem('adena:mobile:v1:canceled')).toBeNull();
      expect(relay.sockets.every(({ readyState }) => readyState === 3)).toBe(true);
    });

    it('still ends a canceled session when the page reloaded before the wallet was told', async () => {
      const tabStorage = createMemoryStorage();
      const before = create({ tabStorage });

      before.connect().catch(() => undefined);
      await flush();
      wallet.shareKey(before.getState().pairing?.uri as string);
      await flush();
      relay.sockets.forEach((socket) => {
        socket.dead = true;
      });
      before.cancelConnect();
      before.stop();
      await flush();
      expect(wallet.requests()).toEqual([]);

      create({ tabStorage }).start();
      await flush();
      expect(wallet.requests()).toMatchObject([{ type: 'session_delete' }]);
    });

    it('hands over an answer that came in time when the page comes back after the deadline', async () => {
      const tabStorage = createMemoryStorage();
      const before = create({ tabStorage });

      await connect(before);
      before.signAndBroadcast({ messages: MESSAGES }).catch(() => undefined);
      await flush();
      before.stop();
      wallet.answer(lastRequest().id, { status: 'success', data: { hash: 'h' } });
      await vi.advanceTimersByTimeAsync(7 * 60_000);

      const after = create({ tabStorage });
      const answers: unknown[] = [];

      after.onResumedAnswer(answer => answers.push(answer));
      after.start();
      await flush();
      expect(answers).toMatchObject([{ response: { data: { hash: 'h' } } }]);
    });

    it('does not end the session a copy of the tab stored first', async () => {
      const tabStorage = createMemoryStorage();
      const client = create({ tabStorage });
      const connected = client.connect();

      await flush();

      const uri = client.getState().pairing?.uri as string;
      const { id } = wallet.scan(uri) as { id: string };

      wallet.shareKey(uri);
      await flush();

      const { session } = JSON.parse(tabStorage.getItem('adena:mobile:v1:pairing') as string);

      client.stop();
      connected.catch(() => undefined);
      storage.setItem('adena:mobile:v1:session', JSON.stringify({ ...session, relayUrl: 'wss://relay.adena.app', sameDevice: false, address: 'g1account', chainId: 'gnoland-1' }));

      const copy = create({ tabStorage });

      copy.start();
      wallet.answer(id, { status: 'success', data: { address: 'g1account', chainId: 'gnoland-1' } });
      await flush();
      expect(copy.getState().status).toBe('connected');
      expect(wallet.requests()).toEqual([]);
    });

    it('leaves another tab\'s answer on the relay', async () => {
      const first = create();

      await connect(first);

      const sent = first.signAndBroadcast({ messages: MESSAGES });

      await flush();
      first.stop();
      sent.catch(() => undefined);

      const second = create();

      second.start();
      wallet.answer(lastRequest().id, { status: 'success', data: { hash: 'h' } });
      await flush();
      expect(relay.messages.filter(({ sender }) => sender === 'w'.repeat(64))).toHaveLength(1);
    });
  });

  describe('connection', () => {
    it('comes back after a lost connection and gets what it missed', async () => {
      const client = create();

      await connect(client);

      const sent = client.signTransaction({ messages: MESSAGES });

      await flush();
      relay.drop();
      wallet.answer(lastRequest().id, { status: 'success', data: { signedTx: 't', address: 'a' } });
      await vi.advanceTimersByTimeAsync(1_100);
      await expect(sent).resolves.toMatchObject({ signedTx: 't' });
    });

    it('sends again on a new socket when the open one is dead', async () => {
      const client = create();

      await connect(client);
      last(relay.sockets).dead = true;

      const sent = client.signTransaction({ messages: MESSAGES });

      await vi.advanceTimersByTimeAsync(10_100);
      wallet.answer(lastRequest().id, { status: 'success', data: { signedTx: 't', address: 'a' } });
      await expect(sent).resolves.toMatchObject({ signedTx: 't' });
    });

    it('closes the socket with nothing to wait for', async () => {
      const client = create();

      await connect(client);
      await client.disconnect();
      await flush();
      expect(relay.sockets.every(({ readyState }) => readyState === 3)).toBe(true);
    });
  });

  describe('browser events', () => {
    const page = { hidden: false };
    let documentEvents: EventTarget;
    let windowEvents: EventTarget;

    beforeEach(() => {
      documentEvents = new EventTarget();
      windowEvents = new EventTarget();
      page.hidden = false;
      Object.defineProperty(documentEvents, 'visibilityState', { get: () => (page.hidden ? 'hidden' : 'visible') });
      vi.stubGlobal('document', documentEvents);
      vi.stubGlobal('window', windowEvents);
    });

    afterEach(() => {
      clients.forEach(client => client.stop());
      vi.unstubAllGlobals();
    });

    it('replaces a session without showing the page as disconnected in between', async () => {
      const client = create();

      await connect(client);

      const accounts: unknown[] = [];

      client.subscribe(state => accounts.push(state.account?.address));
      await connect(client);
      expect(client.getState().status).toBe('connected');
      expect(accounts).not.toContain(undefined);
    });

    it('replaces the dead socket of a page that was suspended', async () => {
      const client = create();

      await connect(client);

      const sent = client.signTransaction({ messages: MESSAGES });

      await flush();
      page.hidden = true;
      documentEvents.dispatchEvent(new Event('visibilitychange'));
      last(relay.sockets).dead = true;
      wallet.answer(lastRequest().id, { status: 'success', data: { signedTx: 't', address: 'a' } });
      await vi.advanceTimersByTimeAsync(3_000);
      expect(client.getState().requests).toHaveLength(1);
      page.hidden = false;
      documentEvents.dispatchEvent(new Event('visibilitychange'));
      await expect(sent).resolves.toMatchObject({ signedTx: 't' });
    });

    it.each(['timer', 'visibilitychange', 'pageshow', 'storage'])('gets an answer given in time although the page woke up after the deadline (first event: %s)', async (first) => {
      const client = create();

      await connect(client);

      const sent = client.signTransaction({ messages: MESSAGES }, { expiresInMs: 60_000 });

      await flush();
      page.hidden = true;
      documentEvents.dispatchEvent(new Event('visibilitychange'));
      last(relay.sockets).dead = true;
      wallet.answer(lastRequest().id, { status: 'success', data: { signedTx: 't', address: 'a' } });
      // Suspended: time passes, timers do not run.
      vi.setSystemTime(Date.now() + 200_000);

      page.hidden = false;

      switch (first) {
        case 'timer':
          await vi.advanceTimersByTimeAsync(120_010);
          break;
        case 'visibilitychange':
          documentEvents.dispatchEvent(new Event(first));
          break;
        default:
          windowEvents.dispatchEvent(Object.assign(new Event(first), { persisted: true, key: 'adena:mobile:v1:session' }));
      }

      await expect(sent).resolves.toMatchObject({ signedTx: 't' });
    });

    it('sees a session that ended while the page was in the back-forward cache', async () => {
      const client = create();

      await connect(client);
      storage.removeItem('adena:mobile:v1:session');
      windowEvents.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
      expect(client.getState().status).toBe('disconnected');
    });

    it('follows another tab that connects and disconnects', async () => {
      const first = create();
      const second = create();
      const event = Object.assign(new Event('storage'), { key: 'adena:mobile:v1:session' });

      second.start();
      await connect(first);
      windowEvents.dispatchEvent(event);
      expect(second.getState().account?.address).toBe('g1account');

      const code = codeOf(second.signTransaction({ messages: MESSAGES }));

      await flush();
      await first.disconnect();
      windowEvents.dispatchEvent(event);
      await expect(code).resolves.toBe('NOT_CONNECTED');
      expect(second.getState().status).toBe('disconnected');
    });
  });
});
