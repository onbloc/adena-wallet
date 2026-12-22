import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import React, { PropsWithChildren } from 'react';

import { AppError, AppErrorCode, TransactionPendingError } from '../../../src/core/errors';
import { buildDappRequestUrl } from '../../../src/deeplink/dapp-protocol';
import { ContainerProvider } from '../../../src/di/container-provider';
import { DappTransactionRequest } from '../../../src/domain/dapp';
import { Network } from '../../../src/domain/network';
import { BroadcastResult } from '../../../src/domain/transaction';
import { NOT_INCLUDED_MESSAGE, PENDING_POLL_ATTEMPTS, PENDING_POLL_INTERVAL_MS, usePendingBroadcast } from '../../../src/hooks/use-pending-broadcast';
import { queryKeys } from '../../../src/queries/query-keys';
import { getNativeTokenFor } from '../../../src/resources';
import { PendingReconciliation } from '../../../src/services/transaction.service';
import { usePendingBroadcastStore } from '../../../src/stores/pending-broadcast.store';
import { useToastStore } from '../../../src/stores/toast.store';
import { connectSession } from '../../helpers/dapp-session';
import { createTestQueryClient } from '../../helpers/query-wrapper';
import { catchError } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

// A screen watches a tx of unknown outcome while something else (a dApp approval) reconciles the same
// account and chain first: the outcome must still reach the UI, exactly once.

const ORIGIN = 'https://dapp.example.com';
const SETTLED_TOASTS = ['Your previous transaction was confirmed.', 'The transaction failed. You can try again.', NOT_INCLUDED_MESSAGE];

const setup = async (options: { sameRuntime?: boolean } = {}) => {
  const env = createTestContainer(options);
  const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
  const network = env.container.networkService.getCurrentNetwork();
  const address = env.container.accountService.getAddress(account, network);

  // Approval checks the fee-token balance.
  env.gno.state.balances[address] = '1000000000ugnot';
  const client = createTestQueryClient();
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  const show = jest.fn();

  useToastStore.setState({ show });
  env.container.connectedAppService.touch(ORIGIN, { name: 'Example' }, account.id, network.id);

  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>
      <ContainerProvider container={env.container}>{children}</ContainerProvider>
    </QueryClientProvider>
  );

  const screenHook = async () => {
    const onCommitted = jest.fn();
    const onSettled = jest.fn();
    const hook = await renderHook(() => usePendingBroadcast(account, network, onCommitted, onSettled), { wrapper });

    return { ...hook, onCommitted, onSettled };
  };

  // A send whose broadcast outcome is unknown, journaled like the send screens do.
  const sendUnknown = async () => {
    const draft = await env.container.transactionService.createTransferDraft({ account, network, token: getNativeTokenFor(network), toAddress: address, amount: '1' });
    const priced = { ...draft, fee: { gasWanted: '100000', gasFee: '100ugnot' } };
    const broadcast = jest.spyOn(env.container.transactionService, 'broadcast').mockRejectedValueOnce(new Error('socket hang up'));
    const error = await catchError(() => env.container.transactionService.signAndBroadcast(priced, account, network));

    broadcast.mockRestore();
    expect(error).toBeInstanceOf(TransactionPendingError);
    return error as TransactionPendingError;
  };

  // A send claimed on signing like the send screens do, whose broadcast fails only when `fail` is called.
  const sendHeld = async (claim: (hash: string, ...rest: [typeof account, typeof network]) => void, { replacePending = false } = {}) => {
    const target = replacePending ? env.container.transactionService.replacementTarget(account, network) : undefined;
    const draft = await env.container.transactionService.createTransferDraft({ account, network, token: getNativeTokenFor(network), toAddress: address, amount: '1' });
    const priced = { ...draft, fee: { gasWanted: '100000', gasFee: '100ugnot' } };
    let reject: ((error: Error) => void) | undefined;
    let accept: ((result: BroadcastResult) => void) | undefined;
    const broadcast = jest.spyOn(env.container.transactionService, 'broadcast').mockImplementationOnce(() => new Promise((resolve, fail) => {
      reject = fail;
      accept = resolve;
    }));
    const sent = catchError(() => env.container.transactionService.signAndBroadcast(priced, account, network, { replacePending: target, onSigned: hash => claim(hash, account, network) }));

    for (let tick = 0; tick < 100 && !reject; tick++) {
      await new Promise(resolve => setImmediate(resolve));
    }

    const [record] = env.container.pendingBroadcastRepository.list(account.id, network.chainId);

    return {
      hash: record.hashes[0],
      succeed: async () => {
        const accepted: BroadcastResult = { hash: record.hashes[0], height: '0', committed: false };

        accept?.(accepted);
        await sent;
        broadcast.mockRestore();
        return accepted;
      },
      fail: async (): Promise<TransactionPendingError> => {
        reject?.(new Error('socket hang up'));
        const error = await sent;

        broadcast.mockRestore();
        expect(error).toBeInstanceOf(TransactionPendingError);
        return error as TransactionPendingError;
      },
    };
  };

  // `dappService` of another container stands in for the Android sheet's root.
  const dappApprove = async (id: string, dappService = env.container.dappService) => {
    const call = { type: '/vm.m_call', value: { caller: address, pkg_path: 'gno.land/r/demo/counter', func: 'Increment', args: [] } };
    const session = connectSession(dappService, `${ORIGIN}/cb`);
    const request = dappService.parseRequestUrl(buildDappRequestUrl({
      version: 2, id, method: 'sign-and-broadcast', callback: `${ORIGIN}/cb`, dapp: { name: 'Example' }, chainId: network.chainId, expiresAt: Date.now() + 600_000, params: { messages: [call] },
    }, session)) as DappTransactionRequest;
    const context = dappService.resolveContext(request);
    const { draft } = await dappService.prepareTransaction(request, context);

    let answer: string | null = null;

    await act(async () => {
      answer = await dappService.approveTransaction(request, context, { draft });
    });
    return answer;
  };

  const settledToasts = () => show.mock.calls.filter(([message]) => SETTLED_TOASTS.includes(message));
  const invalidated = (key: readonly unknown[]) => invalidate.mock.calls.filter(([filters]) => JSON.stringify(filters?.queryKey) === JSON.stringify(key)).length;
  const poll = () => act(async () => {
    await jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS * 2);
  });

  const records = () => env.container.pendingBroadcastRepository.list(account.id, network.chainId);

  return { ...env, account, network, address, show, wrapper, screenHook, sendUnknown, sendHeld, dappApprove, settledToasts, invalidated, poll, records };
};

