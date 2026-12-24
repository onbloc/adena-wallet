const mocks = vi.hoisted(() => ({
  props: null as null | Record<string, unknown>,
  network: { chainId: 'onyx-1', rpcUrl: 'https://rpc', networkId: 'onyx-1' },
  account: { id: 'a1', type: 'HD_WALLET', getAddress: async (): Promise<string> => 'g1owner' },
  changeNetwork: vi.fn(),
  send: vi.fn(),
  sign: vi.fn(),
  steps: [] as string[],
}));

vi.mock('@components/molecules', () => ({
  ApproveTransaction: (props: Record<string, unknown>): null => {
    mocks.props = props;
    return null;
  },
}));
vi.mock('./loading', () => ({ default: (): string => 'Loading' }));
vi.mock('./result', () => ({
  default: ({ status, errorMessage }: { status: string; errorMessage: string }): string => `${status} ${errorMessage}`,
}));
vi.mock('@hooks/use-app-navigate', () => ({ default: (): unknown => ({ navigate: vi.fn() }) }));
vi.mock('@hooks/use-chain', () => ({ useChain: (): unknown => ({ bech32Prefix: 'g' }) }));
const contexts = vi.hoisted(() => ({ wallet: null as unknown, adena: null as unknown }));
vi.mock('@hooks/use-context', () => ({
  useWalletContext: (): unknown => contexts.wallet,
  useAdenaContext: (): unknown => contexts.adena,
}));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ currentAccount: mocks.account }),
}));
vi.mock('@hooks/use-link', () => ({ default: (): unknown => ({ openScannerLink: vi.fn() }) }));
vi.mock('@hooks/use-network', () => ({ useNetwork: (): unknown => ({ currentNetwork: mocks.network }) }));
const feeCheck = vi.hoisted(() => ({ short: false }));
vi.mock('@hooks/wallet/use-fee-sufficiency', () => ({
  useFeeSufficiency: (): unknown => ({ isErrorNetworkFee: feeCheck.short, isErrorStorageDeposit: false, simulateFeeShortfall: false }),
}));
vi.mock('@hooks/wallet/use-fee-token-price', () => ({ useFeeTokenPrice: vi.fn() }));
const fee = vi.hoisted(() => ({ networkFee: { amount: '1', denom: 'GNOT' }, currentGasFeeRawAmount: 1, currentGasInfo: null }));
vi.mock('@hooks/wallet/use-network-fee', () => ({ useNetworkFee: (): unknown => fee }));

import { encodeParameter } from '@common/utils/client-utils';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router';

import ApproveTransactionMain from '.';

const MESSAGES = [
  { type: '/vm.m_call', value: { caller: 'g1owner', pkg_path: 'gno.land/r/demo/x', func: 'F', args: ['1'], send: '', max_deposit: '' } },
];

describe('Approval of a transaction', () => {
  const listeners = new Set<(message: unknown) => void>();
  const changeParamsOnPage = (): void => act(() => {
    // The screen skips the first update, which only repeats the initial state.
    for (let count = 0; count < 2; count++) {
      listeners.forEach(listener => listener({
        type: 'POPUP_SESSION_UPDATE',
        updateType: 'params',
        data: { sessionId: 's', funcName: 'F', pkgPath: 'gno.land/r/demo/x', allParams: { a: '9' } },
      }));
    }
  });
  const sendMessage = vi.fn(async (): Promise<unknown> => undefined);

  const show = async (messages = 1): Promise<void> => {
    const message = {
      key: 'key-1',
      type: 'DO_CONTRACT',
      protocol: 'https:',
      hostname: 'gno.land',
      data: {
        messages: MESSAGES,
        networkInfo: { chainId: 'onyx-1', rpcUrl: 'https://rpc' },
        signerAccountId: 'a1',
        commit: true,
      },
    };
    const entry = `/approve?key=key-1&hostname=gno.land&protocol=https:&data=${encodeParameter(message)}`;
    render(<MemoryRouter initialEntries={[entry]}><ApproveTransactionMain /></MemoryRouter>);
    await waitFor(() => expect((mocks.props?.transactionMessages as unknown[])?.length).toBe(messages));
  };
  const confirm = (): Promise<void> => act(async () => (mocks.props?.onClickConfirm as () => void)());

  beforeEach(() => {
    window.sessionStorage.clear();
    feeCheck.short = false;
    mocks.props = null;
    mocks.steps = [];
    mocks.network = { chainId: 'onyx-1', rpcUrl: 'https://rpc', networkId: 'onyx-1' };
    mocks.changeNetwork.mockReset();
    sendMessage.mockClear();
    mocks.sign.mockReset().mockImplementation(async () => {
      mocks.steps.push('sign');
      return { signed: {} };
    });
    mocks.send.mockReset().mockImplementation(async () => {
      mocks.steps.push('broadcast');
      return { hash: 'h' };
    });
    const wallet = { accounts: [mocks.account], clone: (): object => ({}) };
    contexts.wallet = {
      wallet,
      gnoProvider: { getBalance: async (): Promise<number> => 1 },
      changeNetwork: mocks.changeNetwork,
    };
    contexts.adena = {
      walletService: { isLocked: async (): Promise<boolean> => false },
      sessionRepository: {},
      transactionService: {
        createDocument: async (): Promise<object> => ({
          msgs: MESSAGES, memo: '', fee: { gas: '1', amount: [{ amount: '1', denom: 'ugnot' }] },
        }),
        createTransaction: mocks.sign,
        createHash: (): string => 'hash',
        sendTransaction: mocks.send,
      },
    };
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        sendMessage,
        onMessage: {
          addListener: (listener: (message: unknown) => void) => listeners.add(listener),
          removeListener: (listener: (message: unknown) => void) => listeners.delete(listener),
        },
      },
    };
    listeners.clear();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('is not signed when the balance does not cover the network fee', async () => {
    feeCheck.short = true;
    await show();
    expect(mocks.props?.isErrorNetworkFee).toBe(true);
    await confirm();
    expect(mocks.steps).toEqual([]);
  });

  it('is signed and sent', async () => {
    await show();
    expect(mocks.props).toMatchObject({ domain: 'gno.land' });
    await confirm();
    expect(mocks.steps).toEqual(['sign', 'broadcast']);
    expect(await screen.findByText(/SUCCESS/)).toBeInTheDocument();
  });

  it('changes to the network of the request', async () => {
    mocks.network = { chainId: 'gnoland-1', rpcUrl: 'https://other', networkId: 'gnoland-1' };
    await show(0);
    expect(mocks.changeNetwork).toHaveBeenCalled();
  });

  it('follows parameters changed on the page', async () => {
    await show();
    changeParamsOnPage();
    expect(mocks.props?.requiresHoldConfirmation).toBe(true);
  });
});
