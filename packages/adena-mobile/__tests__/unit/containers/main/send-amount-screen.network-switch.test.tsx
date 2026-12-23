import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SendAmountScreen } from '../../../../src/containers/main/send-amount-screen';
import { AppError, AppErrorCode, TransactionPendingError } from '../../../../src/core/errors';
import { FeeEstimate, GNO_FEE_POLICY } from '../../../../src/domain/fee';
import { Token, TokenType } from '../../../../src/domain/token';
import { BroadcastResult, TransactionDraft } from '../../../../src/domain/transaction';
import { SEND_NETWORK_CHANGED_NOTICE, SEND_WALLET_CHANGED_NOTICE } from '../../../../src/hooks/use-send-draft-pin';
import { useWalletAssets } from '../../../../src/hooks/use-wallet-assets';
import { StoragePendingBroadcastRepository } from '../../../../src/repositories/pending-broadcast.repository';
import { PendingReconciliation, SignAndBroadcastOptions } from '../../../../src/services/transaction.service';
import { MemoryKeyValueStore } from '../../../../src/storage/memory-key-value-store';
import { usePendingBroadcastStore } from '../../../../src/stores/pending-broadcast.store';
import { useToastStore } from '../../../../src/stores/toast.store';
import { journaling } from '../../../helpers/pending-journal';
import { ACCOUNT, createWrapper, NETWORK } from '../../../helpers/query-wrapper';
import { createMockNavigation } from '../../../helpers/render-screen';

jest.mock('../../../../src/hooks/use-wallet-assets', () => ({ useWalletAssets: jest.fn() }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const RECIPIENT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const GNOT: Token = { id: 'ugnot', networkId: NETWORK.id, family: NETWORK.family, type: TokenType.NATIVE, name: 'Gno.land', symbol: 'GNOT', decimals: 6, denom: 'ugnot', isNative: true };
const ESTIMATE: FeeEstimate = { gasUsed: '100000', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY };

const deferred = <T,>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });

  return { promise, resolve, reject };
};

let keyValueStore = new MemoryKeyValueStore();
// The wallet's live selection; a test changes it the way a dApp request switches networks.
let currentNetwork = NETWORK;
let currentAccount = ACCOUNT;

const walletAssets = (network = NETWORK) => ({
  account: ACCOUNT,
  network,
  tokens: [],
  allTokens: [],
  assets: [{ token: { ...GNOT, networkId: network.id }, amount: '100000000', quantityLabel: '100 GNOT', trend: 'neutral', usdValue: null, loading: false }],
  portfolio: null,
  error: null,
  loading: false,
  refreshing: false,
  refetch: jest.fn(),
} as unknown as ReturnType<typeof useWalletAssets>);

const setup = async (params: Record<string, unknown> = {}) => {
  jest.mocked(useWalletAssets).mockReturnValue(walletAssets(NETWORK));
  const createTransferDraft = jest.fn(async ({ amount, memo }: { amount: string; memo: string }): Promise<TransactionDraft> => (
    { networkId: NETWORK.id, chainId: NETWORK.chainId, messages: [{ amount }], fee: { gasWanted: '0', gasFee: '' }, memo }));
  const transactionService = {
    createTransferDraft,
    estimateFee: jest.fn(async () => ESTIMATE),
    estimateTransferFee: jest.fn(async (..._args: unknown[]) => ESTIMATE),
    maxTransferAmount: jest.fn(),
    assertSufficientFunds: jest.fn(async (..._args: unknown[]) => undefined),
    signAndBroadcast: jest.fn(async (_draft: TransactionDraft, ..._rest: unknown[]): Promise<BroadcastResult> => ({ hash: 'h', height: '1', committed: true })),
    reconcilePending: jest.fn(async (..._args: unknown[]): Promise<PendingReconciliation> => ({ status: 'pending', settled: [] })),
    onPendingSettled: jest.fn((_listener: unknown) => () => undefined),
    verifyReplacement: (target?: unknown) => target,
    prepareTransfer: jest.fn(async (input: { token: Token; amount: string; memo: string }): Promise<{ draft: TransactionDraft; token: Token }> => ({ draft: await createTransferDraft(input), token: input.token })),
  };
  const confirmTransactionBiometrics = jest.fn(async (..._args: unknown[]): Promise<void> => undefined);
  const pendingBroadcastRepository = new StoragePendingBroadcastRepository(keyValueStore);
  const { Wrapper } = createWrapper({
    transactionService: { ...transactionService, signAndBroadcast: journaling(transactionService.signAndBroadcast, pendingBroadcastRepository) },
    pendingBroadcastRepository,
    accountService: { getAccounts: () => [], getAddress: () => 'g1self', getCurrentAccount: () => currentAccount },
    networkService: { getCurrentNetwork: () => currentNetwork },
    addressBookService: { findByAddress: () => undefined },
    recentRecipientService: { record: jest.fn() },
    walletService: { confirmTransactionBiometrics },
  });
  const navigation = createMockNavigation();
  const route = { key: 'SendAmount', name: 'SendAmount', params: { toAddress: RECIPIENT, ...params } };
  const Screen = SendAmountScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

  const tree = (): React.ReactElement => (
    <SafeAreaProvider initialMetrics={metrics}>
      <Wrapper><Screen navigation={navigation} route={route} /></Wrapper>
    </SafeAreaProvider>
  );
  const { rerender } = await render(tree());

  return { transactionService, confirmTransactionBiometrics, navigation, rerender: () => rerender(tree()) };
};

