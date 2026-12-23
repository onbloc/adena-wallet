import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import React, { PropsWithChildren } from 'react';
import { AppState, AppStateStatus } from 'react-native';

import { AppError, AppErrorCode, TransactionPendingError } from '../../../src/core/errors';
import { AppContainer } from '../../../src/di/container';
import { ContainerProvider } from '../../../src/di/container-provider';
import { DappMethod, DappRequest } from '../../../src/domain/dapp';
import { tokenPriceKey } from '../../../src/domain/token';
import { DappRequestFlowOptions, useDappRequestFlow } from '../../../src/hooks/use-dapp-request-flow';
import { BUILT_IN_NETWORKS, getNativeTokenFor } from '../../../src/resources';

// A blocked namespace, so the malicious path is reachable with the shipped (empty) block list.
jest.mock('../../../src/config/realm-policy', () => ({
  REALM_POLICY: { verified: { namespaces: ['gnoswap'], paths: [] }, blocked: { namespaces: ['evil'], paths: [] }, networkIds: ['gnoland-1'] },
}));

jest.mock('../../../src/config/origin-policy', () => ({ ORIGIN_POLICY: { verified: ['gnoswap.io'], blocked: ['evil.example'] } }));

const network = BUILT_IN_NETWORKS[0];
const context = { network, account: { id: 'acc', name: 'Account 1' }, address: 'g1abc', requiresNetworkSwitch: false };
const prepared = { draft: { fee: { gasFee: '1500000ugnot', gasWanted: '1' } }, summaries: [{ title: 'Call', rows: [] }] };

const request = (method: DappRequest['method'], requestId = 'req'): DappRequest => ({ method, requestId } as unknown as DappRequest);

const createDapp = () => ({
  resolveContext: jest.fn(() => context),
  prepareTransaction: jest.fn().mockResolvedValue(prepared),
  checkFunds: jest.fn().mockResolvedValue(undefined),
  approveConnect: jest.fn(() => 'cb://connect'),
  approveTransaction: jest.fn().mockResolvedValue('cb://tx'),
  approveSignArbitrary: jest.fn().mockResolvedValue('cb://signed'),
  reject: jest.fn(() => 'cb://reject'),
  fail: jest.fn(() => 'cb://fail'),
  isProcessed: jest.fn(() => false),
});

// Keeps the preparation pending until the returned function runs, so the in-flight state can be asserted.
const holdPreparation = (dapp: ReturnType<typeof createDapp>, value: unknown): (() => Promise<void>) => {
  let resolve: (result: unknown) => void = () => undefined;

  dapp.prepareTransaction.mockReturnValue(new Promise((done) => {
    resolve = done;
  }));
  return () => act(async () => resolve(value));
};

const setup = async (
  dapp: ReturnType<typeof createDapp>,
  req: DappRequest | null,
  options: DappRequestFlowOptions = { allowCrossNetwork: false },
  services: Partial<Record<'tokenService' | 'priceService', unknown>> = {},
) => {
  const container = { dappService: dapp, ...services } as unknown as AppContainer;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <ContainerProvider container={container}><QueryClientProvider client={client}>{children}</QueryClientProvider></ContainerProvider>
  );
  const hook = await renderHook(() => useDappRequestFlow(req, options), { wrapper });

  return { ...hook, client };
};

