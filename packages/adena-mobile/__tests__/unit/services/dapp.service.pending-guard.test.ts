import { isAppError } from '../../../src/core/errors';
import { decodeBase64Url } from '../../../src/deeplink/base64url';
import { buildDappRequestUrl, DappRequestPayload } from '../../../src/deeplink/dapp-protocol';
import { DappTransactionRequest } from '../../../src/domain/dapp';
import { catchError } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

// The PREVIOUS_TRANSACTION_PENDING guard on dApp sign-and-broadcast requests: it holds while an earlier
// tx of the account and chain may still commit, and lets the next request through once that tx settled.

const ORIGIN = 'https://dapp.example.com';

const readResponse = (callbackUrl: string | null) =>
  JSON.parse(decodeBase64Url(decodeURIComponent(new URL(callbackUrl ?? '').searchParams.get('response') ?? '')));

const codeOf = async (run: () => unknown) => {
  const error = await catchError(run);

  return isAppError(error) ? error.code : error;
};

const setup = async () => {
  const env = createTestContainer();
  const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
  const network = env.container.networkService.getCurrentNetwork();
  const address = env.container.accountService.getAddress(account, network);
  const service = env.container.dappService;

  env.container.connectedAppService.touch(ORIGIN, { name: 'Example' }, account.id, network.id);

  const call = (caller = address) => ({ type: '/vm.m_call', value: { caller, pkg_path: 'gno.land/r/demo/counter', func: 'Increment', args: [] } });
  const txRequest = (overrides: Partial<DappRequestPayload> = {}, params: DappRequestPayload['params'] = { messages: [call()] }) =>
    service.parseRequestUrl(buildDappRequestUrl({
      version: 1,
      id: 'req-1',
      method: 'sign-and-broadcast',
      callback: `${ORIGIN}/cb`,
      dapp: { name: 'Example', icon: `${ORIGIN}/icon.png` },
      chainId: 'gnoland-1',
      expiresAt: Date.now() + 600_000,
      params,
      ...overrides,
    })) as DappTransactionRequest;

  return { ...env, service, account, network, call, txRequest };
};