describe('SendAmountScreen when the selected network or account changes under the review', () => {
  beforeEach(() => {
    keyValueStore = new MemoryKeyValueStore();
    currentNetwork = NETWORK;
    currentAccount = ACCOUNT;
    usePendingBroadcastStore.setState({ entries: {} });
    useToastStore.setState({ toast: null });
  });

  afterEach(() => act(() => new Promise<void>((done) => {
    setTimeout(done, 0);
  })));

  const OTHER_NETWORK = { ...NETWORK, id: 'other', chainId: 'other' };

  const openReview = async (): Promise<void> => {
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    await screen.findByTestId('review-confirm');
  };

  const switchTo = async (rerender: () => unknown, network = OTHER_NETWORK, account = ACCOUNT): Promise<void> => {
    currentNetwork = network;
    currentAccount = account;
    jest.mocked(useWalletAssets).mockReturnValue({ ...walletAssets(network), account });
    await rerender();
  };

  it('closes an open review when the network changes', async () => {
    const { transactionService, rerender } = await setup();

    await openReview();
    await switchTo(rerender);

    expect(screen.queryByTestId('review-confirm')).toBeNull();
    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
  });

  it('closes an open review when the account changes', async () => {
    const { transactionService, rerender } = await setup();

    await openReview();
    await switchTo(rerender, NETWORK, { ...ACCOUNT, id: 'acc-2' });

    expect(screen.queryByTestId('review-confirm')).toBeNull();
    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
  });

  it('drops an estimate that finishes after the network changed', async () => {
    const { transactionService, rerender } = await setup();
    const slow = deferred<FeeEstimate>();

    transactionService.estimateFee.mockImplementationOnce(() => slow.promise);
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    await switchTo(rerender);
    await act(async () => slow.resolve(ESTIMATE));

    expect(screen.queryByTestId('review-confirm')).toBeNull();
  });

  it('signs nothing when the network changed before the screen re-rendered', async () => {
    const { transactionService, navigation } = await setup();

    await openReview();
    currentNetwork = OTHER_NETWORK;
    await fireEvent.press(screen.getByTestId('review-confirm'));

    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
    expect(transactionService.assertSufficientFunds).not.toHaveBeenCalled();
    expect(screen.queryByTestId('review-confirm')).toBeNull();
    // Nothing was sent: the abandoned send closes back to the wallet instead of reporting a transfer.
    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  it('signs nothing when the network changes while the funds check runs', async () => {
    const { transactionService, navigation, rerender } = await setup();
    const funds = deferred<undefined>();
    let signed = false;

    await openReview();
    transactionService.assertSufficientFunds.mockImplementationOnce(() => funds.promise);
    transactionService.signAndBroadcast.mockImplementationOnce(async (_draft, _account, _network, options) => {
      (options as SignAndBroadcastOptions).beforeSign?.();
      signed = true;
      return { hash: 'h', height: '1', committed: true };
    });
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await switchTo(rerender);
    await act(async () => funds.resolve(undefined));

    expect(signed).toBe(false);
    expect(screen.queryByTestId('review-confirm')).toBeNull();
    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  it('keeps a review whose send is in flight and lets the result decide', async () => {
    const { transactionService, navigation, rerender } = await setup();
    const broadcast = deferred<BroadcastResult>();

    await openReview();
    transactionService.signAndBroadcast.mockImplementationOnce(() => broadcast.promise);
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await switchTo(rerender);

    expect(screen.getByTestId('review-confirm')).toBeTruthy();
    await act(async () => broadcast.resolve({ hash: 'h', height: '1', committed: true }));
    expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
    expect(transactionService.signAndBroadcast.mock.calls[0][2]).toBe(NETWORK);
    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet', params: { tab: 'activity' } }]]);
  });

  it('closes the review without an error when a send in flight fails after the network changed', async () => {
    const { transactionService, rerender } = await setup();
    const broadcast = deferred<BroadcastResult>();

    await openReview();
    transactionService.signAndBroadcast.mockImplementationOnce(() => broadcast.promise.then(() => {
      throw new AppError(AppErrorCode.TRANSACTION_FAILED, 'insufficient funds');
    }));
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await switchTo(rerender);
    await act(async () => broadcast.resolve({ hash: 'h', height: '1', committed: true }));

    expect(screen.queryByTestId('review-confirm')).toBeNull();
    expect(screen.queryByText('insufficient funds')).toBeNull();
  });

  it('sends normally while the selection is unchanged', async () => {
    const { transactionService, navigation, rerender } = await setup();

    await openReview();
    await switchTo(rerender, NETWORK, ACCOUNT);
    await fireEvent.press(screen.getByTestId('review-confirm'));

    expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
    expect(navigation.popTo).toHaveBeenCalledTimes(1);
  });

  // A dApp request sheet covers the send screen while it switches the network; it is on top again once the sheet closes.
  const coverWithDappRequest = (navigation: ReturnType<typeof createMockNavigation>): void => {
    navigation.isFocused.mockReturnValue(false);
    navigation.getState.mockReturnValue({ routes: [{ key: 'SendAmount', name: 'SendAmount' }, { key: 'DappRequest-1', name: 'DappRequest' }] });
  };

  const closeDappRequest = async (navigation: ReturnType<typeof createMockNavigation>): Promise<void> => {
    navigation.isFocused.mockReturnValue(true);
    await act(async () => navigation.emit('focus'));
  };

  it('cancels a draft entered on the previous network instead of reviewing it on the new one', async () => {
    const { transactionService, navigation, rerender } = await setup();

    coverWithDappRequest(navigation);
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await switchTo(rerender);
    await fireEvent.press(screen.getByTestId('send-review'));

    expect(transactionService.createTransferDraft).not.toHaveBeenCalled();
    expect(transactionService.estimateFee).not.toHaveBeenCalled();
    // The dApp sheet keeps its own close path; the send closes once it is on top again.
    expect(navigation.popTo).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast).toBeNull();

    await closeDappRequest(navigation);

    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
    expect(useToastStore.getState().toast).toMatchObject({ message: SEND_NETWORK_CHANGED_NOTICE, tone: 'info', placement: 'top' });
    expect(transactionService.createTransferDraft).not.toHaveBeenCalled();
  });

  it('cancels a GRC20 draft whose token id also exists on the new network', async () => {
    const GRC20: Token = { id: 'gno.land/r/demo/foo.FOO', networkId: NETWORK.id, family: NETWORK.family, type: TokenType.GRC20, name: 'Foo', symbol: 'FOO', decimals: 6, pkgPath: 'gno.land/r/demo/foo', isNative: false };
    const withGrc20 = (network: typeof NETWORK): ReturnType<typeof useWalletAssets> => {
      const base = walletAssets(network);

      return { ...base, assets: [...base.assets, { token: { ...GRC20, networkId: network.id }, amount: '5000000', quantityLabel: '5 FOO', trend: 'neutral', usdValue: null, loading: false }] } as unknown as ReturnType<typeof useWalletAssets>;
    };
    const { transactionService, navigation, rerender } = await setup({ tokenId: GRC20.id });

    jest.mocked(useWalletAssets).mockReturnValue(withGrc20(NETWORK));
    await rerender();
    coverWithDappRequest(navigation);
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    expect(screen.getByTestId('send-review')).toBeTruthy();

    currentNetwork = OTHER_NETWORK;
    jest.mocked(useWalletAssets).mockReturnValue(withGrc20(OTHER_NETWORK));
    await rerender();
    await fireEvent.press(screen.getByTestId('send-review'));
    await closeDappRequest(navigation);

    expect(transactionService.createTransferDraft).not.toHaveBeenCalled();
    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
  });

  it('closes an open review without signing and leaves once the dApp request closes', async () => {
    const { transactionService, navigation, rerender } = await setup();

    await openReview();
    coverWithDappRequest(navigation);
    await switchTo(rerender);

    expect(screen.queryByTestId('review-confirm')).toBeNull();
    expect(navigation.popTo).not.toHaveBeenCalled();

    await closeDappRequest(navigation);

    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
  });

  it('leaves right away when the send screen is still on top', async () => {
    const { navigation, rerender } = await setup();

    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await switchTo(rerender);

    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  it('names the wallet when the account changed instead', async () => {
    const { navigation, rerender } = await setup();

    await switchTo(rerender, NETWORK, { ...ACCOUNT, id: 'acc-2' });

    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_WALLET_CHANGED_NOTICE);
  });

  it('builds no review when Review is pressed after the switch but before the screen re-rendered', async () => {
    const { transactionService } = await setup();

    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    currentNetwork = OTHER_NETWORK;
    await fireEvent.press(screen.getByTestId('send-review'));

    expect(transactionService.createTransferDraft).not.toHaveBeenCalled();
    expect(screen.queryByTestId('review-confirm')).toBeNull();
  });

  it('drops a review estimated for the pinned network when the switch lands during the estimate', async () => {
    const { transactionService, navigation, rerender } = await setup();
    const slow = deferred<FeeEstimate>();

    coverWithDappRequest(navigation);
    transactionService.estimateFee.mockImplementationOnce(() => slow.promise);
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    expect(transactionService.createTransferDraft.mock.calls[0][0]).toMatchObject({ network: NETWORK });
    // The live selection moves before the screen re-renders, then the estimate lands.
    currentNetwork = OTHER_NETWORK;
    await act(async () => slow.resolve(ESTIMATE));

    expect(screen.queryByTestId('review-confirm')).toBeNull();
    await switchTo(rerender);
    await closeDappRequest(navigation);
    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
  });

  it('stays canceled when the network switches back before the send is on top again', async () => {
    const { transactionService, navigation, rerender } = await setup();

    coverWithDappRequest(navigation);
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await switchTo(rerender);
    await switchTo(rerender, NETWORK, ACCOUNT);
    await fireEvent.press(screen.getByTestId('send-review'));

    expect(transactionService.createTransferDraft).not.toHaveBeenCalled();
    await closeDappRequest(navigation);
    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  it('leaves without a cancel notice when a send in flight was accepted into the mempool after the switch', async () => {
    const { transactionService, navigation, rerender } = await setup();
    const broadcast = deferred<BroadcastResult>();

    await openReview();
    transactionService.signAndBroadcast.mockImplementationOnce(() => broadcast.promise);
    await fireEvent.press(screen.getByTestId('review-confirm'));
    coverWithDappRequest(navigation);
    await switchTo(rerender);

    // Signed for the reviewed network before the switch; nothing leaves while it is in flight.
    expect(navigation.popTo).not.toHaveBeenCalled();
    await act(async () => broadcast.resolve({ hash: 'h', height: '0', committed: false }));
    expect(transactionService.signAndBroadcast.mock.calls[0][2]).toBe(NETWORK);
    expect(useToastStore.getState().toast?.message).toBe('Transaction sent. Waiting for confirmation.');

    await closeDappRequest(navigation);
    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
    expect(useToastStore.getState().toast?.message).toBe('Transaction sent. Waiting for confirmation.');
  });

  it('leaves with the cancel notice when the biometric prompt is canceled after the switch', async () => {
    const { transactionService, confirmTransactionBiometrics, navigation, rerender } = await setup();
    const prompt = deferred<void>();

    await openReview();
    confirmTransactionBiometrics.mockImplementationOnce(() => prompt.promise);
    await fireEvent.press(screen.getByTestId('review-confirm'));
    coverWithDappRequest(navigation);
    await switchTo(rerender);
    await act(async () => prompt.reject(new AppError(AppErrorCode.BIOMETRICS_CANCELED, 'canceled')));
    await closeDappRequest(navigation);

    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  it('signs nothing and leaves with the cancel notice when the biometric prompt passes after the switch', async () => {
    const { transactionService, confirmTransactionBiometrics, navigation, rerender } = await setup();
    const prompt = deferred<void>();

    await openReview();
    confirmTransactionBiometrics.mockImplementationOnce(() => prompt.promise);
    await fireEvent.press(screen.getByTestId('review-confirm'));
    coverWithDappRequest(navigation);
    await switchTo(rerender);
    await act(async () => prompt.resolve(undefined));
    await closeDappRequest(navigation);

    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  it('shows the on-chain failure instead of a cancel when the broadcast fails after the switch', async () => {
    const { transactionService, navigation, rerender } = await setup();
    const broadcast = deferred<void>();

    await openReview();
    transactionService.signAndBroadcast.mockImplementationOnce(() => broadcast.promise.then(() => {
      throw new AppError(AppErrorCode.TRANSACTION_FAILED, 'out of gas');
    }));
    await fireEvent.press(screen.getByTestId('review-confirm'));
    coverWithDappRequest(navigation);
    await switchTo(rerender);
    await act(async () => broadcast.resolve(undefined));

    expect(navigation.popTo).not.toHaveBeenCalled();
    await closeDappRequest(navigation);

    expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
    expect(useToastStore.getState().toast).toMatchObject({ message: 'out of gas', tone: 'error' });
  });

  describe('when a sent transfer is still pending and the network switches later', () => {
    const PENDING_NOTICE = 'Transaction sent. Waiting for confirmation.';

    it.each([
      ['accepted into the mempool', (broadcast: ReturnType<typeof deferred<BroadcastResult>>) => broadcast.resolve({ hash: 'h', height: '0', committed: false })],
      ['with an unknown outcome', (broadcast: ReturnType<typeof deferred<BroadcastResult>>) => broadcast.reject(new TransactionPendingError('h'))],
    ])('leaves without a cancel notice when %s', async (_label, settle) => {
      const { transactionService, navigation, rerender } = await setup();
      const broadcast = deferred<BroadcastResult>();

      await openReview();
      transactionService.signAndBroadcast.mockImplementationOnce(() => broadcast.promise);
      await fireEvent.press(screen.getByTestId('review-confirm'));
      await act(async () => settle(broadcast));
      expect(navigation.popTo).not.toHaveBeenCalled();

      coverWithDappRequest(navigation);
      await switchTo(rerender);
      await closeDappRequest(navigation);

      expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
      expect(useToastStore.getState().toast?.message).toBe(PENDING_NOTICE);
    });

    it('leaves without a cancel notice when the send screen is on top during the switch', async () => {
      const { transactionService, navigation, rerender } = await setup();

      await openReview();
      transactionService.signAndBroadcast.mockResolvedValueOnce({ hash: 'h', height: '0', committed: false });
      await fireEvent.press(screen.getByTestId('review-confirm'));
      await switchTo(rerender);

      expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
      expect(useToastStore.getState().toast?.message).toBe(PENDING_NOTICE);
    });
  });

  describe('when the network switches away and back while the confirm is pending', () => {
    const switchAwayAndBack = async (rerender: () => unknown): Promise<void> => {
      await switchTo(rerender);
      await switchTo(rerender, NETWORK, ACCOUNT);
    };

    it('signs nothing when the funds check resolves after the round trip', async () => {
      const { transactionService, navigation, rerender } = await setup();
      const funds = deferred<undefined>();
      let signed = false;

      await openReview();
      coverWithDappRequest(navigation);
      transactionService.assertSufficientFunds.mockImplementationOnce(() => funds.promise);
      transactionService.signAndBroadcast.mockImplementationOnce(async (_draft, _account, _network, options) => {
        (options as SignAndBroadcastOptions).beforeSign?.();
        signed = true;
        return { hash: 'h', height: '1', committed: true };
      });
      await fireEvent.press(screen.getByTestId('review-confirm'));
      await switchAwayAndBack(rerender);
      await act(async () => funds.resolve(undefined));
      await closeDappRequest(navigation);

      expect(signed).toBe(false);
      expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
      expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
    });

    it('signs nothing when the biometric prompt passes after the round trip', async () => {
      const { transactionService, confirmTransactionBiometrics, navigation, rerender } = await setup();
      const prompt = deferred<void>();

      await openReview();
      coverWithDappRequest(navigation);
      confirmTransactionBiometrics.mockImplementationOnce(() => prompt.promise);
      await fireEvent.press(screen.getByTestId('review-confirm'));
      await switchAwayAndBack(rerender);
      await act(async () => prompt.resolve(undefined));
      await closeDappRequest(navigation);

      expect(transactionService.assertSufficientFunds).not.toHaveBeenCalled();
      expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
    });

    it('stops before signing when the round trip lands inside the broadcast', async () => {
      const { transactionService, navigation, rerender } = await setup();
      let signed = false;

      await openReview();
      coverWithDappRequest(navigation);
      transactionService.signAndBroadcast.mockImplementationOnce(async (_draft, _account, _network, options) => {
        await switchAwayAndBack(rerender);
        (options as SignAndBroadcastOptions).beforeSign?.();
        signed = true;
        return { hash: 'h', height: '1', committed: true };
      });
      await fireEvent.press(screen.getByTestId('review-confirm'));
      await closeDappRequest(navigation);

      expect(signed).toBe(false);
      expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
    });
  });

  describe('the fee preview', () => {
    it('does not estimate the old recipient on the new network while a dApp request covers the send', async () => {
      const { transactionService, navigation, rerender } = await setup();

      expect(transactionService.estimateTransferFee).toHaveBeenCalledTimes(1);
      coverWithDappRequest(navigation);
      await switchTo(rerender);
      await act(async () => undefined);

      expect(transactionService.estimateTransferFee).toHaveBeenCalledTimes(1);
      expect(transactionService.estimateTransferFee.mock.calls[0][0]).toMatchObject({ network: NETWORK });
    });

    it('stays off on a later network switch', async () => {
      const { transactionService, navigation, rerender } = await setup();

      coverWithDappRequest(navigation);
      await switchTo(rerender);
      await switchTo(rerender, { ...OTHER_NETWORK, id: 'third', chainId: 'third' });
      await act(async () => undefined);

      expect(transactionService.estimateTransferFee).toHaveBeenCalledTimes(1);
    });
  });

  describe('when an in-flight send commits under a dApp request', () => {
    const SENT_LABEL = 'Sent 1 GNOT to g1jg8m...fvsqf5';
    const ACTIVITY = ['Main', { screen: 'Wallet', params: { tab: 'activity' } }];

    const confirmInFlight = async () => {
      const env = await setup();
      const broadcast = deferred<BroadcastResult>();

      await openReview();
      env.transactionService.signAndBroadcast.mockImplementationOnce(() => broadcast.promise);
      await fireEvent.press(screen.getByTestId('review-confirm'));
      coverWithDappRequest(env.navigation);

      return { ...env, commit: () => act(async () => broadcast.resolve({ hash: 'h', height: '1', committed: true })) };
    };

    it('does not pop the dApp request and lands on Activity once it closes', async () => {
      const { navigation, commit } = await confirmInFlight();

      await commit();
      expect(navigation.popTo).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast?.message).toBe(SENT_LABEL);

      await closeDappRequest(navigation);
      expect(navigation.popTo.mock.calls).toEqual([ACTIVITY]);
    });

    it('keeps the sent outcome when the network switched before the commit', async () => {
      const { navigation, rerender, commit } = await confirmInFlight();

      await switchTo(rerender);
      await commit();
      expect(navigation.popTo).not.toHaveBeenCalled();
      await closeDappRequest(navigation);

      expect(navigation.popTo.mock.calls).toEqual([ACTIVITY]);
      expect(useToastStore.getState().toast?.message).toBe(SENT_LABEL);
    });

    it('keeps the sent outcome when the network switches after the commit', async () => {
      const { navigation, rerender, commit } = await confirmInFlight();

      await commit();
      await switchTo(rerender);
      expect(navigation.popTo).not.toHaveBeenCalled();
      await closeDappRequest(navigation);

      expect(navigation.popTo.mock.calls).toEqual([ACTIVITY]);
      expect(useToastStore.getState().toast?.message).toBe(SENT_LABEL);
    });
  });
});