describe('useDappRequestFlow', () => {
  it('is empty without a request', async () => {
    const dapp = createDapp();
    const { result } = await setup(dapp, null);

    expect(result.current).toMatchObject({ title: '', approveLabel: '', isTransaction: false, canApprove: false, loading: false, messages: [], feeLabel: undefined });
    expect(result.current.rejectionUrl()).toBeNull();
    await act(async () => {
      await expect(result.current.approve()).rejects.toThrow('Request is not ready');
    });
    expect(result.current.error).toBe('Request is not ready');
    expect(dapp.resolveContext).not.toHaveBeenCalled();
  });

  it('approves and rejects a connect request', async () => {
    const dapp = createDapp();
    const { result } = await setup(dapp, request(DappMethod.CONNECT));

    expect(result.current).toMatchObject({ title: 'Connect request', approveLabel: 'Connect', canApprove: true, isTransaction: false });
    expect(dapp.prepareTransaction).not.toHaveBeenCalled();
    await act(async () => {
      await expect(result.current.approve()).resolves.toBe('cb://connect');
    });
    expect(result.current.rejectionUrl()).toBe('cb://reject');
  });

  it('answers a resolution failure with its original error', async () => {
    const dapp = createDapp();
    const cause = new AppError(AppErrorCode.INVALID_REQUEST, 'Not connected');

    dapp.resolveContext.mockImplementation(() => {
      throw cause;
    });
    const { result } = await setup(dapp, request(DappMethod.SIGN_TRANSACTION));

    expect(result.current).toMatchObject({ error: 'Not connected', canApprove: false, title: 'Signature request', approveLabel: 'Sign' });
    expect(result.current.rejectionUrl()).toBe('cb://fail');
    expect(dapp.fail).toHaveBeenCalledWith(expect.anything(), cause);
  });

  it('wraps a thrown non-error for the failure response', async () => {
    const dapp = createDapp();

    dapp.resolveContext.mockImplementation(() => {
      throw undefined;
    });
    const { result } = await setup(dapp, request(DappMethod.CONNECT));

    result.current.rejectionUrl();
    expect(dapp.fail).toHaveBeenCalledWith(expect.anything(), new Error('Something went wrong. Try again.'));
  });

  it('requires a network switch unless cross-network signing is allowed', async () => {
    const dapp = createDapp();

    dapp.resolveContext.mockReturnValue({ ...context, requiresNetworkSwitch: true });
    const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST));

    expect(result.current).toMatchObject({ needsSwitch: true, canApprove: false, loading: false });
    expect(dapp.prepareTransaction).not.toHaveBeenCalled();

    const cross = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST, 'cross'), { allowCrossNetwork: true });

    expect(cross.result.current.needsSwitch).toBe(false);
    await waitFor(() => expect(cross.result.current.canApprove).toBe(true));
  });

  it('warns about an unprotected answer link without blocking approval, and passes the reviewed context to signing', async () => {
    const dapp = createDapp();
    const warned = { ...context, unprotectedCallback: 'exampleapp://cb' };

    dapp.resolveContext.mockReturnValue(warned);
    const { result } = await setup(dapp, request(DappMethod.SIGN_TRANSACTION));

    expect(result.current.callbackWarning).toMatch(/another installed app could also open/);
    await waitFor(() => expect(result.current.canApprove).toBe(true));
    await act(async () => {
      await result.current.approve();
    });
    expect(dapp.approveTransaction).toHaveBeenCalledWith(expect.anything(), warned, expect.objectContaining({ draft: prepared.draft }));

    const plain = await setup(createDapp(), request(DappMethod.SIGN_TRANSACTION, 'plain'));

    expect(plain.result.current.callbackWarning).toBeUndefined();
  });

  it('prepares, authorizes, signs and releases a transaction', async () => {
    const dapp = createDapp();
    const authorize = jest.fn().mockResolvedValue(undefined);
    const release = jest.fn();
    const finishPreparation = holdPreparation(dapp, prepared);
    const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST), { allowCrossNetwork: false, authorize, release });

    expect(result.current).toMatchObject({ title: 'Transaction request', approveLabel: 'Confirm', loading: true, canApprove: false });
    await finishPreparation();
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toMatchObject({ canApprove: true, messages: prepared.summaries, feeLabel: `1.5 ${network.feeToken.symbol}` });
    await act(async () => {
      await expect(result.current.approve()).resolves.toBe('cb://tx');
    });
    expect(authorize).toHaveBeenCalled();
    expect(release).toHaveBeenCalled();
    expect(dapp.approveTransaction).toHaveBeenCalledWith(expect.anything(), context, expect.objectContaining({ draft: prepared.draft }));
  });

  it('releases even when signing fails and resets the approval error', async () => {
    const dapp = createDapp();
    const release = jest.fn();

    dapp.approveTransaction.mockRejectedValue(new Error('broadcast failed'));
    const { result } = await setup(dapp, request(DappMethod.SIGN_TRANSACTION), { allowCrossNetwork: false, release });

    await waitFor(() => expect(result.current.canApprove).toBe(true));
    await act(async () => {
      await expect(result.current.approve()).rejects.toThrow('broadcast failed');
    });
    expect(release).toHaveBeenCalled();
    expect(result.current.error).toBe('broadcast failed');
    await act(async () => result.current.resetApproval());
    await waitFor(() => expect(result.current.error).toBeUndefined());
  });

  it('locks approval after a failure whose outcome was recorded, but not after one that sent nothing', async () => {
    const dapp = createDapp();

    dapp.approveTransaction.mockRejectedValue(new Error('rejected by the chain'));
    const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST), { allowCrossNetwork: false });

    await waitFor(() => expect(result.current.canApprove).toBe(true));
    await act(async () => {
      await expect(result.current.approve()).rejects.toThrow('rejected by the chain');
    });
    expect(result.current.canApprove).toBe(true);

    dapp.isProcessed.mockReturnValue(true);
    await act(async () => {
      await expect(result.current.approve()).rejects.toThrow('rejected by the chain');
    });
    expect(result.current.canApprove).toBe(false);
  });

  it('aborts when authorization throws, without signing', async () => {
    const dapp = createDapp();
    const authorize = jest.fn().mockRejectedValue(new Error('Biometrics cancelled'));
    const release = jest.fn();
    const { result } = await setup(dapp, request(DappMethod.SIGN_TRANSACTION), { allowCrossNetwork: false, authorize, release });

    await waitFor(() => expect(result.current.canApprove).toBe(true));
    await act(async () => {
      await expect(result.current.approve()).rejects.toThrow('Biometrics cancelled');
    });
    expect(dapp.approveTransaction).not.toHaveBeenCalled();
    // authorize may have opened the session before failing, so it is released too.
    expect(release).toHaveBeenCalled();
  });

  it('refuses to sign before the transaction is prepared', async () => {
    const dapp = createDapp();

    dapp.prepareTransaction.mockReturnValue(new Promise(() => undefined));
    const { result } = await setup(dapp, request(DappMethod.SIGN_TRANSACTION));

    await act(async () => {
      await expect(result.current.approve()).rejects.toThrow('Transaction is not ready');
    });
  });

  it('shows preparation errors and hides an unparsable fee', async () => {
    const dapp = createDapp();

    dapp.prepareTransaction.mockRejectedValue(new Error('simulation failed'));
    const { result } = await setup(dapp, request(DappMethod.SIGN_TRANSACTION));

    await waitFor(() => expect(result.current.error).toBe('simulation failed'));
    expect(result.current.canApprove).toBe(false);

    const odd = createDapp();

    odd.prepareTransaction.mockResolvedValue({ ...prepared, draft: { fee: { gasFee: 'n/a' } } });
    const other = await setup(odd, request(DappMethod.SIGN_TRANSACTION, 'odd'));

    await waitFor(() => expect(other.result.current.canApprove).toBe(true));
    expect(other.result.current.feeLabel).toBeUndefined();
  });

  it('never prepares a connect request even if the query is forced', async () => {
    const dapp = createDapp();
    const { client } = await setup(dapp, request(DappMethod.CONNECT));
    const query = client.getQueryCache().findAll()[0];

    await expect(query.fetch()).rejects.toThrow('Nothing to prepare');
  });
  it('authorizes a connect before answering and releases afterwards', async () => {
    const dapp = createDapp();
    const authorize = jest.fn().mockRejectedValueOnce(new AppError(AppErrorCode.INVALID_PASSWORD, 'Wrong password')).mockResolvedValue(undefined);
    const release = jest.fn();
    const { result } = await setup(dapp, request(DappMethod.CONNECT), { allowCrossNetwork: true, authorize, release });

    await act(async () => {
      await expect(result.current.approve()).rejects.toThrow('Wrong password');
    });
    expect(dapp.approveConnect).not.toHaveBeenCalled();
    await act(async () => {
      await expect(result.current.approve()).resolves.toBe('cb://connect');
    });
    expect(release).toHaveBeenCalledTimes(2);
  });

  it('keeps Approve disabled until every code file was opened', async () => {
    const dapp = createDapp();
    const code = [{ name: 'a.gno', body: 'package main' }, { name: 'b.gno', body: 'func main() {}' }];

    dapp.prepareTransaction.mockResolvedValue({ ...prepared, summaries: [{ title: 'Run', details: [], code }] });
    const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST));

    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    expect(result.current).toMatchObject({ codeReviewPending: true, canApprove: false, expandedCode: [] });
    await act(async () => result.current.toggleCode('0:0'));
    expect(result.current).toMatchObject({ codeReviewPending: true, expandedCode: ['0:0'] });
    await act(async () => result.current.toggleCode('0:0'));
    await act(async () => result.current.toggleCode('0:1'));
    // A file stays reviewed after it is collapsed again.
    expect(result.current).toMatchObject({ codeReviewPending: false, canApprove: true, expandedCode: ['0:1'] });
  });

  it('asks to review the code again for another request with the same id', async () => {
    const dapp = createDapp();
    const code = [{ name: 'a.gno', body: 'package main' }];

    dapp.prepareTransaction.mockResolvedValue({ ...prepared, summaries: [{ title: 'Run', details: [], code }] });
    const container = { dappService: dapp } as unknown as AppContainer;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const wrapper = ({ children }: PropsWithChildren) => (
      <ContainerProvider container={container}><QueryClientProvider client={client}>{children}</QueryClientProvider></ContainerProvider>
    );
    const relayed = (topic: string): DappRequest => ({ ...request(DappMethod.SIGN_AND_BROADCAST, '1'), callbackUrl: `adena://relay/${topic}` });
    const { result, rerender } = await renderHook(
      ({ req }: { req: DappRequest }) => useDappRequestFlow(req, { allowCrossNetwork: false }),
      { wrapper, initialProps: { req: relayed('a'.repeat(64)) } },
    );

    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    await act(async () => result.current.toggleCode('0:0'));
    expect(result.current.codeReviewPending).toBe(false);

    await rerender({ req: relayed('b'.repeat(64)) });
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    expect(result.current).toMatchObject({ codeReviewPending: true, canApprove: false, expandedCode: [] });
  });

  it.each([
    [{ storageDeposit: '2500000' }, '2.5 GNOT'],
    [{ storageDepositUnknown: true }, 'Not estimated'],
    [{ storageDeposit: '0' }, undefined],
    [{}, undefined],
  ])('labels the storage deposit of %p as %p', async (deposit, label) => {
    const dapp = createDapp();

    dapp.prepareTransaction.mockResolvedValue({ ...prepared, ...deposit });
    const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.storageDeposit).toBe(label);
  });

  it('approves with the storage deposit that was reviewed', async () => {
    const dapp = createDapp();

    dapp.prepareTransaction.mockResolvedValue({ ...prepared, storageDeposit: '2500000' });
    const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST));

    await waitFor(() => expect(result.current.canApprove).toBe(true));
    await act(async () => {
      await result.current.approve();
    });
    expect(dapp.approveTransaction).toHaveBeenCalledWith(expect.anything(), context, expect.objectContaining({ draft: prepared.draft, storageDeposit: '2500000' }));
  });

  describe('funds', () => {
    let appStateListener: (state: AppStateStatus) => void = () => undefined;
    const insufficient = new AppError(AppErrorCode.INSUFFICIENT_BALANCE, 'Insufficient GNOT for the network fee and storage deposit');

    beforeEach(() => {
      const listeners: ((state: AppStateStatus) => void)[] = [];

      appStateListener = state => listeners.forEach(listener => listener(state));
      jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
        listeners.push(listener as (state: AppStateStatus) => void);
        return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
      });
    });

    afterEach(() => jest.restoreAllMocks());

    it('blocks a request the balance cannot cover and answers the dApp with that reason', async () => {
      const dapp = createDapp();

      dapp.checkFunds.mockRejectedValue(insufficient);
      const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST));

      await waitFor(() => expect(result.current.error).toBe('Insufficient GNOT for the network fee and storage deposit'));
      expect(result.current.canApprove).toBe(false);
      expect(dapp.checkFunds).toHaveBeenCalledWith(expect.objectContaining({ draft: prepared.draft }), context);
      expect(result.current.rejectionUrl()).toBe('cb://fail');
      expect(dapp.fail).toHaveBeenCalledWith(expect.anything(), insufficient);
      expect(dapp.reject).not.toHaveBeenCalled();
    });

    it('checks again when the app returns to the foreground, without preparing again', async () => {
      const dapp = createDapp();

      dapp.checkFunds.mockRejectedValueOnce(insufficient);
      const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST));

      await waitFor(() => expect(result.current.error).toBeDefined());
      await act(async () => appStateListener('background'));
      expect(dapp.checkFunds).toHaveBeenCalledTimes(1);
      await act(async () => appStateListener('active'));

      await waitFor(() => expect(result.current.canApprove).toBe(true));
      expect(result.current.error).toBeUndefined();
      expect(dapp.checkFunds).toHaveBeenCalledTimes(2);
      expect(dapp.prepareTransaction).toHaveBeenCalledTimes(1);
      expect(result.current.rejectionUrl()).toBe('cb://reject');
    });

    it('keeps a confirmed shortfall when a later refresh cannot read the balance', async () => {
      const dapp = createDapp();

      dapp.checkFunds.mockRejectedValueOnce(insufficient).mockRejectedValueOnce(new AppError(AppErrorCode.NETWORK_ERROR, 'rpc down'));
      const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST));

      await waitFor(() => expect(result.current.error).toBe(insufficient.message));
      await act(async () => appStateListener('active'));
      await waitFor(() => expect(dapp.checkFunds).toHaveBeenCalledTimes(2));
      await act(async () => appStateListener('background'));

      expect(result.current.canApprove).toBe(false);
      expect(result.current.error).toBe(insufficient.message);
      expect(result.current.rejectionUrl()).toBe('cb://fail');
      expect(dapp.fail).toHaveBeenCalledWith(expect.anything(), insufficient);
      expect(dapp.reject).not.toHaveBeenCalled();

      // A successful read is what clears it.
      await act(async () => appStateListener('active'));
      await waitFor(() => expect(result.current.canApprove).toBe(true));
      expect(result.current.rejectionUrl()).toBe('cb://reject');
    });

    it('does not block on a balance it could not read; approval checks it again', async () => {
      const dapp = createDapp();

      dapp.checkFunds.mockRejectedValue(new AppError(AppErrorCode.NETWORK_ERROR, 'rpc down'));
      const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST));

      await waitFor(() => expect(dapp.checkFunds).toHaveBeenCalled());
      await waitFor(() => expect(result.current.canApprove).toBe(true));
      expect(result.current.error).toBeUndefined();
    });

    it('never checks funds for a connect request', async () => {
      const dapp = createDapp();
      const { result } = await setup(dapp, request(DappMethod.CONNECT));

      await act(async () => appStateListener('active'));
      expect(result.current.canApprove).toBe(true);
      expect(dapp.checkFunds).not.toHaveBeenCalled();
    });
  });

  describe('fee warnings', () => {
    const OVER = 'This network fee is over 1 GNOT. Make sure you expect this charge.';
    const FAILED = 'The network fee could not be estimated. This transaction may fail.';
    const ABOVE = 'The app set a fee more than 3x the estimated 0.1 GNOT. Approve only if you expect it.';
    const estimatedFee = { gasWanted: '1', gasFee: '100000ugnot' };

    const warningsFor = async (gasFee: string, extra: object = {}) => {
      const dapp = createDapp();

      dapp.prepareTransaction.mockResolvedValue({ ...prepared, draft: { fee: { gasFee, gasWanted: '1' } }, ...extra });
      const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST));

      await waitFor(() => expect(result.current.feeLabel).toBeDefined());
      expect(result.current.canApprove).toBe(true);
      return result.current.feeWarnings.map(warning => warning.description);
    };

    it.each<[string, object, string[]]>([
      ['1000001ugnot', {}, [OVER]],
      ['1000001ugnot', { estimatedFee }, [ABOVE, OVER]],
      ['1000000ugnot', {}, []],
      ['5000000uatom', {}, []],
      ['500000ugnot', { estimatedFee }, [ABOVE]],
      ['500000ugnot', { estimateFailed: true }, [FAILED]],
      ['2000000ugnot', { estimatedFee, estimateFailed: true }, [ABOVE, OVER, FAILED]],
    ])('for a fee of %s with %p', async (gasFee, extra, expected) => {
      expect(await warningsFor(gasFee, extra)).toEqual(expected);
    });
  });

  it('never reuses a draft prepared for another request with the same id', async () => {
    const dapp = createDapp();
    const first = { draft: { fee: { gasFee: '1ugnot', gasWanted: '1' } }, summaries: [{ title: 'M1', rows: [] }] };
    const second = { draft: { fee: { gasFee: '2ugnot', gasWanted: '1' } }, summaries: [{ title: 'M2', rows: [] }] };
    const container = { dappService: dapp } as unknown as AppContainer;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const wrapper = ({ children }: PropsWithChildren) => (
      <ContainerProvider container={container}><QueryClientProvider client={client}>{children}</QueryClientProvider></ContainerProvider>
    );
    const fromA = { method: DappMethod.SIGN_AND_BROADCAST, requestId: '1', callbackOrigin: 'https://a.example', messages: ['M1'] } as unknown as DappRequest;
    const fromB = { method: DappMethod.SIGN_AND_BROADCAST, requestId: '1', callbackOrigin: 'https://b.example', messages: ['M2'] } as unknown as DappRequest;

    dapp.prepareTransaction.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const a = await renderHook(() => useDappRequestFlow(fromA, { allowCrossNetwork: false }), { wrapper });

    await waitFor(() => expect(a.result.current.canApprove).toBe(true));
    await a.unmount();
    expect(client.getQueryCache().findAll({ queryKey: ['adena', 'dapp-request'] })).toHaveLength(0);

    const b = await renderHook(() => useDappRequestFlow(fromB, { allowCrossNetwork: false }), { wrapper });

    await waitFor(() => expect(b.result.current.messages).toEqual(second.summaries));
    await act(async () => {
      await b.result.current.approve();
    });
    expect(dapp.approveTransaction).toHaveBeenLastCalledWith(fromB, context, expect.objectContaining({ draft: second.draft }));
  });

  it('answers a failed approval with its error and a skipped one with a rejection', async () => {
    const dapp = createDapp();
    const pending = new TransactionPendingError('HASH');
    const authorize = jest.fn().mockRejectedValueOnce(new AppError(AppErrorCode.INVALID_PASSWORD, 'Wrong password')).mockResolvedValue(undefined);

    dapp.approveTransaction.mockRejectedValue(pending);
    const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST), { allowCrossNetwork: false, authorize });

    await waitFor(() => expect(result.current.canApprove).toBe(true));
    await act(async () => {
      await expect(result.current.approve()).rejects.toThrow('Wrong password');
    });
    expect(result.current.rejectionUrl()).toBe('cb://reject');
    await act(async () => {
      await expect(result.current.approve()).rejects.toBe(pending);
    });
    // The outcome is unknown, so approving again is not offered.
    expect(result.current.canApprove).toBe(false);
    expect(result.current.rejectionUrl()).toBe('cb://fail');
    expect(dapp.fail).toHaveBeenLastCalledWith(expect.anything(), pending);
  });

  it('marks connect requests unverified and classifies transactions once prepared', async () => {
    const connectFlow = await setup(createDapp(), request(DappMethod.CONNECT));

    expect(connectFlow.result.current.risk).toEqual({ level: 'unverified', subject: 'app' });

    const dapp = createDapp();
    const finishPreparation = holdPreparation(dapp, { ...prepared, summaries: [{ title: 'Call', details: [], kind: 'call', packagePath: 'gno.land/r/gnoswap/v1/router' }] });
    const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST));

    expect(result.current.risk).toBeUndefined();
    await finishPreparation();
    await waitFor(() => expect(result.current.risk).toEqual({ level: 'verified', subject: 'contract' }));
    expect(result.current.canApprove).toBe(true);
  });

  it('classifies a connect by its site', async () => {
    const at = (origin: string, callbackUrl?: string): DappRequest =>
      ({ method: DappMethod.CONNECT, requestId: 'req', callbackOrigin: origin, callbackUrl } as unknown as DappRequest);
    const verified = await setup(createDapp(), at('https://app.gnoswap.io', 'https://app.gnoswap.io/cb'));
    const claimed = await setup(createDapp(), at('https://app.gnoswap.io', 'adena://relay/abc'));
    const blocked = await setup(createDapp(), at('https://evil.example', 'https://evil.example/cb'));

    expect(verified.result.current).toMatchObject({ risk: { level: 'verified', subject: 'app' }, originVerified: true });
    expect(claimed.result.current).toMatchObject({ risk: { level: 'unverified', subject: 'app' }, originVerified: false });
    expect(blocked.result.current).toMatchObject({ risk: { level: 'malicious', subject: 'app' }, canApprove: false });
  });

  it('never marks a transaction site verified, even from a listed callback', async () => {
    const at = (method: DappMethod): DappRequest =>
      ({ ...request(method), callbackOrigin: 'https://app.gnoswap.io', callbackUrl: 'https://app.gnoswap.io/cb' } as DappRequest);

    for (const method of [DappMethod.SIGN_TRANSACTION, DappMethod.SIGN_AND_BROADCAST]) {
      const dapp = createDapp();

      dapp.prepareTransaction.mockResolvedValue({ ...prepared, summaries: [{ title: 'Call', details: [], kind: 'call', packagePath: 'gno.land/r/gnoswap/v1/router' }] });
      const { result } = await setup(dapp, at(method));

      expect(result.current.originVerified).toBe(false);
      // The realm policy still decides the transaction's own risk.
      await waitFor(() => expect(result.current.risk).toEqual({ level: 'verified', subject: 'contract' }));
      expect(result.current.originVerified).toBe(false);
    }
  });

  it('flags any request from a blocked site before it is prepared', async () => {
    const dapp = createDapp();
    const { result } = await setup(dapp, { ...request(DappMethod.SIGN_AND_BROADCAST), callbackOrigin: 'https://app.evil.example' } as DappRequest);

    expect(result.current.risk).toEqual({ level: 'malicious', subject: 'app' });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.risk).toEqual({ level: 'malicious', subject: 'app' });
  });

  it('reviews and signs a message without preparing a transaction', async () => {
    const dapp = createDapp();
    const authorize = jest.fn().mockResolvedValue(undefined);
    const sign = {
      method: DappMethod.SIGN_ARBITRARY,
      requestId: 'req',
      callbackOrigin: 'https://app.example.com',
      dapp: { name: 'Example' },
      signer: 'g1abc',
      data: 'Sign in',
      purpose: 'auth/SignIn',
    } as unknown as DappRequest;
    const { result } = await setup(dapp, sign, { allowCrossNetwork: false, authorize });

    // The verified host, not the name the app declares.
    expect(result.current).toMatchObject({
      title: 'Request from app.example.com',
      approveLabel: 'Sign',
      isTransaction: false,
      canApprove: true,
      signMessage: { message: 'Sign in', purpose: 'auth/SignIn', origin: 'https://app.example.com', siteDeclared: false },
      risk: { level: 'unverified', subject: 'app' },
    });
    await act(async () => {
      await expect(result.current.approve()).resolves.toBe('cb://signed');
    });
    expect(authorize).toHaveBeenCalled();
    expect(dapp.prepareTransaction).not.toHaveBeenCalled();
    expect(dapp.approveSignArbitrary).toHaveBeenCalledWith(sign, context);
  });

  it('does not present the declared site of a relay message as the requester', async () => {
    const sign = {
      method: DappMethod.SIGN_ARBITRARY,
      requestId: 'req',
      callbackUrl: `adena://relay/${'a'.repeat(64)}`,
      callbackOrigin: 'https://app.example.com',
      dapp: { name: 'Example' },
      signer: 'g1abc',
      data: 'Sign in',
      purpose: 'auth/SignIn',
    } as unknown as DappRequest;
    const { result } = await setup(createDapp(), sign, { allowCrossNetwork: false });

    expect(result.current).toMatchObject({
      title: 'Signature request',
      signMessage: { origin: 'adena-relay://app.example.com', siteDeclared: true },
    });
  });

  it('marks plain sends as an unverified app', async () => {
    const dapp = createDapp();

    dapp.prepareTransaction.mockResolvedValue({ ...prepared, summaries: [{ title: 'Transfer', details: [], kind: 'transfer', recipient: 'g1to' }] });
    const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST));

    await waitFor(() => expect(result.current.risk).toEqual({ level: 'unverified', subject: 'app' }));
    expect(result.current.messages[0]).toMatchObject({ recipient: 'g1to' });
  });

  it('does not trust verified realms on a custom network', async () => {
    const dapp = createDapp();

    dapp.resolveContext.mockReturnValue({ ...context, network: { ...network, id: 'custom', isCustom: true } });
    dapp.prepareTransaction.mockResolvedValue({ ...prepared, summaries: [{ title: 'Call', details: [], kind: 'call', packagePath: 'gno.land/r/gnoswap/v1/router' }] });
    const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST));

    await waitFor(() => expect(result.current.risk).toEqual({ level: 'unverified', subject: 'contract' }));
  });

  it('labels the network signed on, or the requested chain id until it resolves', async () => {
    const resolved = await setup(createDapp(), request(DappMethod.CONNECT));

    expect(resolved.result.current.networkLabel).toBe(`${network.chainName} ${network.networkName}`);

    const dapp = createDapp();

    dapp.resolveContext.mockImplementation(() => {
      throw new AppError(AppErrorCode.NETWORK_MISMATCH, 'Network test-9 is not configured in Adena');
    });
    const { result } = await setup(dapp, { ...request(DappMethod.SIGN_AND_BROADCAST), chainId: 'test-9' } as DappRequest);

    expect(result.current.networkLabel).toBe('test-9');
  });

  it('keeps a malicious request blocked until the risk is acknowledged, per request', async () => {
    const dapp = createDapp();

    dapp.prepareTransaction.mockResolvedValue({ ...prepared, summaries: [{ title: 'Call', details: [], kind: 'call', packagePath: 'gno.land/r/evil/drain' }] });
    const container = { dappService: dapp } as unknown as AppContainer;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const wrapper = ({ children }: PropsWithChildren) => (
      <ContainerProvider container={container}><QueryClientProvider client={client}>{children}</QueryClientProvider></ContainerProvider>
    );
    const { result, rerender } = await renderHook(
      ({ req }: { req: DappRequest }) => useDappRequestFlow(req, { allowCrossNetwork: false }),
      { wrapper, initialProps: { req: request(DappMethod.SIGN_AND_BROADCAST, 'evil') } },
    );

    await waitFor(() => expect(result.current.risk).toEqual({ level: 'malicious', subject: 'contract' }));
    expect(result.current).toMatchObject({ riskAcknowledged: false, canApprove: false });

    await act(async () => result.current.acknowledgeRisk(true));
    expect(result.current).toMatchObject({ riskAcknowledged: true, canApprove: true });
    await act(async () => result.current.acknowledgeRisk(false));
    expect(result.current.canApprove).toBe(false);

    await act(async () => result.current.acknowledgeRisk(true));
    await rerender({ req: request(DappMethod.SIGN_AND_BROADCAST, 'evil-2') });
    await waitFor(() => expect(result.current.risk?.level).toBe('malicious'));
    expect(result.current).toMatchObject({ riskAcknowledged: false, canApprove: false });
  });

  it('headlines transfers of known tokens as Sending, with the USD value when priced', async () => {
    const gnot = getNativeTokenFor(network);
    const foo = { ...gnot, id: 'gno.land/r/demo/foo20.FOO', type: 'grc20', isNative: false, denom: undefined, localIcon: undefined, pkgPath: 'gno.land/r/demo/foo20', symbol: 'FOO', decimals: 2, imageUrl: 'https://example.com/foo.png' };
    const tokenService = { getCachedTokenList: jest.fn(() => [gnot, foo]) };
    const priceService = { isSupported: jest.fn(() => true), getPrices: jest.fn().mockResolvedValue({ [tokenPriceKey(gnot.id, gnot.networkId)]: { tokenId: gnot.id, networkId: gnot.networkId, usd: 2, change24h: null } }) };
    const dapp = createDapp();

    dapp.prepareTransaction.mockResolvedValue({
      ...prepared,
      summaries: [
        { title: 'Transfer', details: [], kind: 'transfer', transfer: { amount: '1500000', denom: 'ugnot' } },
        { title: 'Call', details: [], kind: 'call', packagePath: foo.pkgPath, transfer: { amount: '2500', tokenPath: foo.pkgPath } },
        { title: 'Call', details: [], kind: 'call', packagePath: 'gno.land/r/demo/bar20', transfer: { amount: '1', tokenPath: 'gno.land/r/demo/bar20' } },
      ],
    });
    const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST), { allowCrossNetwork: false }, { tokenService, priceService });

    await waitFor(() => expect(result.current.messages[0].sending?.usd).toBe('$3.00'));
    expect(result.current.messages.map(message => message.sending)).toEqual([
      { amount: `1.5 ${gnot.symbol}`, usd: '$3.00', token: { symbol: gnot.symbol, imageUrl: gnot.imageUrl, localIcon: gnot.localIcon } },
      { amount: '25 FOO', token: { symbol: 'FOO', imageUrl: foo.imageUrl, localIcon: undefined } },
      // An unlisted token shows its raw amount and path.
      { amount: '1', tokenPath: 'gno.land/r/demo/bar20' },
    ]);
    expect(tokenService.getCachedTokenList).toHaveBeenCalledWith(context.account, network);
    expect(priceService.getPrices).toHaveBeenCalledWith([gnot, foo], network);
  });

  it('skips token and price lookups when nothing is sent', async () => {
    const tokenService = { getCachedTokenList: jest.fn() };
    const priceService = { isSupported: jest.fn(() => true), getPrices: jest.fn() };
    const { result } = await setup(createDapp(), request(DappMethod.SIGN_AND_BROADCAST), { allowCrossNetwork: false }, { tokenService, priceService });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.messages[0].sending).toBeUndefined();
    expect(tokenService.getCachedTokenList).not.toHaveBeenCalled();
    expect(priceService.getPrices).not.toHaveBeenCalled();
  });
});