describe('usePendingBroadcast when another caller settles the watched tx', () => {
  beforeEach(() => {
    usePendingBroadcastStore.setState({ entries: {} });
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
  });

  // Each setup swaps in its own toast spy; restoring it here would re-render hooks outside act.
  afterEach(() => {
    jest.useRealTimers();
  });

  it('runs the owner commit handling once when a dApp approval reconciles first', async () => {
    const env = await setup();
    const owner = await env.screenHook();
    const error = await env.sendUnknown();

    await act(async () => {
      owner.result.current.track(error, env.account, env.network);
    });
    expect(owner.result.current.canSend).toBe(false);

    env.gno.state.transactions[error.hash] = 'committed';
    env.gno.state.sequence = '4';
    await env.dappApprove('req-1');

    expect(owner.onCommitted).toHaveBeenCalledTimes(1);
    expect(owner.onCommitted).toHaveBeenCalledWith(error.hash);
    expect(owner.onSettled).toHaveBeenCalledTimes(1);
    expect(owner.onSettled).toHaveBeenCalledWith('committed');
    // The owner announces its own commit, so no generic toast.
    expect(env.settledToasts()).toEqual([]);
    expect(env.invalidated(queryKeys.balances())).toBeGreaterThanOrEqual(1);
    expect(env.invalidated([...queryKeys.all, 'activities'])).toBeGreaterThanOrEqual(1);
    expect(owner.result.current.canSend).toBe(true);

    await env.poll();
    expect(owner.onCommitted).toHaveBeenCalledTimes(1);
    expect(owner.onSettled).toHaveBeenCalledTimes(1);
    expect(env.settledToasts()).toEqual([]);
  });

  it.each([
    ['failed', 'The transaction failed. You can try again.'],
    ['not_included', NOT_INCLUDED_MESSAGE],
  ] as const)('reports a %s tx to its owner and one toast', async (status, toast) => {
    const env = await setup();
    const owner = await env.screenHook();
    const error = await env.sendUnknown();

    await act(async () => {
      owner.result.current.track(error, env.account, env.network);
    });

    if (status === 'failed') {
      env.gno.state.transactions[error.hash] = 'failed';
    }

    env.gno.state.sequence = '4';
    const invalidatedBefore = env.invalidated(queryKeys.balances());

    await env.dappApprove('req-1');
    await env.poll();

    expect(owner.onCommitted).not.toHaveBeenCalled();
    expect(owner.onSettled).toHaveBeenCalledTimes(1);
    expect(owner.onSettled).toHaveBeenCalledWith(status);
    expect(env.settledToasts()).toEqual([[toast, expect.any(String)]]);
    // A tx that never landed moved no balance.
    expect(env.invalidated(queryKeys.balances()) > invalidatedBefore).toBe(status === 'failed');
  });

  it('still finds the owner when one reconcile settles an older record before its own', async () => {
    const env = await setup();
    const owner = await env.screenHook();
    const error = await env.sendUnknown();

    await act(async () => {
      owner.result.current.track(error, env.account, env.network);
    });
    // An older record of the same account and chain, e.g. one written before an update.
    env.container.pendingBroadcastRepository.add({ hashes: ['OLDER'], accountId: env.account.id, chainId: env.network.chainId, createdAt: 0, sequence: '3' });
    env.gno.state.transactions.OLDER = 'committed';
    env.gno.state.transactions[error.hash] = 'committed';
    env.gno.state.sequence = '4';
    await env.dappApprove('req-1');
    await env.poll();

    expect(owner.onCommitted).toHaveBeenCalledTimes(1);
    expect(owner.onCommitted).toHaveBeenCalledWith(error.hash);
    expect(owner.onSettled).toHaveBeenCalledTimes(1);
    expect(env.settledToasts()).toEqual([['Your previous transaction was confirmed.', 'success']]);
    // The owner's own announcement comes after the generic toast, so it is the one left on screen.
    expect(owner.onCommitted.mock.invocationCallOrder[0]).toBeGreaterThan(Math.max(...env.show.mock.invocationCallOrder));
    expect(owner.result.current.canSend).toBe(true);
  });

  it('delivers once with two screens mounted', async () => {
    const env = await setup();
    const owner = await env.screenHook();
    const other = await env.screenHook();
    const error = await env.sendUnknown();

    await act(async () => {
      owner.result.current.track(error, env.account, env.network);
    });
    env.gno.state.transactions[error.hash] = 'failed';
    env.gno.state.sequence = '4';
    await env.dappApprove('req-1');
    await env.poll();

    expect(owner.onSettled).toHaveBeenCalledTimes(1);
    expect(other.onSettled).not.toHaveBeenCalled();
    expect(other.onCommitted).not.toHaveBeenCalled();
    expect(env.settledToasts()).toHaveLength(1);
    expect(other.result.current.canSend).toBe(true);
  });

  it('delivers once when the screen settles it by its own poll', async () => {
    const env = await setup();
    const owner = await env.screenHook();
    const other = await env.screenHook();
    const error = await env.sendUnknown();

    await act(async () => {
      owner.result.current.track(error, env.account, env.network);
    });
    env.gno.state.transactions[error.hash] = 'committed';
    env.gno.state.sequence = '4';
    await env.poll();
    await env.poll();

    expect(owner.onCommitted).toHaveBeenCalledTimes(1);
    expect(owner.onSettled).toHaveBeenCalledTimes(1);
    expect(other.onSettled).not.toHaveBeenCalled();
    expect(env.settledToasts()).toEqual([]);
  });

  it('unblocks a screen that gave up polling once a dApp approval settles the tx', async () => {
    const env = await setup();
    const owner = await env.screenHook();
    const error = await env.sendUnknown();

    await act(async () => {
      owner.result.current.track(error, env.account, env.network);
    });

    const [scope, entry] = Object.entries(usePendingBroadcastStore.getState().entries)[0];

    await act(async () => usePendingBroadcastStore.getState().set(scope, { ...entry, phase: 'unconfirmed' }));
    expect(owner.result.current.canSend).toBe(false);

    env.gno.state.transactions[error.hash] = 'committed';
    env.gno.state.sequence = '4';
    await env.dappApprove('req-1');

    expect(owner.onCommitted).toHaveBeenCalledTimes(1);
    expect(owner.result.current.canSend).toBe(true);
  });

  it('reaches the main app screen when the inject sheet root approves the dApp request', async () => {
    const env = await setup({ sameRuntime: true });
    const owner = await env.screenHook();
    const error = await env.sendUnknown();
    const sheet = createTestContainer({ relaunch: { secureStore: env.secureStore, keyValueStore: env.keyValueStore }, sameRuntime: true });

    await act(async () => {
      owner.result.current.track(error, env.account, env.network);
    });
    await sheet.container.walletService.unlock(TEST_PASSWORD);
    sheet.gno.state.balances[env.address] = '1000000000ugnot';
    sheet.gno.state.transactions[error.hash] = 'committed';
    sheet.gno.state.sequence = '4';
    await env.dappApprove('req-1', sheet.container.dappService);

    expect(sheet.gno.state.broadcasts).toHaveLength(1);
    expect(owner.onCommitted).toHaveBeenCalledTimes(1);
    expect(owner.result.current.canSend).toBe(true);
  });

  it('does not block the next screen on an entry whose tx was settled while no screen was mounted', async () => {
    const env = await setup();
    const first = await env.screenHook();
    const error = await env.sendUnknown();

    await act(async () => {
      first.result.current.track(error, env.account, env.network);
    });
    await act(async () => first.unmount());
    env.gno.state.transactions[error.hash] = 'committed';
    env.gno.state.sequence = '4';
    await env.dappApprove('req-1');

    const next = await env.screenHook();

    // Before any poll: nothing is stored, so nothing may block or show a pending notice.
    expect(next.result.current.canSend).toBe(true);
    expect(next.result.current.notice).toBeUndefined();
    expect(usePendingBroadcastStore.getState().entries).toEqual({});
  });

  it('notifies nobody without a mounted screen and replays nothing on the next mount', async () => {
    const env = await setup();
    const error = await env.sendUnknown();

    env.gno.state.transactions[error.hash] = 'committed';
    env.gno.state.sequence = '4';
    await env.dappApprove('req-1');
    expect(env.show).not.toHaveBeenCalled();

    const later = await env.screenHook();

    await env.poll();
    expect(later.onCommitted).not.toHaveBeenCalled();
    expect(later.onSettled).not.toHaveBeenCalled();
    expect(env.settledToasts()).toEqual([]);
    expect(later.result.current.canSend).toBe(true);
  });
  it.each([
    ['committed', []],
    ['not_included', [[NOT_INCLUDED_MESSAGE, 'info']]],
  ] as const)('hands a %s outcome settled mid-broadcast to the sender and never journals it again', async (status, toasts) => {
    const env = await setup();
    const owner = await env.screenHook();
    const held = await env.sendHeld(owner.result.current.claim);

    if (status === 'committed') {
      env.gno.state.transactions[held.hash] = 'committed';
    }

    env.gno.state.sequence = '4';
    // The dApp approval settles the send while its broadcast is still out, then broadcasts its own tx.
    await env.dappApprove('req-1');
    expect(env.gno.state.broadcasts).toHaveLength(1);
    expect(owner.onSettled).not.toHaveBeenCalled();

    const error = await held.fail();

    await act(async () => {
      expect(owner.result.current.track(error, env.account, env.network)).toBe(true);
    });

    expect(env.records()).toEqual([]);
    expect(owner.result.current.canSend).toBe(true);
    expect(owner.onCommitted).toHaveBeenCalledTimes(status === 'committed' ? 1 : 0);
    expect(owner.onSettled).toHaveBeenCalledTimes(1);
    expect(owner.onSettled).toHaveBeenCalledWith(status);
    expect(env.settledToasts()).toEqual(toasts);

    await env.dappApprove('req-2');
    await env.poll();
    expect(env.gno.state.broadcasts).toHaveLength(2);
    expect(owner.onSettled).toHaveBeenCalledTimes(1);
  });

  it('keeps the owner when two reconciles publish in the reverse order of their removals', async () => {
    const env = await setup();
    const owner = await env.screenHook();
    const error = await env.sendUnknown();

    await act(async () => {
      owner.result.current.track(error, env.account, env.network);
    });
    env.container.pendingBroadcastRepository.add({ hashes: ['OLDER'], accountId: env.account.id, chainId: env.network.chainId, createdAt: Date.now(), sequence: '3' });
    env.gno.state.transactions[error.hash] = 'committed';
    env.gno.state.transactions.OLDER = 'committed';

    // Reconcile A removes the owned record, then waits on the older record's lookup.
    const lookup = env.gno.provider.getTransaction.bind(env.gno.provider);
    let releaseA: (() => void) | undefined;
    const getTransaction = jest.spyOn(env.gno.provider, 'getTransaction').mockImplementation(async (hash: string) => {
      if (hash === 'OLDER' && !releaseA) {
        await new Promise<void>((resolve) => {
          releaseA = resolve;
        });
      }

      return lookup(hash);
    });
    const reconcileA = env.container.transactionService.reconcilePending(env.account, env.network);

    for (let tick = 0; tick < 100 && !releaseA; tick++) {
      await new Promise(resolve => setImmediate(resolve));
    }

    expect(env.records().map(record => record.hashes[0])).toEqual(['OLDER']);

    // Reconcile B removes the last record and publishes first, which clears the polling entry.
    await act(async () => {
      await env.container.transactionService.reconcilePending(env.account, env.network);
    });
    expect(usePendingBroadcastStore.getState().entries).toEqual({});
    expect(owner.onCommitted).not.toHaveBeenCalled();

    await act(async () => {
      releaseA?.();
      await reconcileA;
    });
    getTransaction.mockRestore();

    expect(owner.onCommitted).toHaveBeenCalledTimes(1);
    expect(owner.onCommitted).toHaveBeenCalledWith(error.hash);
    expect(owner.onSettled).toHaveBeenCalledTimes(1);
    expect(env.settledToasts()).toEqual([['Your previous transaction was confirmed.', 'success']]);
  });
  it('never journals a claimed tx again when its broadcast times out before the reconcile that removed it publishes', async () => {
    const env = await setup();
    const owner = await env.screenHook();
    const held = await env.sendHeld(owner.result.current.claim);

    env.container.pendingBroadcastRepository.add({ hashes: ['OLDER'], accountId: env.account.id, chainId: env.network.chainId, createdAt: Date.now(), sequence: '2' });
    env.gno.state.sequence = '4';

    // The reconcile drops the claimed record as not included, then waits on the older record's second lookup.
    const lookup = env.gno.provider.getTransaction.bind(env.gno.provider);
    let olderLookups = 0;
    let release: (() => void) | undefined;
    const getTransaction = jest.spyOn(env.gno.provider, 'getTransaction').mockImplementation(async (hash: string) => {
      if (hash === 'OLDER' && ++olderLookups === 2) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }

      return lookup(hash);
    });
    const reconcile = env.container.transactionService.reconcilePending(env.account, env.network);

    for (let tick = 0; tick < 100 && !release; tick++) {
      await new Promise(resolve => setImmediate(resolve));
    }

    expect(env.records().map(record => record.hashes[0])).toEqual(['OLDER']);

    const error = await held.fail();

    await act(async () => {
      expect(owner.result.current.track(error, env.account, env.network)).toBe(true);
    });
    expect(env.records().map(record => record.hashes[0])).toEqual(['OLDER']);

    await act(async () => {
      release?.();
      await reconcile;
    });
    getTransaction.mockRestore();

    expect(env.records()).toEqual([]);
    expect(owner.onSettled).toHaveBeenCalledTimes(1);
    expect(owner.onSettled).toHaveBeenCalledWith('not_included');
    expect(owner.result.current.canSend).toBe(true);

    await env.dappApprove('req-1');
    expect(env.gno.state.broadcasts).toHaveLength(1);
  });

  it.each(['before', 'after'] as const)('reports the original commit to its sender when it settles %s a replacement is rejected outright', async (when) => {
    const env = await setup();
    const owner = await env.screenHook();
    const error = await env.sendUnknown();

    await act(async () => {
      owner.result.current.track(error, env.account, env.network);
    });

    // A replacement pinned to the same sequence joins the record, and the node rejects it.
    const draft = await env.container.transactionService.createTransferDraft({ account: env.account, network: env.network, token: getNativeTokenFor(env.network), toAddress: env.address, amount: '2' });
    let reject: ((reason: Error) => void) | undefined;
    const broadcast = jest.spyOn(env.container.transactionService, 'broadcast').mockImplementationOnce(() => new Promise((_resolve, fail) => {
      reject = fail;
    }));
    const replacement = catchError(() => env.container.transactionService.signAndBroadcast({ ...draft, fee: { gasWanted: '100000', gasFee: '100ugnot' } }, env.account, env.network, {
      replacePending: env.container.transactionService.replacementTarget(env.account, env.network),
      onSigned: hash => owner.result.current.claim(hash, env.account, env.network),
    }));

    for (let tick = 0; tick < 100 && !reject; tick++) {
      await new Promise(resolve => setImmediate(resolve));
    }

    expect(env.records()[0].hashes).toHaveLength(2);
    env.gno.state.transactions[error.hash] = 'committed';
    env.gno.state.sequence = '4';

    if (when === 'before') {
      await env.dappApprove('req-1');
      expect(owner.onCommitted).not.toHaveBeenCalled();
    }

    reject?.(new AppError(AppErrorCode.TRANSACTION_FAILED, 'rejected'));
    const rejected = await replacement;

    broadcast.mockRestore();
    expect(rejected).toBeInstanceOf(AppError);
    await act(async () => {
      expect(owner.result.current.track(rejected, env.account, env.network)).toBe(false);
    });

    if (when === 'after') {
      await env.dappApprove('req-1');
    }

    expect(owner.onCommitted).toHaveBeenCalledTimes(1);
    expect(owner.onCommitted).toHaveBeenCalledWith(error.hash);
    expect(owner.onSettled).toHaveBeenCalledTimes(1);
    expect(env.settledToasts()).toEqual([]);
    expect(env.records()).toEqual([]);
  });
  it.each([
    ['settled', true],
    ['still unresolved', false],
  ] as const)('leaves the journal to the chain when the sender unmounts before a late timeout of a tx %s', async (_label, settled) => {
    const env = await setup();
    const owner = await env.screenHook();
    const held = await env.sendHeld(owner.result.current.claim);
    // The screen's handler, captured before it unmounted, still runs when the broadcast times out.
    const { track } = owner.result.current;

    await act(async () => owner.unmount());

    if (settled) {
      env.gno.state.sequence = '4';
      await act(async () => {
        await env.container.transactionService.reconcilePending(env.account, env.network);
      });
      expect(env.records()).toEqual([]);
    }

    const error = await held.fail();

    await act(async () => {
      track(error, env.account, env.network);
    });

    expect(env.records().map(record => record.hashes)).toEqual(settled ? [] : [[held.hash]]);

    if (settled) {
      await env.dappApprove('req-1');
      expect(env.gno.state.broadcasts).toHaveLength(1);
    }
  });
  it('keeps a settled tx out of the journal when two attempts of the same hash time out after its first sender unmounted', async () => {
    const env = await setup();
    const first = await env.screenHook();
    const heldFirst = await env.sendHeld(first.result.current.claim);
    const { track: lateTrack } = first.result.current;

    await act(async () => first.unmount());

    // The reopened screen retries the identical draft pinned to the same sequence, which signs to the same hash.
    const second = await env.screenHook();
    const heldSecond = await env.sendHeld(second.result.current.claim, { replacePending: true });

    expect(heldSecond.hash).toBe(heldFirst.hash);
    expect(env.records().map(record => record.hashes)).toEqual([[heldFirst.hash]]);

    const secondError = await heldSecond.fail();

    await act(async () => {
      second.result.current.track(secondError, env.account, env.network);
    });
    expect(env.records().map(record => record.hashes)).toEqual([[heldFirst.hash]]);

    env.gno.state.sequence = '4';
    await act(async () => {
      await env.container.transactionService.reconcilePending(env.account, env.network);
    });
    expect(env.records()).toEqual([]);

    const firstError = await heldFirst.fail();

    await act(async () => {
      lateTrack(firstError, env.account, env.network);
    });
    expect(env.records()).toEqual([]);

    await env.dappApprove('req-1');
    expect(env.gno.state.broadcasts).toHaveLength(1);
  });
  it('keeps the reopened screen as owner when the unmounted sender times out first for the same hash', async () => {
    const env = await setup();
    const first = await env.screenHook();
    const heldFirst = await env.sendHeld(first.result.current.claim);
    const { track: lateTrack } = first.result.current;

    await act(async () => first.unmount());

    const second = await env.screenHook();
    const heldSecond = await env.sendHeld(second.result.current.claim, { replacePending: true });

    expect(heldSecond.hash).toBe(heldFirst.hash);

    // The closed screen's timeout arrives while the record is still journaled.
    const firstError = await heldFirst.fail();

    await act(async () => {
      lateTrack(firstError, env.account, env.network);
    });

    // A dApp approval settles the commit while the retry is still out.
    env.gno.state.transactions[heldFirst.hash] = 'committed';
    env.gno.state.sequence = '4';
    await env.dappApprove('req-1');
    expect(second.onCommitted).not.toHaveBeenCalled();

    const secondError = await heldSecond.fail();

    await act(async () => {
      second.result.current.track(secondError, env.account, env.network);
    });

    expect(second.onCommitted).toHaveBeenCalledTimes(1);
    expect(second.onCommitted).toHaveBeenCalledWith(heldFirst.hash);
    expect(second.onSettled).toHaveBeenCalledTimes(1);
    expect(second.onSettled).toHaveBeenCalledWith('committed');
    expect(env.settledToasts()).toEqual([]);
    expect(env.records()).toEqual([]);
  });
});

