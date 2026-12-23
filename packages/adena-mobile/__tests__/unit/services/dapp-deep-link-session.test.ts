import { createHmac } from 'node:crypto';

import { Platform } from 'react-native';

import { AppError, isAppError } from '../../../src/core/errors';
import { deliversPinnedOnly } from '../../../src/deeplink/answer-target';
import { decodeBase64Url, encodeBase64Url } from '../../../src/deeplink/base64url';
import { buildDappRequestUrl, DappRequestPayload, getFragmentParam, getQueryParam } from '../../../src/deeplink/dapp-protocol';
import { computeRequestMac, verifyRequestMac } from '../../../src/deeplink/request-mac';
import { DappMethod, DappSignArbitraryRequest, DappTransactionRequest } from '../../../src/domain/dapp';
import { StorageKey } from '../../../src/migration/storage-keys';
import NativeAdenaInjectSheet from '../../../src/native/NativeAdenaInjectSheet';
import { relayCallbackUrl } from '../../../src/relay/relay-protocol';
import { StorageDeepLinkSessionRepository } from '../../../src/repositories/deep-link-session.repository';
import { connectSession, readAnswer, TestSession } from '../../helpers/dapp-session';
import { catchError } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

jest.mock('../../../src/native/NativeAdenaInjectSheet', () => ({ __esModule: true, default: { getDefaultBrowser: jest.fn(), canOpenInPackage: jest.fn() } }));

const native = NativeAdenaInjectSheet as unknown as { getDefaultBrowser: jest.Mock; canOpenInPackage: jest.Mock };

const ORIGIN = 'https://dapp.example.com';
const CALLBACK = `${ORIGIN}/cb`;
const NOT_VERIFIED = 'This app is not connected to this account. Connect the app first.';

const payload = (overrides: Partial<DappRequestPayload> = {}): DappRequestPayload => ({
  version: 2,
  id: 'req-1',
  method: 'connect',
  callback: CALLBACK,
  dapp: { name: 'Example' },
  ...overrides,
});

const setup = async () => {
  const env = createTestContainer();
  const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
  const network = env.container.networkService.getCurrentNetwork();
  const address = env.container.accountService.getAddress(account, network);
  const service = env.container.dappService;
  const store = new StorageDeepLinkSessionRepository(env.keyValueStore);

  env.gno.state.balances[address] = '1000000000ugnot';

  const txPayload = (overrides: Partial<DappRequestPayload> = {}): DappRequestPayload => payload({
    method: 'sign-and-broadcast',
    chainId: 'gnoland-1',
    expiresAt: Date.now() + 600_000,
    params: { messages: [{ type: '/vm.m_call', value: { caller: address, pkg_path: 'gno.land/r/demo/counter', func: 'Increment', args: [] } }] },
    ...overrides,
  });
  const txUrl = (session?: TestSession, overrides: Partial<DappRequestPayload> = {}) => buildDappRequestUrl(txPayload(overrides), session);
  const parseTx = (session?: TestSession, overrides: Partial<DappRequestPayload> = {}, callerPackage?: string) =>
    service.parseRequestUrl(txUrl(session, overrides), callerPackage) as DappTransactionRequest;
  const parseSign = (session: TestSession) => service.parseRequestUrl(buildDappRequestUrl(payload({
    method: 'sign-arbitrary',
    expiresAt: Date.now() + 600_000,
    params: { signer: address, data: 'Sign in to Example', purpose: 'auth/SignIn' },
  }), session)) as DappSignArbitraryRequest;
  const approve = async (request: DappTransactionRequest, context = service.resolveContext(request)) =>
    service.approveTransaction(request, context, await service.prepareTransaction(request, context));
  // What the dApp is told about a request, however far it got.
  const refusal = async (url: string, callerPackage?: string): Promise<{ code: string; message: string }> => {
    const error = await catchError(() => service.resolveContext(service.parseRequestUrl(url, callerPackage)));

    expect(isAppError(error)).toBe(true);
    return { code: (error as AppError).code, message: (error as AppError).message };
  };

  return { ...env, service, account, network, address, store, txPayload, txUrl, parseTx, parseSign, approve, refusal };
};

const NOT_CONNECTED = { code: 'NOT_CONNECTED', message: NOT_VERIFIED };

