import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import React, { PropsWithChildren } from 'react';
import { AppState, AppStateStatus } from 'react-native';

import { APP_CONFIG } from '../../../src/config/app';
import { AppContainer } from '../../../src/di/container';
import { ContainerProvider } from '../../../src/di/container-provider';
import { DappMethod, DappRequest } from '../../../src/domain/dapp';
import { useDappRequestFlow } from '../../../src/hooks/use-dapp-request-flow';
import { BUILT_IN_NETWORKS } from '../../../src/resources';

const network = BUILT_IN_NETWORKS[0];
const context = { network, account: { id: 'acc', name: 'Account 1' }, address: 'g1abc', requiresNetworkSwitch: false };
const prepared = {
  draft: { fee: { gasFee: '1500000ugnot', gasWanted: '1' } },
  summaries: [{ title: 'Deploy', rows: [], code: [{ name: 'a.gno', body: 'package a' }] }],
};
const config = APP_CONFIG as { dappApproveDelayMs: number };

const request = (method: DappRequest['method'], requestId = 'req'): DappRequest => ({ method, requestId } as unknown as DappRequest);

const createDapp = () => ({
  resolveContext: jest.fn(() => context),
  prepareTransaction: jest.fn().mockResolvedValue(prepared),
  checkFunds: jest.fn().mockResolvedValue(undefined),
  approveConnect: jest.fn(() => 'cb://connect'),
  approveTransaction: jest.fn().mockResolvedValue('cb://tx'),
  isProcessed: jest.fn(() => false),
});

const setup = async (dapp: ReturnType<typeof createDapp>, first: DappRequest) => {
  const container = { dappService: dapp } as unknown as AppContainer;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <ContainerProvider container={container}><QueryClientProvider client={client}>{children}</QueryClientProvider></ContainerProvider>
  );
  const hook = await renderHook(({ active }: { active: DappRequest }) => useDappRequestFlow(active, { allowCrossNetwork: false }), { wrapper, initialProps: { active: first } });

  return { ...hook, client };
};

const advance = (ms: number) => act(async () => {
  await jest.advanceTimersByTimeAsync(ms);
});

describe('useDappRequestFlow approval delay', () => {
  let listeners: ((state: AppStateStatus) => void)[] = [];
  const appState = (state: AppStateStatus) => act(async () => listeners.forEach(listener => listener(state)));

  beforeEach(() => {
    jest.useFakeTimers();
    config.dappApproveDelayMs = 1000;
    listeners = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
      listeners.push(listener as (state: AppStateStatus) => void);
      return {
        remove: (): void => {
          listeners = listeners.filter(item => item !== listener);
        },
      } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
  });

  afterEach(() => {
    config.dappApproveDelayMs = 0;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('holds both the button and the approve function until the content has been up for a second', async () => {
    const dapp = createDapp();
    const { result } = await setup(dapp, request(DappMethod.CONNECT));

    await advance(999);
    expect(result.current.canApprove).toBe(false);
    await act(async () => {
      await expect(result.current.approve()).rejects.toThrow('Review the request before approving it.');
    });
    expect(dapp.approveConnect).not.toHaveBeenCalled();
    // The refusal is not an approval failure to show or to answer the dApp with.
    expect(result.current.error).toBeUndefined();

    await advance(1);
    expect(result.current.canApprove).toBe(true);
    await act(async () => {
      await expect(result.current.approve()).resolves.toBe('cb://connect');
    });
  });

  it('counts from when the prepared transaction is shown', async () => {
    const dapp = createDapp();
    let show: (value: unknown) => void = () => undefined;

    dapp.prepareTransaction.mockReturnValue(new Promise((resolve) => {
      show = resolve;
    }));
    const { result } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST));

    await advance(5000);
    await act(async () => show({ ...prepared, summaries: [] }));
    await advance(999);
    expect(result.current.canApprove).toBe(false);
    await advance(1);
    expect(result.current.canApprove).toBe(true);
  });

  it('starts again when other content replaces the reviewed one', async () => {
    const { result, rerender } = await setup(createDapp(), request(DappMethod.CONNECT, 'first'));

    await advance(1000);
    expect(result.current.canApprove).toBe(true);
    const stale = result.current.approve;

    await rerender({ active: request(DappMethod.CONNECT, 'second') });
    expect(result.current.canApprove).toBe(false);
    await act(async () => {
      await expect(stale()).rejects.toThrow('Review the request');
    });
    await advance(1000);
    expect(result.current.canApprove).toBe(true);
  });

  it('starts again when the app returns to the foreground', async () => {
    const { result } = await setup(createDapp(), request(DappMethod.CONNECT));

    await advance(1000);
    await appState('background');
    await appState('active');

    expect(result.current.canApprove).toBe(false);
    await advance(999);
    expect(result.current.canApprove).toBe(false);
    await advance(1);
    expect(result.current.canApprove).toBe(true);
  });

  it('does not start again for reading code or a balance check', async () => {
    const dapp = createDapp();
    const { result, client } = await setup(dapp, request(DappMethod.SIGN_AND_BROADCAST));

    await advance(1000);
    expect(result.current.codeReviewPending).toBe(true);
    await act(async () => result.current.toggleCode('0:0'));
    expect(result.current.canApprove).toBe(true);

    await act(async () => {
      await client.invalidateQueries({ predicate: query => query.queryKey.at(-1) === 'funds' });
    });
    expect(dapp.checkFunds).toHaveBeenCalledTimes(2);
    expect(result.current.canApprove).toBe(true);
  });

  it('lets an authorization that leaves the app finish the approval it started', async () => {
    const dapp = createDapp();
    const { result } = await setup(dapp, request(DappMethod.CONNECT));

    await advance(1000);
    await act(async () => {
      await expect(result.current.approve(async (run) => {
        listeners.forEach(listener => listener('background'));
        listeners.forEach(listener => listener('active'));
        return run();
      })).resolves.toBe('cb://connect');
    });
  });

  it('refuses when the content changed while the authorization was up', async () => {
    const dapp = createDapp();
    const { result, rerender } = await setup(dapp, request(DappMethod.CONNECT, 'first'));
    let authorize: () => void = () => undefined;

    await advance(1000);
    const approval = result.current.approve(run => new Promise<void>((resolve) => {
      authorize = resolve;
    }).then(run));
    const refused = expect(approval).rejects.toThrow('Review the request');

    await rerender({ active: request(DappMethod.CONNECT, 'second') });
    await act(async () => authorize());
    await refused;
    expect(dapp.approveConnect).not.toHaveBeenCalled();
  });

  it('leaves no timer behind', async () => {
    const { unmount } = await setup(createDapp(), request(DappMethod.CONNECT));
    const clear = jest.spyOn(globalThis, 'clearTimeout');

    await unmount();

    expect(clear).toHaveBeenCalled();
    expect(listeners).toHaveLength(0);
  });
});
