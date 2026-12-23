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

import { AI_TRANSACTION_SUBMIT } from '@common/ai/ai-transaction-messages';
import { encodeParameter } from '@common/utils/client-utils';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router';

import ApproveTransactionMain from '.';

const MESSAGES = [
  { type: '/vm.m_call', value: { caller: 'g1owner', pkg_path: 'gno.land/r/demo/x', func: 'F', args: ['1'], send: '', max_deposit: '' } },
];

describe('Approval of an AI proposal', () => {
  let accepted: boolean;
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
  const sendMessage = vi.fn(async (message: { type?: string }): Promise<unknown> => {
    if (message.type !== AI_TRANSACTION_SUBMIT) return undefined;
    mocks.steps.push('submit');
    return { accepted };
  });

  const show = async (patch: Record<string, unknown> = {}, protocol = 'adena-ai:', messages = 1): Promise<() => void> => {
    const message = {
      key: 'adena-ai-1',
      type: 'DO_CONTRACT',
      protocol,
      hostname: 'adena',
      data: {
        messages: MESSAGES,
        networkInfo: { chainId: 'onyx-1', rpcUrl: 'https://rpc' },
        signerAccountId: 'a1',
        commit: true,
        expiresAt: Date.now() + 60_000,
        ...patch,
      },
    };
    const entry = `/approve?key=adena-ai-1&hostname=adena&protocol=${protocol}&data=${encodeParameter(message)}`;
    const app = (): React.ReactElement => (
      <MemoryRouter initialEntries={[entry]}><ApproveTransactionMain /></MemoryRouter>
    );
    const view = render(app());
    await waitFor(() => expect((mocks.props?.transactionMessages as unknown[])?.length).toBe(messages));
    return () => view.rerender(app());
  };
  const confirm = (): Promise<void> => act(async () => (mocks.props?.onClickConfirm as () => void)());

  beforeEach(() => {
    window.sessionStorage.clear();
    accepted = true;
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

  it('names Adena AI, keeps the messages fixed and is recorded before the broadcast', async () => {
    await show();
    expect(mocks.props).toMatchObject({ domain: 'Adena AI', messagesEditable: false });
    await confirm();
    expect(mocks.steps).toEqual(['sign', 'submit', 'broadcast']);
    expect(await screen.findByText(/SUCCESS/)).toBeInTheDocument();
  });

  it('sends nothing when the background refuses, and says so', async () => {
    accepted = false;
    await show();
    await confirm();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(await screen.findByText(/FAILED Nothing was sent/)).toBeInTheDocument();
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failure', key: 'adena-ai-1', data: expect.objectContaining({ notSent: true }) }),
    );
  });

  it('is not signed when the balance does not cover the network fee', async () => {
    feeCheck.short = true;
    await show();
    expect(mocks.props?.isErrorNetworkFee).toBe(true);
    await confirm();
    expect(mocks.steps).toEqual([]);
  });

  it('cannot be approved once it expired', async () => {
    await show({ expiresAt: Date.now() - 1 });
    expect(mocks.props?.aiProposalBannerMessage).toMatch(/expired/);
    await confirm();
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it('stops after a network change instead of changing it back', async () => {
    const update = await show();
    mocks.network = { chainId: 'gnoland-1', rpcUrl: 'https://other', networkId: 'gnoland-1' };
    update();
    await waitFor(() => expect(mocks.props?.aiProposalBannerMessage).toMatch(/network was changed/));
    await confirm();
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.changeNetwork).not.toHaveBeenCalled();
  });

  it('explains a network change that came before the transaction was read', async () => {
    mocks.network = { chainId: 'gnoland-1', rpcUrl: 'https://other', networkId: 'gnoland-1' };
    await show({}, 'adena-ai:', 0);
    await waitFor(() => expect(mocks.props?.aiProposalBannerMessage).toMatch(/network was changed/));
    expect(mocks.props).toMatchObject({ loading: false, isErrorNetworkFee: false, requiresHoldConfirmation: false });
  });

  it('ignores parameters changed on a web page', async () => {
    await show();
    changeParamsOnPage();
    expect(mocks.props?.requiresHoldConfirmation).toBe(false);
  });

  it('leaves a web page’s approval as it was', async () => {
    await show({}, 'https:');
    expect(mocks.props).toMatchObject({ domain: 'adena', messagesEditable: true });
    await confirm();
    expect(mocks.steps).toEqual(['sign', 'broadcast']);
  });

  it('still follows parameters for a web page’s approval', async () => {
    await show({}, 'https:');
    changeParamsOnPage();
    expect(mocks.props?.requiresHoldConfirmation).toBe(true);
  });
});