describe('request MAC', () => {
  it('is the base64url HMAC-SHA256 of the payload value under the decoded key', () => {
    const key = Buffer.alloc(32, 7).toString('base64url');
    const expected = createHmac('sha256', Buffer.from(key, 'base64url')).update('payload-value', 'utf8').digest('base64url');

    expect(computeRequestMac(key, 'payload-value')).toBe(expected);
    expect(verifyRequestMac(key, 'payload-value', expected)).toBe(true);

    for (const mac of ['', 'x', '@@@', expected.slice(0, -2), `${expected}AA`, computeRequestMac(key, 'payload-valuf')]) {
      expect(verifyRequestMac(key, 'payload-value', mac)).toBe(false);
    }
  });
});

describe('connect answer delivery', () => {
  it('pins every connect answer, since it carries the session key', () => {
    for (const callbackUrl of [CALLBACK, 'exampleapp://adena']) {
      expect(deliversPinnedOnly({ method: DappMethod.CONNECT, callbackUrl })).toBe(true);
    }
  });
});

describe('DappService deep link sessions', () => {
  it('does not accept a request that only claims a connected origin', async () => {
    const { service, txPayload, refusal } = await setup();

    connectSession(service, CALLBACK);
    const claim = { dapp: { name: 'Example', url: ORIGIN } };

    expect(await refusal(buildDappRequestUrl(txPayload(claim)))).toEqual(NOT_CONNECTED);
    expect(await refusal(buildDappRequestUrl(txPayload({ ...claim, callback: undefined })))).toEqual(NOT_CONNECTED);
  });

  it('accepts a signed request and takes its origin and account from the session', async () => {
    const { service, account, parseTx } = await setup();
    const session = connectSession(service, CALLBACK);
    const request = parseTx(session, { callback: undefined, dapp: { name: 'Example', url: 'https://other.example.com' } });

    expect(request).toMatchObject({ callbackOrigin: ORIGIN, accountId: account.id, deepLinkSessionId: session.id });
    expect(() => service.resolveContext(request)).not.toThrow();
  });

  it('refuses every unverified cause the same way', async () => {
    const { service, txUrl, txPayload, refusal } = await setup();
    const session = connectSession(service, CALLBACK);
    const signed = txUrl(session);
    const mac = getQueryParam(signed, 'mac')!;
    const otherPayload = getQueryParam(txUrl(session, { id: 'other' }), 'payload')!;
    const urls = [
      txUrl(),
      signed.replace(`&mac=${mac}`, ''),
      signed.replace(`&session=${session.id}`, ''),
      signed.replace(mac, `${mac.startsWith('A') ? 'B' : 'A'}${mac.slice(1)}`),
      signed.replace(mac, '%E0%A4%A'),
      signed.replace(session.id, 'unknown'),
      signed.replace(getQueryParam(signed, 'payload')!, otherPayload),
    ];

    for (const url of urls) {
      expect(await refusal(url)).toEqual(NOT_CONNECTED);
    }

    // Without a callback there is nobody to answer, so parsing refuses it.
    const silent = buildDappRequestUrl(txPayload({ callback: undefined }));

    expect(await catchError(() => service.parseRequestUrl(silent))).toMatchObject(NOT_CONNECTED);
  });

  it('rejects the old protocol version without echoing it', async () => {
    const { service } = await setup();
    const url = `adena://request?payload=${encodeBase64Url(JSON.stringify(payload({ version: 1 as DappRequestPayload['version'] })))}`;

    expect(await catchError(() => service.parseRequestUrl(url))).toMatchObject({ code: 'INVALID_REQUEST', message: 'Unsupported protocol version' });
  });

  it('refuses a callback on another origin than the session', async () => {
    const { service, parseTx } = await setup();
    const session = connectSession(service, CALLBACK);

    expect(await catchError(() => parseTx(session, { callback: 'https://evil.example/cb' })))
      .toMatchObject({ code: 'INVALID_REQUEST', message: 'The callback does not belong to the connected app' });
  });

  it('accepts a session only from the app that launched the connect', async () => {
    const { service, txUrl, parseTx, refusal } = await setup();
    const session = connectSession(service, CALLBACK, 'com.example.dapp');

    expect(() => service.resolveContext(parseTx(session, {}, 'com.example.dapp'))).not.toThrow();

    for (const caller of [undefined, 'com.evil.app']) {
      expect(await refusal(txUrl(session), caller)).toEqual(NOT_CONNECTED);
    }
  });

  it('refuses a session made without a launcher when another app presents it', async () => {
    const { service, txUrl, refusal } = await setup();
    const session = connectSession(service, CALLBACK);

    expect(await refusal(txUrl(session), 'com.evil.app')).toEqual(NOT_CONNECTED);
  });

  it('asks for the connected account while another one is selected', async () => {
    const { container, service, txUrl, refusal } = await setup();
    const session = connectSession(service, CALLBACK);
    const second = await container.accountService.createAccount(container.accountService.getKeyAccounts()[0].keyringId, 'HD_WALLET');

    container.accountService.selectAccount(second.id);

    expect(await refusal(txUrl(session))).toEqual({ code: 'NOT_CONNECTED', message: expect.stringContaining('connected to another account') });
  });

  it('replaces the key on reconnect and cannot approve a review of the old session', async () => {
    const { service, store, gno, txUrl, parseTx, refusal } = await setup();
    const old = connectSession(service, CALLBACK);
    const reviewed = parseTx(old);
    const context = service.resolveContext(reviewed);
    const { draft } = await service.prepareTransaction(reviewed, context);
    const fresh = connectSession(service, CALLBACK);

    expect(fresh.key).not.toBe(old.key);
    expect(store.getAll()).toHaveLength(1);
    expect(await refusal(txUrl(old, { id: 'req-2' }))).toEqual(NOT_CONNECTED);
    expect(await catchError(() => service.approveTransaction(reviewed, context, { draft }))).toMatchObject(NOT_CONNECTED);
    expect(gno.state.broadcasts).toHaveLength(0);
  });

  it.each([
    ['disconnect', (env: Awaited<ReturnType<typeof setup>>) => env.container.connectedAppService.disconnect(ORIGIN)],
    ['account removal', (env: Awaited<ReturnType<typeof setup>>) => env.container.connectedAppService.removeAccount(env.account.id)],
    ['wallet reset', (env: Awaited<ReturnType<typeof setup>>) => env.keyValueStore.clearAll()],
    ['clearing connected apps', (env: Awaited<ReturnType<typeof setup>>) => env.container.connectedAppService.clear()],
  ])('ends the session on %s', async (_, end) => {
    const env = await setup();
    const session = connectSession(env.service, CALLBACK);

    end(env);

    expect(env.store.getAll()).toEqual([]);
    expect(await env.refusal(env.txUrl(session))).toEqual(NOT_CONNECTED);
  });

  it('does not answer a signature when the app is disconnected while signing', async () => {
    const { container, service, parseSign } = await setup();
    const request = parseSign(connectSession(service, CALLBACK));
    const context = service.resolveContext(request);
    const sign = container.transactionService.signArbitrary.bind(container.transactionService);

    jest.spyOn(container.transactionService, 'signArbitrary').mockImplementation(async (...args) => {
      const result = await sign(...args);

      container.connectedAppService.disconnect(ORIGIN);
      return result;
    });

    expect(await catchError(() => service.approveSignArbitrary(request, context))).toMatchObject(NOT_CONNECTED);
  });

  it('sees a disconnect made by another root of the running app', async () => {
    const env = await setup();
    const session = connectSession(env.service, CALLBACK);
    const other = createTestContainer({ relaunch: env, sameRuntime: true });

    other.container.connectedAppService.disconnect(ORIGIN);

    expect(await env.refusal(env.txUrl(session))).toEqual(NOT_CONNECTED);
  });

  it('broadcasts a request without a callback for the session origin', async () => {
    const { container, service, gno, account, network, parseTx, approve } = await setup();
    const request = parseTx(connectSession(service, CALLBACK), { callback: undefined });

    await approve(request);

    expect(gno.state.broadcasts).toHaveLength(1);
    expect(container.connectedAppService.find(ORIGIN, account.id, network.id)).toBeDefined();
  });

  it('tells an unverified request nothing about an answered one with the same id', async () => {
    const { service, parseTx, refusal, txUrl, approve } = await setup();
    const request = parseTx(connectSession(service, CALLBACK));

    await approve(request);

    expect(service.isProcessed(parseTx())).toBe(false);
    expect(await refusal(txUrl())).toEqual(NOT_CONNECTED);
    service.fail(parseTx(), new Error('refused'));
    expect(service.isProcessed(request)).toBe(true);
  });

  it.each([undefined, 'com.example.dapp'])('keeps nothing of a connect that fails to answer (launcher %p)', async (callerPackage) => {
    const { container, service, account, network, store } = await setup();
    const request = service.parseRequestUrl(buildDappRequestUrl(payload()), callerPackage);
    const context = service.resolveContext(request);

    jest.spyOn(container.connectedAppService, 'touch').mockImplementationOnce((...args) => {
      jest.restoreAllMocks();
      container.connectedAppService.touch(...args);
      throw new Error('storage full');
    });

    expect(() => service.approveConnect(request, context)).toThrow('storage full');
    expect(store.getAll()).toEqual([]);
    expect(container.connectedAppService.find(ORIGIN, account.id, network.id, callerPackage)).toBeUndefined();
    expect(service.isProcessed(request)).toBe(false);
  });

  it('keeps the earlier session when a reconnect fails', async () => {
    const { container, service, parseTx } = await setup();
    const session = connectSession(service, CALLBACK);
    const request = service.parseRequestUrl(buildDappRequestUrl(payload({ id: 'again' })));
    const context = service.resolveContext(request);

    jest.spyOn(container.connectedAppService, 'touch').mockImplementationOnce(() => {
      throw new Error('storage full');
    });

    expect(() => service.approveConnect(request, context)).toThrow('storage full');
    expect(() => service.resolveContext(parseTx(session))).not.toThrow();
  });

  it('undoes only the connect whose session is still current, restoring the one it replaced', async () => {
    const { container, service, account, network, store, parseTx } = await setup();
    const earlier = connectSession(service, CALLBACK);
    const approveNew = (id: string) => {
      const request = service.parseRequestUrl(buildDappRequestUrl(payload({ id })));

      service.approveConnect(request, service.resolveContext(request));
      return request;
    };
    const first = approveNew('first');
    const second = approveNew('second');

    service.undoConnect(first);
    expect(store.getAll()).toHaveLength(1);
    expect(service.isProcessed(first)).toBe(true);

    const current = store.getAll()[0].id;
    const third = approveNew('third');

    service.undoConnect(third);
    expect(store.getAll().map(item => item.id)).toEqual([current]);
    expect(service.isProcessed(third)).toBe(false);
    expect(service.isProcessed(second)).toBe(true);
    expect(container.connectedAppService.find(ORIGIN, account.id, network.id)).toBeDefined();
    expect(() => service.resolveContext(parseTx(earlier))).toThrow(NOT_VERIFIED);
  });

  const failWrites = (env: Awaited<ReturnType<typeof setup>>, keys: string[]) => {
    const write = env.keyValueStore.setString.bind(env.keyValueStore);

    return jest.spyOn(env.keyValueStore, 'setString').mockImplementation((key, value) => {
      if (keys.includes(key)) {
        throw new Error(`cannot write ${key}`);
      }

      write(key, value);
    });
  };

  it.each([
    ['the session key', [StorageKey.DEEP_LINK_SESSIONS]],
    ['the connected app key', [StorageKey.CONNECTED_APPS]],
    ['both keys', [StorageKey.DEEP_LINK_SESSIONS, StorageKey.CONNECTED_APPS]],
  ])('rolls a connect back when writing %s fails', async (_, keys) => {
    const env = await setup();
    const request = env.service.parseRequestUrl(buildDappRequestUrl(payload()));
    const context = env.service.resolveContext(request);
    const spy = failWrites(env, keys);

    expect(() => env.service.approveConnect(request, context)).toThrow(`cannot write ${keys[0]}`);
    spy.mockRestore();
    expect(env.store.getAll()).toEqual([]);
    expect(env.container.connectedAppService.getConnectedApps()).toEqual([]);
    expect(env.service.isProcessed(request)).toBe(false);
  });

  it('runs every rollback step although an earlier one fails', async () => {
    const env = await setup();
    const request = env.service.parseRequestUrl(buildDappRequestUrl(payload()));
    const context = env.service.resolveContext(request);
    const write = env.keyValueStore.setString.bind(env.keyValueStore);
    let sessionWrites = 0;

    // The new session is saved, then both the connection and restoring the sessions fail.
    jest.spyOn(env.keyValueStore, 'setString').mockImplementation((key, value) => {
      if (key === StorageKey.CONNECTED_APPS || (key === StorageKey.DEEP_LINK_SESSIONS && ++sessionWrites > 1)) {
        throw new Error(`cannot write ${key}`);
      }

      write(key, value);
    });

    expect(() => env.service.approveConnect(request, context)).toThrow(`cannot write ${StorageKey.CONNECTED_APPS}`);
    expect(env.service.isProcessed(request)).toBe(false);
  });

  it('keeps deep link records apart from a relay request that only declares the same origin', async () => {
    const { service, account, parseTx, approve } = await setup();
    const request = parseTx(connectSession(service, CALLBACK));
    const relayed = { ...request, deepLinkSessionId: undefined, callbackUrl: relayCallbackUrl('a'.repeat(64)), accountId: account.id };

    service.reject(relayed);
    expect(service.isProcessed(request)).toBe(false);
    await approve(request);
    expect(service.broadcastOf(relayed)).toBeUndefined();
  });

  it('still knows a request id after a reconnect, so it is not sent twice', async () => {
    const { service, gno, parseTx, approve } = await setup();
    const first = parseTx(connectSession(service, CALLBACK));

    await approve(first);
    const retried = parseTx(connectSession(service, CALLBACK));

    expect(service.isProcessed(retried)).toBe(true);
    expect(gno.state.broadcasts).toHaveLength(1);
  });

  it.each(['payload', 'session', 'mac'])('reads the first of two %s parameters, for both the MAC and the request', async (name) => {
    const { service, txUrl, parseTx, refusal } = await setup();
    const session = connectSession(service, CALLBACK);
    const url = txUrl(session);
    const other = getQueryParam(txUrl(connectSession(service, 'https://other.example/cb'), { id: 'other', callback: 'https://other.example/cb' }), name)!;

    expect(parseTx(session).requestId).toBe('req-1');
    expect(service.parseRequestUrl(`${url}&${name}=${encodeURIComponent(other)}`)).toMatchObject({ requestId: 'req-1', deepLinkSessionId: session.id });
    const first = url.replace('?', `?${name}=${encodeURIComponent(other)}&`);

    // A foreign value in front either fails the MAC or moves the callback check, never mixes the two.
    expect(await refusal(first).then(({ code }) => code)).toMatch(/NOT_CONNECTED|INVALID_REQUEST/);
  });

  it.each(['before approval', 'between approval and signing'])('broadcasts nothing when the app is disconnected %s', async (moment) => {
    const { container, service, gno, parseTx } = await setup();
    const request = parseTx(connectSession(service, CALLBACK));
    const context = service.resolveContext(request);
    const prepared = await service.prepareTransaction(request, context);
    const disconnect = () => container.connectedAppService.disconnect(ORIGIN);

    if (moment === 'before approval') {
      disconnect();
    }
    else {
      jest.spyOn(container.transactionService, 'reconcilePending').mockImplementation(async () => disconnect() as never);
    }

    expect(await catchError(() => service.approveTransaction(request, context, prepared))).toMatchObject(NOT_CONNECTED);
    expect(gno.state.broadcasts).toHaveLength(0);
  });

  it('gives a relay pairing no session', async () => {
    const { container, service, store } = await setup();
    const plain = service.parseRequestUrl(buildDappRequestUrl(payload()));
    const pairing = { ...plain, callbackUrl: relayCallbackUrl('a'.repeat(64)) };

    // Stands in for a pairing that is waiting for this approval.
    jest.spyOn(container.relayService, 'assertActive').mockImplementation(() => undefined);
    const answer = service.approveConnect(pairing, service.resolveContext(plain))!;
    const response = JSON.parse(decodeBase64Url(getFragmentParam(answer, 'response')!));

    expect(response.status).toBe('success');
    expect(response.data).not.toHaveProperty('session');
    expect(store.getAll()).toEqual([]);
  });

  it('keeps the session key out of everything stored but the session itself', async () => {
    const { service, keyValueStore, parseTx, parseSign, approve } = await setup();
    const connect = service.parseRequestUrl(buildDappRequestUrl(payload({ id: 'c' })));
    const session = readAnswer(service.approveConnect(connect, service.resolveContext(connect))).data.session as TestSession;
    const transaction = parseTx(session);

    await approve(transaction);
    const signature = parseSign(session);

    service.fail(signature, new Error('no'));

    const holders = keyValueStore.getAllKeys().filter(name => keyValueStore.getString(name)!.includes(session.key));

    expect(holders).toEqual([StorageKey.DEEP_LINK_SESSIONS]);
    expect(JSON.stringify([transaction, signature])).not.toContain(session.key);
  });
});