describe('DappService once an earlier broadcast is settled', () => {
  // A first request whose broadcast outcome was unknown, so its record stays journaled.
  const unknownOutcome = async () => {
    const env = await setup();
    const first = env.txRequest({ id: 'req-1' });
    const context = env.service.resolveContext(first);
    const { draft } = await env.service.prepareTransaction(first, context);
    const broadcast = jest.spyOn(env.container.transactionService, 'broadcast').mockRejectedValueOnce(new Error('socket hang up'));

    expect(await codeOf(() => env.service.approveTransaction(first, context, draft))).toBe('TRANSACTION_PENDING');
    broadcast.mockRestore();

    const [record] = env.container.pendingBroadcastRepository.list(env.account.id, env.network.chainId);

    expect(record?.hashes).toHaveLength(1);
    expect(env.gno.state.broadcasts).toHaveLength(0);

    const approveNext = async (id = 'req-2') => {
      const next = env.txRequest({ id });
      const nextContext = env.service.resolveContext(next);
      const prepared = await env.service.prepareTransaction(next, nextContext);

      return { request: next, run: () => env.service.approveTransaction(next, nextContext, prepared.draft) };
    };

    return { ...env, hash: record.hashes[0], approveNext, records: () => env.container.pendingBroadcastRepository.list(env.account.id, env.network.chainId) };
  };

  it.each(['committed', 'failed'] as const)('lets the next request through once the earlier tx %s', async (status) => {
    const { gno, hash, approveNext, records } = await unknownOutcome();

    // A tx that reached a block used its sequence, even when it failed.
    gno.state.transactions[hash] = status;
    gno.state.sequence = '4';
    const { run } = await approveNext();

    expect(readResponse(await run())).toMatchObject({ requestId: 'req-2', status: 'success', data: { hash: 'HASH' } });
    expect(gno.state.broadcasts).toHaveLength(1);
    expect(records()).toEqual([]);
  });

  it('lets only one of two concurrent new requests sign once the earlier tx settled', async () => {
    const { container, gno, hash, approveNext, records } = await unknownOutcome();

    gno.state.transactions[hash] = 'committed';
    gno.state.sequence = '4';
    // Neither broadcast settles, so both requests race through the settle check and the guard.
    const broadcast = jest.spyOn(container.transactionService, 'broadcast').mockReturnValue(new Promise(() => undefined));
    const lookup = jest.spyOn(gno.provider, 'getTransaction');
    const [second, third] = await Promise.all([approveNext('req-2'), approveNext('req-3')]);
    const refused: unknown[] = [];

    [second, third].forEach(({ run }) => run().catch(error => refused.push(error)));

    for (let tick = 0; tick < 200 && refused.length + broadcast.mock.calls.length < 2; tick++) {
      await new Promise(resolve => setImmediate(resolve));
    }

    expect(lookup).toHaveBeenCalled();
    // One approval hangs in its broadcast; the other is refused by the guard.
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(refused).toHaveLength(1);
    expect(isAppError(refused[0], 'PREVIOUS_TRANSACTION_PENDING')).toBe(true);
    expect(records()).toHaveLength(1);
    expect(records()[0].hashes[0]).not.toBe(hash);
  });

  it('lets the next request through once the sequence went to another tx', async () => {
    const { gno, approveNext, records } = await unknownOutcome();

    gno.state.sequence = '4';
    const { run } = await approveNext();

    expect(readResponse(await run())).toMatchObject({ status: 'success' });
    expect(gno.state.broadcasts).toHaveLength(1);
    expect(records()).toEqual([]);
  });

  it('keeps blocking while the earlier tx may still commit', async () => {
    const { service, gno, hash, approveNext, records } = await unknownOutcome();
    const { request, run } = await approveNext();
    const error = await catchError(run);

    expect(isAppError(error, 'PREVIOUS_TRANSACTION_PENDING')).toBe(true);
    expect(gno.state.broadcasts).toEqual([]);
    expect(records()).toHaveLength(1);
    // A blocked request is not consumed, so the dApp can send it again once the tx settles.
    expect(service.isProcessed(request)).toBe(false);

    gno.state.transactions[hash] = 'committed';
    gno.state.sequence = '4';
    expect(readResponse(await run())).toMatchObject({ requestId: 'req-2', status: 'success' });
    expect(gno.state.broadcasts).toHaveLength(1);
  });

  it('keeps blocking when the chain cannot be read', async () => {
    const { gno, hash, approveNext, records } = await unknownOutcome();

    gno.state.transactions[hash] = 'committed';
    jest.spyOn(gno.provider, 'getTransaction').mockRejectedValue(new Error('rpc down'));
    jest.spyOn(gno.provider, 'getAccount').mockRejectedValue(new Error('rpc down'));
    const { run } = await approveNext();

    expect(await codeOf(run)).toBe('PREVIOUS_TRANSACTION_PENDING');
    expect(gno.state.broadcasts).toEqual([]);
    expect(records()).toHaveLength(1);
  });

  it('does not block another account', async () => {
    const { container, service, gno, txRequest } = await unknownOutcome();
    const second = await container.accountService.createAccount(container.accountService.getKeyAccounts()[0].keyringId, 'HD_WALLET');

    container.accountService.selectAccount(second.id);
    container.connectedAppService.touch(ORIGIN, { name: 'Example' }, second.id, container.networkService.getCurrentNetwork().id);
    const address = container.accountService.getAddress(second, container.networkService.getCurrentNetwork());
    const request = txRequest({ id: 'req-other' }, { messages: [{ type: '/vm.m_call', value: { caller: address, pkg_path: 'gno.land/r/demo/counter', func: 'Increment', args: [] } }] });
    const context = service.resolveContext(request);
    const { draft } = await service.prepareTransaction(request, context);

    expect(readResponse(await service.approveTransaction(request, context, draft))).toMatchObject({ status: 'success' });
    expect(gno.state.broadcasts).toHaveLength(1);
  });

  it('still blocks a new request while another is mid-broadcast', async () => {
    const { container, service, gno, txRequest } = await setup();
    const first = txRequest({ id: 'req-1' });
    const context = service.resolveContext(first);
    const { draft } = await service.prepareTransaction(first, context);
    const broadcast = jest.spyOn(container.transactionService, 'broadcast').mockReturnValue(new Promise(() => undefined));

    void service.approveTransaction(first, context, draft);

    for (let tick = 0; tick < 100 && broadcast.mock.calls.length === 0; tick++) {
      await new Promise(resolve => setImmediate(resolve));
    }

    broadcast.mockRestore();
    const second = txRequest({ id: 'req-2' });

    expect(await codeOf(() => service.approveTransaction(second, context, draft))).toBe('PREVIOUS_TRANSACTION_PENDING');
    expect(gno.state.broadcasts).toEqual([]);
  });

  it('settles a tx answered as accepted but not committed before the next request', async () => {
    const { container, service, gno, txRequest, account, network } = await setup();
    const first = txRequest({ id: 'req-1' });
    const context = service.resolveContext(first);
    const { draft } = await service.prepareTransaction(first, context);
    const broadcast = jest.spyOn(container.transactionService, 'broadcast').mockResolvedValueOnce({ hash: 'ACCEPTED', height: '0', committed: false });

    expect(readResponse(await service.approveTransaction(first, context, draft))).toMatchObject({ status: 'success', data: { committed: false } });
    broadcast.mockRestore();

    const [record] = container.pendingBroadcastRepository.list(account.id, network.chainId);
    const second = txRequest({ id: 'req-2' });

    expect(await codeOf(() => service.approveTransaction(second, context, draft))).toBe('PREVIOUS_TRANSACTION_PENDING');
    gno.state.transactions[record.hashes[0]] = 'committed';
    gno.state.sequence = '4';

    const third = txRequest({ id: 'req-3' });

    expect(readResponse(await service.approveTransaction(third, context, draft))).toMatchObject({ status: 'success', data: { hash: 'HASH' } });
    expect(gno.state.broadcasts).toHaveLength(1);
  });
});