describe('usePendingBroadcast when the network changes to another one on the same chain', () => {
  beforeEach(() => {
    usePendingBroadcastStore.setState({ entries: {} });
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  // A send is pending and the screen first watches it through a node that never answers.
  const setupDeadNode = async () => {
    const env = await setup();
    const error = await env.sendUnknown();
    const dead: Network = { ...env.network, id: 'custom:dead', rpcUrl: 'http://192.168.0.2', isCustom: true };
    const service = env.container.transactionService;
    const reconcile = service.reconcilePending.bind(service);
    // Answers for the dead node, in call order; a test may hold one back.
    const held: ((result: PendingReconciliation) => void)[] = [];
    let hold = false;
    const spy = jest.spyOn(service, 'reconcilePending').mockImplementation((account, network) => {
      if (network.id !== dead.id) {
        return reconcile(account, network);
      }

      return hold ? new Promise(resolve => held.push(resolve)) : Promise.resolve({ status: 'pending', settled: [] });
    });
    const hook = await renderHook(({ network }: { network: Network }) => usePendingBroadcast(env.account, network, jest.fn()), { wrapper: env.wrapper, initialProps: { network: dead } });
    const commit = (): void => {
      env.gno.state.transactions[error.hash] = 'committed';
      env.gno.state.sequence = '4';
    };

    return {
      ...env,
      ...hook,
      dead,
      spy,
      held,
      commit,
      holdNext: () => {
        hold = true;
      },
    };
  };

  it.each([
    ['while it is still checking', 1],
    ['after it gave up', PENDING_POLL_ATTEMPTS],
  ])('checks the pending send on the new network %s', async (_label, attempts) => {
    const env = await setupDeadNode();

    for (let attempt = 0; attempt < attempts; attempt++) {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS);
      });
    }

    env.commit();
    expect(env.result.current.canSend).toBe(false);
    await act(async () => {
      env.rerender({ network: env.network });
    });
    await env.poll();

    expect(env.spy).toHaveBeenLastCalledWith(env.account, env.network);
    expect(env.settledToasts()).toEqual([['Your previous transaction was confirmed.', 'success']]);
    expect(env.result.current.canSend).toBe(true);
  });

  it.each<PendingReconciliation>([
    { status: 'none', settled: [] },
    { status: 'replaceable', target: { hashes: ['STALE'], sequence: '1' } as never, settled: [] },
  ])('ignores a late $status result from the previous network', async (late) => {
    const env = await setupDeadNode();

    env.holdNext();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS);
    });
    expect(env.held).toHaveLength(1);
    await act(async () => {
      env.rerender({ network: env.network });
    });
    await act(async () => {
      env.held[0](late);
    });

    expect(env.result.current.canSend).toBe(false);
    expect(env.result.current.replacement).toBeUndefined();
    expect(Object.values(usePendingBroadcastStore.getState().entries)).toMatchObject([{ phase: 'checking', network: { id: env.network.id } }]);

    env.commit();
    await env.poll();
    expect(env.settledToasts()).toEqual([['Your previous transaction was confirmed.', 'success']]);
    expect(env.result.current.canSend).toBe(true);
    expect(env.held).toHaveLength(1);
  });
});