describe('https connect on Android', () => {
  const os = Platform.OS;
  const BROWSER = 'com.android.chrome';
  const SWITCH = 'Open this site in your default browser and connect again.';
  const NONE = 'Set a default browser on this device and connect again.';

  beforeEach(() => {
    Platform.OS = 'android';
    native.getDefaultBrowser.mockReset().mockReturnValue(BROWSER);
  });

  afterEach(() => {
    Platform.OS = os;
  });

  const parseConnect = async (callerPackage?: string, callback = CALLBACK) => {
    const env = await setup();
    const request = env.service.parseRequestUrl(buildDappRequestUrl(payload({ callback })), callerPackage);

    return { ...env, request };
  };

  it.each<[string, string | undefined, string | null | Error, string]>([
    ['another app than the default browser', 'org.mozilla.firefox', BROWSER, SWITCH],
    ['an app with no default browser set', BROWSER, null, NONE],
    ['a QR scan with no default browser set', undefined, null, NONE],
    ['a failing native check', BROWSER, new Error('native'), NONE],
  ])('is refused for %s', async (_, callerPackage, browser, message) => {
    native.getDefaultBrowser.mockImplementation(() => {
      if (browser instanceof Error) {
        throw browser;
      }

      return browser;
    });
    const { service, request } = await parseConnect(callerPackage);

    expect(await catchError(() => service.resolveContext(request))).toMatchObject({ code: 'INVALID_REQUEST', message });
  });

  it('is checked again before anything is saved', async () => {
    const { service, request, store, container } = await parseConnect(BROWSER);
    const context = service.resolveContext(request);

    native.getDefaultBrowser.mockReturnValue('org.mozilla.firefox');

    expect(() => service.approveConnect(request, context)).toThrow(SWITCH);
    expect(store.getAll()).toEqual([]);
    expect(container.connectedAppService.getConnectedApps()).toEqual([]);
    expect(service.isProcessed(request)).toBe(false);
  });

  it.each([
    ['the default browser', BROWSER, CALLBACK],
    ['a QR scan', undefined, CALLBACK],
  ])('is not needed or passes for %s', async (_, callerPackage, callback) => {
    const { service, request } = await parseConnect(callerPackage, callback);

    expect(() => service.resolveContext(request)).not.toThrow();
  });

  it('leaves iOS and relay pairings as they are', async () => {
    native.getDefaultBrowser.mockReturnValue(null);
    const { service, request, container } = await parseConnect();

    jest.spyOn(container.relayService, 'assertActive').mockImplementation(() => undefined);
    expect(() => service.resolveContext({ ...request, callbackUrl: relayCallbackUrl('a'.repeat(64)) })).not.toThrow();
    Platform.OS = 'ios';
    expect(() => service.resolveContext(request)).not.toThrow();
  });
});

