import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SendAmountScreen } from '../../../../src/containers/main/send-amount-screen';
import { AppError, AppErrorCode } from '../../../../src/core/errors';
import { FeeEstimate, GNO_FEE_POLICY } from '../../../../src/domain/fee';
import { ManagedToken, Token, TokenSource, TokenType } from '../../../../src/domain/token';
import { BroadcastResult, TransactionDraft } from '../../../../src/domain/transaction';
import { SEND_NETWORK_CHANGED_NOTICE, SEND_WALLET_CHANGED_NOTICE } from '../../../../src/hooks/use-send-draft-pin';
import { useWalletAssets } from '../../../../src/hooks/use-wallet-assets';
import { StoragePendingBroadcastRepository } from '../../../../src/repositories/pending-broadcast.repository';
import { MemoryKeyValueStore } from '../../../../src/storage/memory-key-value-store';
import { usePendingBroadcastStore } from '../../../../src/stores/pending-broadcast.store';
import { useToastStore } from '../../../../src/stores/toast.store';
import { ACCOUNT, createWrapper, NETWORK } from '../../../helpers/query-wrapper';
import { createMockNavigation } from '../../../helpers/render-screen';
import { createSettlementFeed } from '../../../helpers/stack-navigation';

jest.mock('../../../../src/hooks/use-wallet-assets', () => ({ useWalletAssets: jest.fn() }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const RECIPIENT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const OTHER_NETWORK = { ...NETWORK, id: 'other', chainId: 'other' };
const GNOT: Token = { id: 'ugnot', networkId: NETWORK.id, family: NETWORK.family, type: TokenType.NATIVE, name: 'Gno.land', symbol: 'GNOT', decimals: 6, denom: 'ugnot', isNative: true };
// Hidden in Manage tokens: in the token list but not among the visible assets.
const HIDDEN: ManagedToken = {
  id: 'gno.land/r/demo/hidden', networkId: NETWORK.id, family: NETWORK.family, type: TokenType.GRC20, name: 'Hidden', symbol: 'HID', decimals: 6, isNative: false, source: TokenSource.DISCOVERED, visible: false,
};
const ESTIMATE: FeeEstimate = { gasUsed: '100000', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY };

let currentNetwork = NETWORK;
let currentAccount = ACCOUNT;

const walletAssets = (network = NETWORK, allTokens: ManagedToken[] = [HIDDEN], account = ACCOUNT) => ({
  account,
  network,
  tokens: [],
  allTokens,
  assets: [{ token: GNOT, amount: '100000000', quantityLabel: '100 GNOT', trend: 'neutral', usdValue: null, loading: false }],
  portfolio: null,
  error: null,
  loading: false,
  refreshing: false,
  refetch: jest.fn(),
} as unknown as ReturnType<typeof useWalletAssets>);

const setup = async (allTokens?: ManagedToken[], getBalances?: () => Promise<Record<string, string>>) => {
  jest.mocked(useWalletAssets).mockReturnValue(walletAssets(NETWORK, allTokens));
  const createTransferDraft = jest.fn(async ({ amount, memo }: { amount: string; memo: string }): Promise<TransactionDraft> => (
    { networkId: NETWORK.id, chainId: NETWORK.chainId, messages: [{ amount }], fee: { gasWanted: '0', gasFee: '' }, memo }));
  const transactionService = {
    createTransferDraft,
    prepareTransfer: jest.fn(async (input: { token: Token; amount: string; memo: string }): Promise<{ draft: TransactionDraft; token: Token }> => ({ draft: await createTransferDraft(input), token: input.token })),
    estimateFee: jest.fn(async () => ESTIMATE),
    estimateTransferFee: jest.fn(async (..._args: unknown[]) => ESTIMATE),
    maxTransferAmount: jest.fn(async (..._args: unknown[]) => '5000000'),
    assertSufficientFunds: jest.fn(async (..._args: unknown[]) => undefined),
    signAndBroadcast: jest.fn(async (..._args: unknown[]): Promise<BroadcastResult> => ({ hash: 'h', height: '1', committed: true })),
    reconcilePending: jest.fn(async () => ({ status: 'pending', settled: [] })),
    onPendingSettled: createSettlementFeed().onPendingSettled,
    verifyReplacement: jest.fn((target?: unknown) => target),
  };
  const tokenService = { getBalances: jest.fn(getBalances ?? (async (..._args: unknown[]) => ({ [HIDDEN.id]: '5000000' }))) };
  const { Wrapper } = createWrapper({
    transactionService,
    tokenService,
    priceService: { isSupported: () => false },
    pendingBroadcastRepository: new StoragePendingBroadcastRepository(new MemoryKeyValueStore()),
    accountService: { getAccounts: () => [], getAddress: () => 'g1self', getCurrentAccount: () => currentAccount },
    networkService: { getCurrentNetwork: () => currentNetwork },
    addressBookService: { findByAddress: () => undefined },
    walletService: { confirmTransactionBiometrics: async () => undefined },
  });
  const navigation = createMockNavigation();
  const route = { key: 'SendAmount', name: 'SendAmount', params: { toAddress: RECIPIENT, tokenId: HIDDEN.id } };
  const Screen = SendAmountScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;
  const tree = (): React.ReactElement => (
    <SafeAreaProvider initialMetrics={metrics}>
      <Wrapper><Screen navigation={navigation} route={route} /></Wrapper>
    </SafeAreaProvider>
  );
  const { rerender } = await render(tree());

  return { transactionService, tokenService, navigation, rerender: () => rerender(tree()) };
};

const switchTo = async (rerender: () => unknown, network: typeof NETWORK, account = ACCOUNT, allTokens: ManagedToken[] = []): Promise<void> => {
  currentNetwork = network;
  currentAccount = account;
  jest.mocked(useWalletAssets).mockReturnValue(walletAssets(network, allTokens, account));
  await rerender();
};

const reviewOrNothing = async (): Promise<void> => {
  await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
  await fireEvent.press(screen.getByTestId('send-review'));
};

describe('SendAmountScreen for a token hidden in Manage tokens', () => {
  beforeEach(() => {
    currentNetwork = NETWORK;
    currentAccount = ACCOUNT;
    usePendingBroadcastStore.setState({ entries: {} });
    useToastStore.setState({ toast: null });
  });

  // Let query notifications scheduled on a timer land before the tree unmounts.
  afterEach(() => act(() => new Promise<void>((done) => {
    setTimeout(done, 0);
  })));

  it('reviews and sends the requested hidden token with its own balance', async () => {
    const { transactionService, tokenService } = await setup();

    expect(await screen.findByText('5 HID')).toBeTruthy();
    expect(tokenService.getBalances.mock.calls[0].slice(1)).toEqual([NETWORK, [HIDDEN]]);
    expect(screen.queryByText(/This token isn’t in your token list/)).toBeNull();

    await fireEvent.press(screen.getByRole('keyboardkey', { name: '2' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    expect(await screen.findByRole('button', { name: 'Send 2 HID' })).toBeTruthy();
    await fireEvent.press(screen.getByTestId('review-confirm'));

    expect(transactionService.prepareTransfer.mock.calls[0][0]).toMatchObject({ token: HIDDEN, amount: '2000000' });
    expect(transactionService.assertSufficientFunds.mock.calls[0][3]).toEqual({ token: HIDDEN, amount: '2000000' });
    expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
  });

  it('warns about a hidden token that is not curated', async () => {
    await setup();
    await screen.findByText('5 HID');
    await reviewOrNothing();
    await screen.findByTestId('review-confirm');

    expect(screen.getByText('gno.land/r/demo/hidden')).toBeTruthy();
    expect(screen.getByText('Unverified')).toBeTruthy();
  });

  it('passes the hidden token balance to MAX', async () => {
    const { transactionService } = await setup();

    await screen.findByText('5 HID');
    await fireEvent.press(screen.getByRole('button', { name: 'Max' }));

    expect(transactionService.maxTransferAmount.mock.calls[0][0]).toMatchObject({ token: HIDDEN, balance: '5000000', network: NETWORK });
    await fireEvent.press(screen.getByTestId('send-review'));
    expect(await screen.findByRole('button', { name: 'Send 5 HID' })).toBeTruthy();
  });

  it('flags an amount typed before the hidden token balance arrived once it exceeds it', async () => {
    let resolve: (value: Record<string, string>) => void = () => undefined;

    await setup(undefined, () => new Promise((done) => {
      resolve = done;
    }));
    expect(screen.getByRole('button', { name: 'Max' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '9' }));
    await act(async () => resolve({ [HIDDEN.id]: '5000000' }));

    expect(await screen.findByText('Insufficient balance')).toBeTruthy();
    expect(screen.getByTestId('send-review')).toBeDisabled();
  });

  it('keeps MAX off when the hidden token balance cannot be loaded', async () => {
    const { tokenService } = await setup(undefined, async () => {
      throw new Error('balance failed');
    });

    await act(() => new Promise<void>((done) => {
      setTimeout(done, 0);
    }));
    expect(tokenService.getBalances).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Max' })).toBeDisabled();
    expect(screen.queryByText(/This token isn’t in your token list/)).toBeNull();
  });

  it('does not list the hidden token in the token picker', async () => {
    await setup();
    await screen.findByText('5 HID');
    await fireEvent.press(screen.getByRole('button', { name: 'Select token, HID' }));

    expect(await screen.findByText('Gno.land')).toBeTruthy();
    expect(screen.queryByText('Hidden')).toBeNull();
  });

  it('does not use a hidden token that belongs to another network', async () => {
    const { transactionService, tokenService } = await setup([{ ...HIDDEN, networkId: OTHER_NETWORK.id }]);

    expect(screen.getByText(/This token isn’t in your token list/)).toBeTruthy();
    await reviewOrNothing();
    expect(transactionService.createTransferDraft).not.toHaveBeenCalled();
    expect(tokenService.getBalances).not.toHaveBeenCalled();
  });

  it('reviews the hidden token as the chain describes it and blocks a token that fails verification', async () => {
    const { transactionService } = await setup();

    await screen.findByText('5 HID');
    transactionService.prepareTransfer.mockImplementationOnce(async input => ({ draft: await transactionService.createTransferDraft(input), token: { ...input.token, symbol: 'CHN' } }));
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    expect(await screen.findByRole('button', { name: 'Send 1 CHN' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));

    transactionService.prepareTransfer.mockRejectedValueOnce(new AppError(AppErrorCode.INVALID_TOKEN, 'HID details don’t match the chain. Sending is blocked for this token.'));
    await fireEvent.press(screen.getByTestId('send-review'));
    expect(await screen.findByText('HID details don’t match the chain. Sending is blocked for this token.')).toBeTruthy();
    expect(screen.queryByTestId('review-confirm')).toBeNull();
    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
  });

  it.each([
    ['network', OTHER_NETWORK, ACCOUNT, SEND_NETWORK_CHANGED_NOTICE],
    ['account', NETWORK, { ...ACCOUNT, id: 'acc-2' }, SEND_WALLET_CHANGED_NOTICE],
  ])('cancels a hidden token draft when the %s changes, even where the token is also hidden', async (_label, network, account, notice) => {
    const { transactionService, navigation, rerender } = await setup();

    await screen.findByText('5 HID');
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await switchTo(rerender, network, account, [{ ...HIDDEN, networkId: network.id }]);
    await fireEvent.press(screen.getByTestId('send-review'));

    expect(transactionService.prepareTransfer).not.toHaveBeenCalled();
    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
    expect(useToastStore.getState().toast?.message).toBe(notice);
  });

  it('signs nothing for an open hidden token review when the network changed before the screen re-rendered', async () => {
    const { transactionService, navigation } = await setup();

    await screen.findByText('5 HID');
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    await screen.findByTestId('review-confirm');
    currentNetwork = OTHER_NETWORK;
    await fireEvent.press(screen.getByTestId('review-confirm'));

    expect(transactionService.assertSufficientFunds).not.toHaveBeenCalled();
    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  it('still reports a token that is not in the list at all', async () => {
    const { transactionService } = await setup([]);

    expect(screen.getByText(/This token isn’t in your token list/)).toBeTruthy();
    await reviewOrNothing();
    expect(transactionService.createTransferDraft).not.toHaveBeenCalled();
  });
});