describe('usePendingBroadcast when a broadcast returns after the network changed', () => {
  beforeEach(() => {
    usePendingBroadcastStore.setState({ entries: {} });
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  // The app's selected network is the default one; the send was prepared on another on the same chain.
  const setupSwitch = async () => {
    const env = await setup();
    const old: Network = { ...env.network, id: 'custom:old', rpcUrl: 'https://old.example', isCustom: true };
    const service = env.container.transactionService;
    const reconcile = service.reconcilePending.bind(service);
    const spy = jest.spyOn(service, 'reconcilePending').mockImplementation((account, network) =>
      (network.id === old.id ? Promise.resolve({ status: 'pending', settled: [] }) : reconcile(account, network)));
    const mount = async (network: Network) => renderHook((props: { network: Network }) => usePendingBroadcast(env.account, props.network, jest.fn()), { wrapper: env.wrapper, initialProps: { network } });
    const entries = () => Object.values(usePendingBroadcastStore.getState().entries);
    const usedIds = () => [...new Set(spy.mock.calls.map(([, network]) => network.id))];

    return { ...env, old, spy, mount, entries, usedIds };
  };

  type Env = Awaited<ReturnType<typeof setupSwitch>>;
  type Hook = Awaited<ReturnType<Env['mount']>>;
  type Held = Awaited<ReturnType<Env['sendHeld']>>;

  it.each([
    ['times out', async (hook: Hook, held: Held, env: Env) => {
      const error = await held.fail();

      await act(async () => {
        hook.result.current.track(error, env.account, env.old);
      });
    }],
    ['is accepted', async (hook: Hook, held: Held, env: Env) => {
      const result = await held.succeed();

      await act(async () => {
        hook.result.current.trackSubmitted(result, env.account, env.old);
      });
    }],
  ])('keeps polling the new network when the original broadcast %s', async (_label, land) => {
    const env = await setupSwitch();
    const hook = await env.mount(env.old);
    const held = await env.sendHeld((hash, account) => hook.result.current.claim(hash, account, env.old));

    await act(async () => {
      hook.rerender({ network: env.network });
    });
    await land(hook, held, env);
    await env.poll();

    expect(env.usedIds()).toEqual([env.network.id]);
    env.gno.state.transactions[held.hash] = 'committed';
    env.gno.state.sequence = '4';
    await env.poll();
    expect(hook.result.current.canSend).toBe(true);
  });

  it('uses the selected network when the switch happened before anything was journaled', async () => {
    const env = await setupSwitch();
    const hook = await env.mount(env.old);

    await act(async () => {
      hook.rerender({ network: env.network });
    });
    expect(env.entries()).toEqual([]);
    const error = await env.sendUnknown();

    await act(async () => {
      hook.result.current.track(error, env.account, env.old);
    });
    await env.poll();

    expect(env.usedIds()).toEqual([env.network.id]);
  });

  it('does not move the entry of a newer screen back when a closed screen gets its result', async () => {
    const env = await setupSwitch();
    const closed = await env.mount(env.old);
    const late = closed.result.current;
    const held = await env.sendHeld((hash, account) => late.claim(hash, account, env.old));

    await act(async () => {
      closed.unmount();
    });
    const current = await env.mount(env.network);
    const error = await held.fail();

    await act(async () => {
      late.track(error, env.account, env.old);
    });
    await env.poll();

    expect(env.entries()).toMatchObject([{ network: { id: env.network.id } }]);
    expect(env.usedIds()).toEqual([env.network.id]);
    env.gno.state.transactions[held.hash] = 'committed';
    env.gno.state.sequence = '4';
    await env.poll();
    expect(env.records()).toEqual([]);
    expect(current.result.current.canSend).toBe(true);
  });

  it('keeps the sent network when the selected one is on another chain', async () => {
    const env = await setupSwitch();
    const hook = await env.mount(env.old);
    const error = await env.sendUnknown();

    env.container.networkService.selectNetwork('onyx-1');
    await act(async () => {
      hook.result.current.track(error, env.account, env.old);
    });
    await env.poll();

    expect(env.usedIds()).toEqual([env.old.id]);
  });
});