describe('https connect without a reported launcher on Android', () => {
  const os = Platform.OS;
  const BROWSER = 'com.android.chrome';

  beforeEach(() => {
    Platform.OS = 'android';
    native.getDefaultBrowser.mockReset().mockReturnValue(BROWSER);
  });

  afterEach(() => {
    Platform.OS = os;
  });

  const apps = (env: Awaited<ReturnType<typeof setup>>) => env.container.connectedAppService.getConnectedApps();
  const scan = (env: Awaited<ReturnType<typeof setup>>, id: string) => {
    const request = env.service.parseRequestUrl(buildDappRequestUrl(payload({ id })));
    const session = readAnswer(env.service.approveConnect(request, env.service.resolveContext(request))).data.session as TestSession;

    return { request, session };
  };

  it('binds the session and the connection to the browser that receives the answer', async () => {
    const env = await setup();
    const { request, session } = scan(env, 'qr');

    expect(env.store.getAll()).toMatchObject([{ id: session.id, callerPackage: BROWSER }]);
    expect(apps(env)).toMatchObject([{ origin: ORIGIN, callerPackage: BROWSER }]);
    expect(request.callerPackage).toBeUndefined();
    expect(env.service.isProcessed(request)).toBe(true);
    expect(() => env.service.resolveContext(env.parseTx(session, {}, BROWSER))).not.toThrow();

    for (const caller of ['org.mozilla.firefox', undefined]) {
      expect(await env.refusal(env.txUrl(session), caller)).toEqual(NOT_CONNECTED);
    }
  });

  it('replaces the session of a browser-launched connect without adding a second app', async () => {
    const env = await setup();
    const launched = connectSession(env.service, CALLBACK, BROWSER);
    const { session } = scan(env, 'qr');

    expect(env.store.getAll().map(item => item.id)).toEqual([session.id]);
    expect(apps(env)).toHaveLength(1);
    expect(await env.refusal(env.txUrl(launched), BROWSER)).toEqual(NOT_CONNECTED);
  });

  it('removes the bound connection when the answer of a first connect is not delivered', async () => {
    const env = await setup();
    const { request } = scan(env, 'qr');

    env.service.undoConnect(request);

    expect(apps(env)).toEqual([]);
    expect(env.store.getAll()).toEqual([]);
    expect(env.service.isProcessed(request)).toBe(false);
  });

  it('puts the replaced session back and keeps its connection when a later answer is not delivered', async () => {
    const env = await setup();
    const launched = connectSession(env.service, CALLBACK, BROWSER);
    const { request } = scan(env, 'qr');

    env.service.undoConnect(request);

    expect(env.store.getAll().map(item => item.id)).toEqual([launched.id]);
    expect(apps(env)).toHaveLength(1);
    expect(() => env.service.resolveContext(env.parseTx(launched, {}, BROWSER))).not.toThrow();
  });

  it('removes the bound connection when saving the session fails afterwards', async () => {
    const env = await setup();
    const request = env.service.parseRequestUrl(buildDappRequestUrl(payload()));
    const context = env.service.resolveContext(request);

    jest.spyOn(env.container.connectedAppService, 'touch').mockImplementationOnce((...args) => {
      jest.restoreAllMocks();
      env.container.connectedAppService.touch(...args);
      throw new Error('storage full');
    });

    expect(() => env.service.approveConnect(request, context)).toThrow('storage full');
    expect(apps(env)).toEqual([]);
    expect(env.store.getAll()).toEqual([]);
  });

  it('ends the bound session when the app is disconnected', async () => {
    const env = await setup();
    const { session } = scan(env, 'qr');

    env.container.connectedAppService.disconnect(ORIGIN);

    expect(env.store.getAll()).toEqual([]);
    expect(await env.refusal(env.txUrl(session), BROWSER)).toEqual(NOT_CONNECTED);
  });

  it('leaves iOS unbound', async () => {
    Platform.OS = 'ios';
    const env = await setup();

    connectSession(env.service, CALLBACK);

    expect(env.store.getAll()[0].callerPackage).toBeUndefined();
    expect(apps(env)[0].callerPackage).toBeUndefined();
  });
});

