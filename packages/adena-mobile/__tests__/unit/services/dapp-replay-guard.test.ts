import { AppError, AppErrorCode, isAppError, TransactionPendingError } from '../../../src/core/errors';
import { decodeBase64Url } from '../../../src/deeplink/base64url';
import { buildDappRequestUrl, DappRequestPayload } from '../../../src/deeplink/dapp-protocol';
import { DappTransactionRequest } from '../../../src/domain/dapp';
import { StorageKey } from '../../../src/migration/storage-keys';
import { StorageDeepLinkSessionRepository } from '../../../src/repositories/deep-link-session.repository';
import { MAX_PROCESSED_REQUESTS, ProcessedOverflow, StorageProcessedDappRequestRepository } from '../../../src/repositories/processed-dapp-request.repository';
import { DappService } from '../../../src/services/dapp.service';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';
import { seedSession } from '../../helpers/dapp-session';
import { catchError } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const ORIGIN = 'https://dapp.example.com';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const START = 1_800_000_000_000;

const readResponse = (callbackUrl: string | null) =>
  JSON.parse(decodeBase64Url(decodeURIComponent(new URLSearchParams(new URL(callbackUrl ?? '').hash.slice(1)).get('response') ?? '')));

// A wallet whose wall clock the test moves; parsing (Date.now) and the services read the same clock.
const setup = async ({ maxEntries, relaunch }: { maxEntries?: number; relaunch?: { secureStore: never; keyValueStore: MemoryKeyValueStore } } = {}) => {
  const clock = { now: START };
  const now = (): number => clock.now;

  jest.spyOn(Date, 'now').mockImplementation(now);
  const env = createTestContainer({ now, relaunch });
  const account = relaunch
    ? env.container.accountService.getCurrentAccount()!
    : await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
  const network = env.container.networkService.getCurrentNetwork();
  const address = env.container.accountService.getAddress(account, network);

  // Approval checks the fee-token balance.
  env.gno.state.balances[address] = '1000000000ugnot';
  const service = maxEntries === undefined
    ? env.container.dappService
    : new DappService(
        env.container.networkService,
        env.container.accountService,
        env.container.transactionService,
        env.container.connectedAppService,
        new StorageProcessedDappRequestRepository(env.keyValueStore, now, undefined, maxEntries),
        now,
        undefined,
        new StorageProcessedDappRequestRepository(env.keyValueStore, now, undefined, maxEntries, StorageKey.PROCESSED_DAPP_REJECTIONS, ProcessedOverflow.EVICT_OLDEST),
        undefined,
        undefined,
        new StorageDeepLinkSessionRepository(env.keyValueStore),
      );

  env.container.connectedAppService.touch(ORIGIN, { name: 'Example' }, account.id, network.id);
  const session = seedSession(env.keyValueStore, ORIGIN, account.id);

  // Only the connected site holds the session; a request with another callback carries none.
  const parse = (overrides: Partial<DappRequestPayload>) => {
    const payload: DappRequestPayload = { version: 2, id: 'req-1', method: 'connect', callback: `${ORIGIN}/cb`, dapp: { name: 'Example' }, ...overrides };
    const isConnectedSite = payload.callback !== undefined && new URL(payload.callback).origin === ORIGIN;

    return service.parseRequestUrl(buildDappRequestUrl(payload, isConnectedSite ? session : undefined));
  };
  const call = { type: '/vm.m_call', value: { caller: address, pkg_path: 'gno.land/r/demo/counter', func: 'Increment', args: [] } };
  const txRequest = (overrides: Partial<DappRequestPayload> = {}) => parse({
    method: 'sign-and-broadcast', chainId: 'gnoland-1', expiresAt: clock.now + 10 * 60 * 1000, params: { messages: [call] }, ...overrides,
  }) as DappTransactionRequest;
  const approve = async (request: DappTransactionRequest) => {
    const context = service.resolveContext(request);
    const { draft } = await service.prepareTransaction(request, context);

    return service.approveTransaction(request, context, { draft });
  };
  const connect = (id: string) => {
    const request = parse({ id });

    try {
      return service.approveConnect(request, service.resolveContext(request));
    }
    finally {
      // A connect replaces the session; the requests below keep signing with the seeded one.
      seedSession(env.keyValueStore, ORIGIN, account.id);
    }
  };

  return { ...env, clock, service, parse, txRequest, approve, connect };
};