describe('DappService after a restart once the interrupted tx settled', () => {
  it.each(['committed', 'failed'] as const)('answers the same id from the chain and accepts a new id once it %s', async (status) => {
    const env = await setup();
    const request = env.txRequest();
    const context = env.service.resolveContext(request);
    const { draft } = await env.service.prepareTransaction(request, context);
    const broadcast = jest.spyOn(env.container.transactionService, 'broadcast').mockReturnValue(new Promise(() => undefined));

    void env.service.approveTransaction(request, context, draft);

    for (let tick = 0; tick < 100 && broadcast.mock.calls.length === 0; tick++) {
      await new Promise(resolve => setImmediate(resolve));
    }

    const [record] = env.container.pendingBroadcastRepository.list(env.account.id, env.network.chainId);
    const relaunched = createTestContainer({ relaunch: { secureStore: env.secureStore, keyValueStore: env.keyValueStore } });
    const service = relaunched.container.dappService;

    relaunched.gno.state.transactions[record.hashes[0]] = status;
    relaunched.gno.state.sequence = '4';
    await service.reconcile(env.txRequest());
    expect(readResponse(service.answerDuplicate(env.txRequest()))).toMatchObject({ requestId: 'req-1', status: status === 'committed' ? 'success' : 'failure' });
    expect(relaunched.gno.state.broadcasts).toEqual([]);

    await relaunched.container.walletService.unlock(TEST_PASSWORD);
    const next = env.txRequest({ id: 'req-2' });
    const nextContext = service.resolveContext(next);
    const prepared = await service.prepareTransaction(next, nextContext);

    expect(readResponse(await service.approveTransaction(next, nextContext, prepared.draft))).toMatchObject({ requestId: 'req-2', status: 'success' });
    expect(relaunched.gno.state.broadcasts).toHaveLength(1);
    expect(relaunched.container.pendingBroadcastRepository.list(env.account.id, env.network.chainId)).toEqual([]);
  });
});

describe('TransactionService settlement feed', () => {
  it('publishes each settled record once, as the object the reconcile returns, past a failing listener', async () => {
    const { container, gno, account, network, txRequest, service } = await setup();
    const request = txRequest();
    const context = service.resolveContext(request);
    const { draft } = await service.prepareTransaction(request, context);

    jest.spyOn(container.transactionService, 'broadcast').mockRejectedValueOnce(new Error('socket hang up'));
    await catchError(() => container.transactionService.signAndBroadcast(draft, account, network));

    const [record] = container.pendingBroadcastRepository.list(account.id, network.chainId);
    const received: unknown[] = [];
    const unsubscribe = container.transactionService.onPendingSettled((settlement) => {
      received.push(settlement);
      throw new Error('screen handler failed');
    });

    gno.state.transactions[record.hashes[0]] = 'committed';
    gno.state.sequence = '4';
    const results = await Promise.all([container.transactionService.reconcilePending(account, network), container.transactionService.reconcilePending(account, network)]);
    const settled = results.flatMap(result => result.settled);

    expect(settled).toEqual([{ id: record.id, status: 'committed', hash: record.hashes[0] }]);
    expect(received).toEqual([{ accountId: account.id, chainId: network.chainId, settled }]);
    expect((received[0] as { settled: unknown[] }).settled[0]).toBe(settled[0]);
    expect(results.map(result => result.status)).toEqual(['none', 'none']);

    unsubscribe();
    expect(await container.transactionService.reconcilePending(account, network)).toEqual({ status: 'none', settled: [] });
    expect(received).toHaveLength(1);
  });
});