describe('app-scheme connect', () => {
  const os = Platform.OS;
  const APP = 'com.example.dapp';
  const SCHEME = 'exampleapp://cb';
  const UNVERIFIED = 'Adena cannot verify the app behind this link. Connect with an https callback or scan its pairing code.';

  beforeEach(() => {
    Platform.OS = 'android';
    native.canOpenInPackage.mockReset().mockReturnValue(true);
  });

  afterEach(() => {
    Platform.OS = os;
  });

  const parseConnect = async (callerPackage?: string) => {
    const env = await setup();
    const request = env.service.parseRequestUrl(buildDappRequestUrl(payload({ callback: SCHEME })), callerPackage);

    return { ...env, request };
  };

  const expectNothingSaved = ({ service, request, store, container }: Awaited<ReturnType<typeof parseConnect>>) => {
    expect(store.getAll()).toEqual([]);
    expect(container.connectedAppService.getConnectedApps()).toEqual([]);
    expect(service.isProcessed(request)).toBe(false);
  };

  it.each<[string, 'android' | 'ios', string | undefined, boolean | Error]>([
    ['on iOS, where any app can register the scheme', 'ios', APP, true],
    ['without a launching app', 'android', undefined, true],
    ['from an app that does not open the scheme', 'android', APP, false],
    ['when the native check fails', 'android', APP, new Error('native')],
  ])('is refused %s, before a session key is issued', async (_, platform, callerPackage, opens) => {
    Platform.OS = platform;
    native.canOpenInPackage.mockImplementation(() => {
      if (opens instanceof Error) {
        throw opens;
      }

      return opens;
    });
    const env = await parseConnect(callerPackage);

    expect(await catchError(() => env.service.resolveContext(env.request))).toMatchObject({ code: 'INVALID_REQUEST', message: UNVERIFIED });
    expectNothingSaved(env);
  });

  it('is bound to the launching app that opens the scheme', async () => {
    const env = await parseConnect(APP);

    env.service.approveConnect(env.request, env.service.resolveContext(env.request));

    expect(env.store.getAll()).toMatchObject([{ origin: 'exampleapp:', callerPackage: APP }]);
  });

  it('is checked again before anything is saved', async () => {
    const env = await parseConnect(APP);
    const context = env.service.resolveContext(env.request);

    native.canOpenInPackage.mockReturnValue(false);

    expect(() => env.service.approveConnect(env.request, context)).toThrow(UNVERIFIED);
    expectNothingSaved(env);
  });
});