// A replayed request must be answered from its record and never reach signing again.
const expectReplayRefused = async ({ service, container }: Awaited<ReturnType<typeof setup>>, replay: DappTransactionRequest) => {
  const broadcast = jest.spyOn(container.transactionService, 'signAndBroadcast');

  expect(service.isProcessed(replay)).toBe(true);
  expect(readResponse(service.answerDuplicate(replay))).toMatchObject({ status: 'success', data: { hash: 'HASH' } });

  const context = service.resolveContext(replay);
  const { draft } = await service.prepareTransaction(replay, context);
  const error = await catchError(() => service.approveTransaction(replay, context, { draft }));

  expect(isAppError(error, 'DUPLICATE_REQUEST')).toBe(true);
  expect(broadcast).not.toHaveBeenCalled();
};

afterEach(() => {
  jest.restoreAllMocks();
});

describe('dApp replay guard', () => {
  it('keeps an approved request remembered however many later requests are answered before it expires', async () => {
    const env = await setup();
    const original = env.txRequest({ expiresAt: START + DAY });

    await env.approve(original);
    // The approval beyond the store's capacity is refused rather than pushing out a live record.
    const outcomes = Array.from({ length: Math.max(500, MAX_PROCESSED_REQUESTS) }, (_, index) => {
      env.clock.now += 1000;

      try {
        env.connect(`connect-${index}`);
        return 'ok';
      }
      catch (error) {
        return isAppError(error) ? error.code : 'unknown';
      }
    });

    await expectReplayRefused(env, env.txRequest({ expiresAt: START + DAY }));
    expect(outcomes.filter(outcome => outcome !== 'ok')).toEqual(['TOO_MANY_REQUESTS']);
  });

  it('refuses a new request before signing when every remembered request is still valid, and still answers the dApp', async () => {
    const env = await setup({ maxEntries: 2 });

    await env.approve(env.txRequest({ id: 'a' }));
    await env.approve(env.txRequest({ id: 'b' }));
    const broadcast = jest.spyOn(env.container.transactionService, 'signAndBroadcast');
    const overflow = env.txRequest({ id: 'c' });
    const error = await catchError(() => env.approve(overflow));

    expect(isAppError(error, 'TOO_MANY_REQUESTS')).toBe(true);
    expect(broadcast).not.toHaveBeenCalled();
    // Closing the sheet answers the dApp even though nothing more can be recorded.
    expect(readResponse(env.service.fail(overflow, error))).toMatchObject({ requestId: 'c', status: 'failure', error: { code: 'TOO_MANY_REQUESTS' } });
    expect(readResponse(env.service.reject(env.txRequest({ id: 'd' })))).toMatchObject({ requestId: 'd', status: 'failure', error: { code: 'USER_REJECTED' } });
    // A rejection has its own room, so it is still remembered.
    expect(readResponse(env.service.answerDuplicate(env.txRequest({ id: 'd' })))).toMatchObject({ error: { code: 'USER_REJECTED' } });
    // An answer that may have broadcast still reaches the dApp when it cannot be recorded.
    expect(readResponse(env.service.fail(env.txRequest({ id: 'e' }), new TransactionPendingError('HASH-E')))).toMatchObject({ requestId: 'e', data: { hash: 'HASH-E' } });
    expect(env.service.isProcessed(env.txRequest({ id: 'a' }))).toBe(true);
    expect(env.service.isProcessed(env.txRequest({ id: 'b' }))).toBe(true);
  });

  it.each([
    ['a small store', 3],
    ['the default store', undefined],
  ])('answers requests that never ran or were rejected without using up %s, so a legitimate request still goes through', async (_, maxEntries) => {
    const env = await setup({ maxEntries });
    const flood = (maxEntries ?? MAX_PROCESSED_REQUESTS) + 1;
    const stranger = (id: string) => env.parse({ id, callback: 'https://evil.example/cb', method: 'sign-and-broadcast', chainId: 'gnoland-1', expiresAt: START + HOUR, params: { messages: [] } });

    for (let index = 0; index < flood; index += 1) {
      // Unconnected origin, user rejection and a crash: each is answered to the dApp.
      const unconnected = stranger(`stranger-${index}`);

      expect(readResponse(env.service.fail(unconnected, await catchError(() => env.service.resolveContext(unconnected))))).toMatchObject({ error: { code: 'NOT_CONNECTED' } });
      expect(readResponse(env.service.reject(env.txRequest({ id: `rejected-${index}` })))).toMatchObject({ error: { code: 'USER_REJECTED' } });
      expect(readResponse(env.service.failUnexpected(env.txRequest({ id: `crashed-${index}` })))).toMatchObject({ error: { code: 'UNEXPECTED_ERROR' } });
    }

    expect(readResponse(await env.approve(env.txRequest({ id: 'legit' })))).toMatchObject({ requestId: 'legit', status: 'success', data: { hash: 'HASH' } });
    expect(env.service.isProcessed(env.txRequest({ id: 'legit' }))).toBe(true);
    // Failures that ran nothing are asked again; rejections are kept apart, the oldest pushed out first.
    expect(env.service.isProcessed(stranger('stranger-0'))).toBe(false);
    expect(env.service.isProcessed(env.txRequest({ id: 'crashed-0' }))).toBe(false);
    expect(env.service.isProcessed(env.txRequest({ id: 'rejected-0' }))).toBe(false);
    expect(readResponse(env.service.answerDuplicate(env.txRequest({ id: `rejected-${flood - 1}` })))).toMatchObject({ error: { code: 'USER_REJECTED' } });
  });

  it('answers a redelivered rejected request with the rejection, never another approval, across a restart', async () => {
    const first = await setup();
    const broadcast = jest.spyOn(first.container.transactionService, 'signAndBroadcast');

    expect(readResponse(first.service.reject(first.txRequest({ id: 'rejected' })))).toMatchObject({ error: { code: 'USER_REJECTED' } });
    const relaunched = await setup({ relaunch: { secureStore: first.secureStore as never, keyValueStore: first.keyValueStore } });
    const redelivered = relaunched.txRequest({ id: 'rejected' });

    expect(relaunched.service.isProcessed(redelivered)).toBe(true);
    expect(readResponse(relaunched.service.answerDuplicate(redelivered))).toMatchObject({ status: 'failure', error: { code: 'USER_REJECTED' } });
    expect(isAppError(await catchError(() => relaunched.approve(redelivered)), 'DUPLICATE_REQUEST')).toBe(true);
    expect(readResponse(relaunched.service.fail(redelivered, new Error('crash')))).toMatchObject({ error: { code: 'USER_REJECTED' } });
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('keeps the chain\'s verdict on a broadcast request, so reopening it never sends it again', async () => {
    const first = await setup();
    const broadcast = jest.spyOn(first.container.transactionService, 'broadcast').mockRejectedValueOnce(new AppError(AppErrorCode.TRANSACTION_FAILED, 'out of gas'));
    const error = await catchError(() => first.approve(first.txRequest({ id: 'failed' })));

    expect(isAppError(error, 'TRANSACTION_FAILED')).toBe(true);
    expect(readResponse(first.service.fail(first.txRequest({ id: 'failed' }), error))).toMatchObject({ error: { code: 'TRANSACTION_FAILED', message: 'out of gas' } });
    const relaunched = await setup({ relaunch: { secureStore: first.secureStore as never, keyValueStore: first.keyValueStore } });
    const reopened = relaunched.txRequest({ id: 'failed' });

    expect(readResponse(relaunched.service.answerDuplicate(reopened))).toMatchObject({ error: { code: 'TRANSACTION_FAILED', message: 'out of gas' } });
    expect(isAppError(await catchError(() => relaunched.approve(reopened)), 'DUPLICATE_REQUEST')).toBe(true);
    expect(broadcast).toHaveBeenCalledTimes(1);
  });

  it('lets a request be approved again when its approval failed before anything was sent', async () => {
    const env = await setup();
    const request = env.txRequest({ id: 'retry' });

    jest.spyOn(env.container.transactionService, 'sign').mockRejectedValueOnce(new AppError(AppErrorCode.NETWORK_ERROR, 'RPC unreachable'));
    expect(isAppError(await catchError(() => env.approve(request)), 'NETWORK_ERROR')).toBe(true);
    expect(env.service.isProcessed(request)).toBe(false);
    expect(readResponse(await env.approve(request))).toMatchObject({ status: 'success', data: { hash: 'HASH' } });
  });

  it('still remembers an answer that may have broadcast, and a request that reached approval', async () => {
    const env = await setup();
    const pending = env.txRequest({ id: 'pending' });

    expect(readResponse(env.service.fail(pending, new TransactionPendingError('HASH')))).toMatchObject({ data: { hash: 'HASH' } });
    expect(env.service.isProcessed(env.txRequest({ id: 'pending' }))).toBe(true);

    const failing = env.txRequest({ id: 'approved' });
    const context = env.service.resolveContext(failing);
    const { draft } = await env.service.prepareTransaction(failing, context);

    jest.spyOn(env.container.transactionService, 'signAndBroadcast').mockRejectedValueOnce(new TransactionPendingError('HASH-2'));
    const error = await catchError(() => env.service.approveTransaction(failing, context, { draft }));

    expect(readResponse(env.service.fail(failing, error))).toMatchObject({ error: { code: 'TRANSACTION_PENDING' }, data: { hash: 'HASH-2' } });
    expect(readResponse(env.service.answerDuplicate(env.txRequest({ id: 'approved' })))).toMatchObject({ data: { hash: 'HASH-2' } });
  });

  it('frees room once the remembered requests can no longer be accepted', async () => {
    const env = await setup({ maxEntries: 2 });

    await env.approve(env.txRequest({ id: 'a' }));
    await env.approve(env.txRequest({ id: 'b' }));
    env.clock.now += 3 * DAY;
    expect(readResponse(await env.approve(env.txRequest({ id: 'c' })))).toMatchObject({ status: 'success' });
    expect(env.service.isProcessed(env.txRequest({ id: 'c' }))).toBe(true);
  });

  it('remembers a request through the last millisecond of its validity window', async () => {
    const env = await setup();

    await env.approve(env.txRequest({ expiresAt: START + DAY }));
    env.clock.now = START + DAY;
    // Still accepted by the parser at its exact deadline.
    await expectReplayRefused(env, env.txRequest({ expiresAt: START + DAY }));
  });

  it('keeps the record when the clock jumps ahead and back while another request is answered', async () => {
    const env = await setup();

    await env.approve(env.txRequest({ expiresAt: START + DAY }));
    // A wrong clock for a while: answering another request rewrites the store meanwhile.
    env.clock.now = START + DAY + 2 * HOUR;
    env.connect('connect-1');
    env.clock.now = START + HOUR;
    await expectReplayRefused(env, env.txRequest({ expiresAt: START + DAY }));
  });

  it('keeps the record until the request deadline when the clock moved back before the approval', async () => {
    const env = await setup();
    // Received at START with the longest deadline the parser allows.
    const original = env.txRequest({ expiresAt: START + DAY });

    env.clock.now = START - 20 * HOUR;
    await env.approve(original);
    // Ahead again within the skew allowance while another request rewrites the store, then back before the deadline.
    env.clock.now = START + 30 * HOUR;
    env.connect('connect-1');
    env.clock.now = START + 23 * HOUR;
    await expectReplayRefused(env, env.txRequest({ expiresAt: START + DAY }));
  });

  it('does not shorten the record when the clock moves back before the approval finishes', async () => {
    const env = await setup();
    const original = env.txRequest({ expiresAt: START + DAY });
    const context = env.service.resolveContext(original);
    const { draft } = await env.service.prepareTransaction(original, context);
    const sign = env.container.transactionService.signAndBroadcast.bind(env.container.transactionService);

    jest.spyOn(env.container.transactionService, 'signAndBroadcast').mockImplementationOnce(async (...args) => {
      // The clock is corrected backwards between the in-progress mark and the result.
      env.clock.now = START - 5 * HOUR;
      return sign(...args);
    });
    await env.service.approveTransaction(original, context, { draft });
    env.clock.now = START + 20 * HOUR;
    jest.restoreAllMocks();
    jest.spyOn(Date, 'now').mockImplementation(() => env.clock.now);
    await expectReplayRefused(env, env.txRequest({ expiresAt: START + DAY }));
  });

  it('keeps the record across an app restart, for the main app and the inject sheet alike', async () => {
    const first = await setup();

    await first.approve(first.txRequest({ expiresAt: START + DAY }));
    first.clock.now = START + 23 * HOUR;
    const relaunched = await setup({ relaunch: { secureStore: first.secureStore as never, keyValueStore: first.keyValueStore } });

    relaunched.clock.now = START + 23 * HOUR;
    await expectReplayRefused(relaunched, relaunched.txRequest({ expiresAt: START + DAY }));
  });
});