// Protocol v1 recorded a deep link outcome under the origin and id alone.
describe('records written by protocol v1', () => {
  const legacy = (record: object, key: StorageKey = StorageKey.PROCESSED_DAPP_REQUESTS) => async () => {
    const env = await setup();
    const session = connectSession(env.service, CALLBACK);

    env.keyValueStore.setString(key, JSON.stringify([
      ...JSON.parse(env.keyValueStore.getString(key) ?? '[]'),
      { key: `${ORIGIN}\nreq-1`, at: Date.now(), ...record },
    ]));

    return { ...env, session };
  };
  const PENDING = { state: 'pending', tx: { hash: 'V1HASH' }, chainId: 'gnoland-1', error: { code: 'TRANSACTION_PENDING', message: 'The transaction was sent but not confirmed yet' } };

  it.each<[string, object, StorageKey]>([
    ['a pending broadcast', PENDING, StorageKey.PROCESSED_DAPP_REQUESTS],
    ['an interrupted approval', { state: 'in_progress', tx: { hash: 'V1HASH' }, chainId: 'gnoland-1' }, StorageKey.PROCESSED_DAPP_REQUESTS],
    ['a sent transaction', { state: 'done', tx: { hash: 'V1HASH' } }, StorageKey.PROCESSED_DAPP_REQUESTS],
    ['a rejection', { state: 'failed', error: { code: 'USER_REJECTED', message: 'User rejected the request' } }, StorageKey.PROCESSED_DAPP_REJECTIONS],
  ])('never signs again after %s, and tells nothing about it', async (_, record, key) => {
    const { service, session, parseTx, gno } = await legacy(record, key)();
    const request = parseTx(session);

    expect(service.isProcessed(request)).toBe(true);
    expect(readAnswer(service.answerDuplicate(request))).toEqual({
      requestId: 'req-1', status: 'failure', error: { code: 'DUPLICATE_REQUEST', message: 'This request was already answered.' },
    });
    expect(service.broadcastOf(request)).toBeUndefined();
    await expect(async () => {
      const context = service.resolveContext(request);

      await service.approveTransaction(request, context, await service.prepareTransaction(request, context));
    }).rejects.toMatchObject({ code: 'DUPLICATE_REQUEST' });
    expect(gno.state.broadcasts).toEqual([]);
  });

  it('blocks a signature for the same id too, and lets another id through', async () => {
    const { service, session, parseSign, parseTx } = await legacy(PENDING)();

    expect(service.isProcessed(parseSign(session))).toBe(true);
    expect(service.isProcessed(parseTx(session, { id: 'req-2' }))).toBe(false);
  });

  it('keeps an unverified request from learning about them', async () => {
    const { service, parseTx } = await legacy(PENDING)();

    expect(service.isProcessed(parseTx())).toBe(false);
  });

  it('does not let a connect of this version block a transaction with its id', async () => {
    const { service, parseTx } = await setup();
    const session = connectSession(service, CALLBACK);
    const connect = service.parseRequestUrl(buildDappRequestUrl(payload()));
    const next = readAnswer(service.approveConnect(connect, service.resolveContext(connect))).data.session as TestSession;

    expect(session.id).not.toBe(next.id);
    expect(service.isProcessed(connect)).toBe(true);
    expect(service.isProcessed(parseTx(next))).toBe(false);
  });
});

describe('connect handed to the default browser', () => {
  const os = Platform.OS;
  const BROWSER = 'com.android.chrome';

  beforeEach(() => {
    native.getDefaultBrowser.mockReset().mockReturnValue(BROWSER);
  });

  afterEach(() => {
    Platform.OS = os;
  });

  it.each<[string, 'android' | 'ios', string | undefined, true | undefined]>([
    ['a QR scan on Android', 'android', undefined, true],
    ['a browser launch on Android', 'android', BROWSER, undefined],
    ['iOS', 'ios', undefined, undefined],
  ])('is pointed out only for %s', async (_, platform, callerPackage, expected) => {
    Platform.OS = platform;
    const { service } = await setup();
    const request = service.parseRequestUrl(buildDappRequestUrl(payload()), callerPackage);

    expect(service.resolveContext(request).browserOnly).toBe(expected);
  });
});
