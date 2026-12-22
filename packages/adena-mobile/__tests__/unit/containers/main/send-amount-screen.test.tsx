import { InfiniteData, QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SendAmountScreen } from '../../../../src/containers/main/send-amount-screen';
import { AppError, AppErrorCode, TransactionPendingError } from '../../../../src/core/errors';
import { Activity, ActivityDirection, ActivityStatus, ActivityType } from '../../../../src/domain/activity';
import { FeeEstimate, GNO_FEE_POLICY } from '../../../../src/domain/fee';
import { Page } from '../../../../src/domain/nft';
import { Token, TokenType } from '../../../../src/domain/token';
import { BroadcastResult, SignedTransaction, SignerSequence, TransactionDraft, TransactionLookup } from '../../../../src/domain/transaction';
import {
  NOT_INCLUDED_MESSAGE,
  PENDING_NOTICE,
  PENDING_POLL_ATTEMPTS,
  PENDING_POLL_INTERVAL_MS,
  REPLACEABLE_NOTICE,
  UNCONFIRMED_NOTICE,
} from '../../../../src/hooks/use-pending-broadcast';
import { useWalletAssets } from '../../../../src/hooks/use-wallet-assets';
import { StorageKey } from '../../../../src/migration/storage-keys';
import { queryKeys } from '../../../../src/queries/query-keys';
import { ChainRegistry } from '../../../../src/repositories/chain/chain-registry';
import { GnoChainRepository } from '../../../../src/repositories/chain/gno/gno-chain.repository';
import { DEFAULT_GNO_BROADCAST_TIMEOUT_MS } from '../../../../src/repositories/chain/gno/gno-provider';
import { StoragePendingBroadcastRepository } from '../../../../src/repositories/pending-broadcast.repository';
import { AccountService } from '../../../../src/services/account.service';
import { KeyringSession } from '../../../../src/services/keyring-session';
import { PendingReconciliation, PREVIOUS_TRANSACTION_PENDING_MESSAGE, ReplacementTarget, TransactionService } from '../../../../src/services/transaction.service';
import { writeJson } from '../../../../src/storage/key-value-store';
import { MemoryKeyValueStore } from '../../../../src/storage/memory-key-value-store';
import { usePendingBroadcastStore } from '../../../../src/stores/pending-broadcast.store';
import { useToastStore } from '../../../../src/stores/toast.store';
import { journaling } from '../../../helpers/pending-journal';
import { ACCOUNT, createTestQueryClient, createWrapper, NETWORK } from '../../../helpers/query-wrapper';
import { createMockNavigation } from '../../../helpers/render-screen';
import { createSettlementFeed } from '../../../helpers/stack-navigation';

// The first render compiles the screen's modules, which is slow on CI without a transform cache.
jest.setTimeout(20_000);

jest.mock('../../../../src/hooks/use-wallet-assets', () => ({ useWalletAssets: jest.fn() }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const RECIPIENT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const GNOT: Token = { id: 'ugnot', networkId: NETWORK.id, family: NETWORK.family, type: TokenType.NATIVE, name: 'Gno.land', symbol: 'GNOT', decimals: 6, denom: 'ugnot', isNative: true };
const ESTIMATE: FeeEstimate = { gasUsed: '100000', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY };

const deferred = <T,>(): { promise: Promise<T>; resolve: (value: T) => void } => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });

  return { promise, resolve };
};

// Survives a simulated restart, which only resets the in-memory store.
let keyValueStore = new MemoryKeyValueStore();
// The wallet's live selection; a test changes it the way a dApp request switches networks.
let currentNetwork = NETWORK;
let currentAccount = ACCOUNT;
// The wallet's accounts; the send skips remembering a recipient that is one of them.
let ownAccounts: typeof ACCOUNT[] = [];

const walletAssets = (network = NETWORK, prices?: Record<string, unknown>) => ({
  account: ACCOUNT,
  network,
  tokens: [],
  allTokens: [],
  assets: [{ token: GNOT, amount: '100000000', quantityLabel: '100 GNOT', trend: 'neutral', usdValue: null, loading: false }],
  portfolio: null,
  prices,
  error: null,
  loading: false,
  refreshing: false,
  refetch: jest.fn(),
} as unknown as ReturnType<typeof useWalletAssets>);

// The route under the send screen: the recipient step, or e.g. a profile the send started from.
let routeBelow = 'SendRecipient';

const setup = async (prices?: Record<string, unknown>, params: Record<string, unknown> = {}, client?: QueryClient) => {
  jest.mocked(useWalletAssets).mockReturnValue(walletAssets(NETWORK, prices));
  const createTransferDraft = jest.fn(async ({ amount, memo }: { amount: string; memo: string }): Promise<TransactionDraft> => (
    { networkId: NETWORK.id, chainId: NETWORK.chainId, messages: [{ amount }], fee: { gasWanted: '0', gasFee: '' }, memo }));
  const settlements = createSettlementFeed();
  const transactionService = {
    createTransferDraft,
    estimateFee: jest.fn(async () => ESTIMATE),
    estimateTransferFee: jest.fn(async (..._args: unknown[]) => ESTIMATE),
    maxTransferAmount: jest.fn(),
    assertSufficientFunds: jest.fn(async (..._args: unknown[]) => undefined),
    signAndBroadcast: jest.fn(async (_draft: TransactionDraft, ..._rest: unknown[]): Promise<BroadcastResult> => ({ hash: 'h', height: '1', committed: true })),
    reconcilePending: jest.fn(async (..._args: unknown[]): Promise<PendingReconciliation> => ({ status: 'pending', settled: [] })),
    // The token the chain reports; the listed one unless a test overrides it.
    prepareTransfer: jest.fn(async (input: { token: Token; amount: string; memo: string }): Promise<{ draft: TransactionDraft; token: Token }> => ({ draft: await createTransferDraft(input), token: input.token })),
    onPendingSettled: settlements.onPendingSettled,
    verifyReplacement: jest.fn((target?: ReplacementTarget, ..._rest: unknown[]) => target),
  };
  const recentRecipientService = { record: jest.fn() };
  const pendingBroadcastRepository = new StoragePendingBroadcastRepository(keyValueStore);
  const { Wrapper } = createWrapper({
    transactionService: { ...transactionService, signAndBroadcast: journaling(transactionService.signAndBroadcast, pendingBroadcastRepository) },
    pendingBroadcastRepository,
    accountService: { getAccounts: () => ownAccounts, getAddress: () => 'g1self', getCurrentAccount: () => currentAccount },
    networkService: { getCurrentNetwork: () => currentNetwork },
    addressBookService: { findByAddress: () => undefined },
    recentRecipientService,
    walletService: { confirmTransactionBiometrics: async () => undefined },
  }, client);
  const route = { key: 'SendAmount', name: 'SendAmount', params: { toAddress: RECIPIENT, ...params } };
  const navigation = createMockNavigation();

  navigation.getState.mockImplementation(() => ({ routes: [{ key: 'Main', name: 'Main' }, { key: 'below', name: routeBelow }, route] }));
  const Screen = SendAmountScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

  const tree = (): React.ReactElement => (
    <SafeAreaProvider initialMetrics={metrics}>
      <Wrapper><Screen navigation={navigation} route={route} /></Wrapper>
    </SafeAreaProvider>
  );
  const { rerender } = await render(tree());

  return { transactionService, navigation, route, settlements, recentRecipientService, rerender: () => rerender(tree()) };
};

describe('SendAmountScreen', () => {
  beforeEach(() => {
    routeBelow = 'SendRecipient';
    keyValueStore = new MemoryKeyValueStore();
    currentNetwork = NETWORK;
    currentAccount = ACCOUNT;
    ownAccounts = [];
    usePendingBroadcastStore.setState({ entries: {} });
  });

  // Let query notifications scheduled on a timer land before the tree unmounts.
  afterEach(() => act(() => new Promise<void>((done) => {
    setTimeout(done, 0);
  })));

  it('drops an estimate that finishes after the amount was edited', async () => {
    const { transactionService } = await setup();
    const slow = deferred<FeeEstimate>();

    transactionService.estimateFee.mockImplementationOnce(() => slow.promise);
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '2' }));
    await act(async () => slow.resolve(ESTIMATE));

    expect(screen.queryByText(/^Send [0-9]/)).toBeNull();

    await fireEvent.press(screen.getByTestId('send-review'));
    expect(await screen.findByRole('button', { name: 'Send 12 GNOT' })).toBeTruthy();
    await fireEvent.press(screen.getByTestId('review-confirm'));

    expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
    expect(transactionService.signAndBroadcast.mock.calls[0][0].messages).toEqual([{ amount: '12000000' }]);
    // Claimed on signing, so a reconcile settling it mid-broadcast still reaches this screen.
    expect(transactionService.signAndBroadcast.mock.calls[0][3]).toMatchObject({ onSigned: expect.any(Function) });
    expect(transactionService.assertSufficientFunds.mock.calls[0][3]).toEqual({ token: GNOT, amount: '12000000' });
  });

  it('drops an estimate that finishes after the memo was edited', async () => {
    const { transactionService } = await setup();
    const slow = deferred<FeeEstimate>();

    transactionService.estimateFee.mockImplementationOnce(() => slow.promise);
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    await fireEvent.press(screen.getByRole('button', { name: 'Memo, Optional' }));
    await fireEvent.changeText(screen.getByLabelText('Memo (optional)'), 'invoice 7');
    await act(async () => slow.resolve(ESTIMATE));

    expect(screen.queryByText(/^Send [0-9]/)).toBeNull();
  });

  it('keeps formatting the fee with the reviewed network after the current network is reloaded', async () => {
    const { rerender } = await setup();

    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    await screen.findByTestId('review-confirm');
    jest.mocked(useWalletAssets).mockReturnValue(walletAssets({ ...NETWORK, feeToken: { id: 'ufoo', symbol: 'FOO', denom: 'ufoo', decimals: 6 } }));
    await rerender();

    expect(screen.getByText(/^0\.\d+ GNOT$/)).toBeTruthy();
    expect(screen.queryByText(/ FOO$/)).toBeNull();
  });

  it('shows fiat estimates from the cached prices and goes back to change the recipient', async () => {
    const { navigation } = await setup({ 'ugnot:gno-test': { tokenId: 'ugnot', networkId: NETWORK.id, usd: 2, change24h: null } });

    expect(screen.getByText('$0.00')).toBeTruthy();
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '3' }));
    expect(screen.getByText('$6.00')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Recipient, g1jg8m...fvsqf5' }));
    expect(navigation.goBack).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('send-review'));
    expect(await screen.findByRole('button', { name: 'Send 3 GNOT' })).toBeTruthy();
    expect(screen.getByText('$6.00')).toBeTruthy();
    // The fee is priced in USD too.
    expect(screen.getByText('<$0.01')).toBeTruthy();
  });

  it('discloses an unestimated storage deposit in the review', async () => {
    const { transactionService } = await setup();

    transactionService.estimateFee.mockResolvedValueOnce({ ...ESTIMATE, storageDepositUnknown: true });
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));

    expect(await screen.findByText('Storage deposit not estimated')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('review-confirm'));
    expect(transactionService.assertSufficientFunds.mock.calls[0][4]).toBeNull();
  });

  it('broadcasts once when confirm is pressed twice before a re-render', async () => {
    const { transactionService, navigation, recentRecipientService } = await setup();

    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    const confirm = await screen.findByTestId('review-confirm');
    const broadcast = deferred<BroadcastResult>();

    transactionService.signAndBroadcast.mockImplementationOnce(() => broadcast.promise);
    await fireEvent.press(confirm);
    await fireEvent.press(confirm);
    await act(async () => broadcast.resolve({ hash: 'h', height: '1', committed: true }));

    expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
    expect(navigation.popTo).toHaveBeenCalledTimes(1);
    expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet', params: { tab: 'activity' } });
    expect(useToastStore.getState().toast).toMatchObject({ message: 'Sent 1 GNOT to g1jg8m...fvsqf5', tone: 'success', placement: 'top' });
    expect(recentRecipientService.record).toHaveBeenCalledTimes(1);
    expect(recentRecipientService.record).toHaveBeenCalledWith(NETWORK, RECIPIENT);
  });

  it('remembers the recipient only once the node accepted the send', async () => {
    const { transactionService, recentRecipientService } = await setup();

    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    const confirm = await screen.findByTestId('review-confirm');

    // A failed broadcast sent nothing.
    transactionService.signAndBroadcast.mockRejectedValueOnce(new Error('rejected'));
    await fireEvent.press(confirm);
    await act(async () => undefined);
    expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
    expect(recentRecipientService.record).not.toHaveBeenCalled();

    // Accepted into the mempool but not committed yet: the node has the send, so it counts.
    transactionService.signAndBroadcast.mockResolvedValueOnce({ hash: 'SYNC', height: '0', committed: false });
    await fireEvent.press(await screen.findByTestId('review-confirm'));
    await act(async () => undefined);
    expect(recentRecipientService.record).toHaveBeenCalledTimes(1);
    expect(recentRecipientService.record).toHaveBeenCalledWith(NETWORK, RECIPIENT);
  });

  it('does not remember a recipient that is one of the wallet\'s own accounts', async () => {
    ownAccounts = [ACCOUNT];
    const { recentRecipientService, navigation } = await setup(undefined, { toAddress: 'g1self' });

    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    await fireEvent.press(await screen.findByTestId('review-confirm'));
    await act(async () => undefined);

    expect(navigation.popTo).toHaveBeenCalledTimes(1);
    expect(recentRecipientService.record).not.toHaveBeenCalled();
  });

  it('still finishes the send when remembering the recipient fails', async () => {
    const { recentRecipientService, navigation, transactionService } = await setup();

    recentRecipientService.record.mockImplementation(() => {
      throw new Error('storage full');
    });
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    await fireEvent.press(await screen.findByTestId('review-confirm'));
    await act(async () => undefined);

    expect(navigation.popTo).toHaveBeenCalledTimes(1);
    expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
  });

  it('shows the estimated network fee above the keypad in USD when priced', async () => {
    const { transactionService } = await setup({ 'ugnot:gno-test': { tokenId: 'ugnot', networkId: NETWORK.id, usd: 2, change24h: null } });

    expect(await screen.findByText('<$0.01')).toBeTruthy();
    expect(screen.getByText('Network fee')).toBeTruthy();
    expect(transactionService.estimateTransferFee).toHaveBeenCalledWith({ account: ACCOUNT, network: NETWORK, token: GNOT, toAddress: RECIPIENT });
  });

  it('shows the estimated network fee in GNOT without a price, without simulating the review', async () => {
    const { transactionService } = await setup();

    expect(await screen.findByText('0.00011 GNOT')).toBeTruthy();
    expect(transactionService.estimateFee).not.toHaveBeenCalled();
  });

  it('counts previous transfers to the recipient from the cached history', async () => {
    const client = createTestQueryClient();
    const sent = (hash: string, to: string, status: ActivityStatus = ActivityStatus.SUCCESS): Activity => (
      { hash, type: ActivityType.TRANSFER, title: 'Sent', status, direction: ActivityDirection.OUT, to });
    const history: InfiniteData<Page<Activity>> = {
      pages: [{ items: [sent('a', RECIPIENT), sent('b', 'g1other'), sent('c', RECIPIENT), sent('d', RECIPIENT, ActivityStatus.FAIL)], cursor: null, hasNext: false }],
      pageParams: [null],
    };

    client.setQueryData(queryKeys.activities(NETWORK.id, ACCOUNT.id, 'all'), history);
    await setup(undefined, {}, client);

    expect(screen.getByText('2 previous transfers')).toBeTruthy();
    expect(screen.queryByText('g1jg8m...fvsqf5')).toBeNull();
  });

  it('keeps the short address when no history is cached', async () => {
    await setup();

    expect(screen.getByText('g1jg8m...fvsqf5')).toBeTruthy();
    expect(screen.queryByText(/previous transfer/)).toBeNull();
  });

  it('closes the review instead of the screen on Android back and turns off the iOS swipe while reviewing', async () => {
    type BeforeRemove = (event: { data: { action: { type: string } }; preventDefault: () => void }) => void;
    const { navigation } = await setup();
    const beforeRemove = (): BeforeRemove => (navigation.addListener.mock.calls as unknown as [string, BeforeRemove][])
      .filter(([event]) => event === 'beforeRemove').at(-1)![1];

    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    await screen.findByTestId('review-confirm');
    expect(navigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false });

    // A native dismissal of the whole flow is not intercepted.
    const dismiss = jest.fn();

    beforeRemove()({ data: { action: { type: 'POP' } }, preventDefault: dismiss });
    expect(dismiss).not.toHaveBeenCalled();

    const preventDefault = jest.fn();

    await act(async () => beforeRemove()({ data: { action: { type: 'GO_BACK' } }, preventDefault }));
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('review-confirm')).toBeNull();
    expect(screen.getByTestId('send-review')).toBeTruthy();
    expect(navigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });

    const leave = jest.fn();

    beforeRemove()({ data: { action: { type: 'GO_BACK' } }, preventDefault: leave });
    expect(leave).not.toHaveBeenCalled();
  });

  const confirmOnce = async (transactionService: Awaited<ReturnType<typeof setup>>['transactionService'], error: unknown): Promise<void> => {
    transactionService.signAndBroadcast.mockRejectedValueOnce(error);
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    await fireEvent.press(await screen.findByTestId('review-confirm'));
  };

  describe('when the broadcast outcome is unknown', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('closes the review and blocks a re-send until the tx hash is found committed', async () => {
      const { transactionService, navigation, recentRecipientService } = await setup();

      await confirmOnce(transactionService, new TransactionPendingError('ABC'));
      // The outcome is unknown, so the recipient is not remembered yet.
      expect(recentRecipientService.record).not.toHaveBeenCalled();

      expect(screen.queryByTestId('review-confirm')).toBeNull();
      expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(transactionService.estimateFee).toHaveBeenCalledTimes(1);

      transactionService.reconcilePending.mockResolvedValueOnce({ status: 'pending', settled: [] }).mockResolvedValueOnce({ status: 'none', settled: [{ id: 'ABC', status: 'committed', hash: 'ABC' }] });
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS * 2));

      expect(transactionService.reconcilePending).toHaveBeenCalledWith(ACCOUNT, NETWORK);
      expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
      expect(navigation.popTo).toHaveBeenCalledTimes(1);
      // Remembered once the commit is found.
      expect(recentRecipientService.record).toHaveBeenCalledTimes(1);
      expect(recentRecipientService.record).toHaveBeenCalledWith(NETWORK, RECIPIENT);
    });

    it('leaves only after a dApp request covering the screen closes when the tx commits', async () => {
      const { transactionService, navigation, settlements } = await setup();

      await confirmOnce(transactionService, new TransactionPendingError('ABC'));
      const { routes } = navigation.getState();

      // A dApp request is pushed over the screen.
      navigation.isFocused.mockReturnValue(false);
      navigation.getState.mockReturnValue({ routes: [...routes, { key: 'over', name: 'DappRequest' }] });
      // A dApp approval reconciles first and settles this screen's tx while its sheet is on top.
      await act(async () => settlements.publish({ accountId: ACCOUNT.id, chainId: NETWORK.chainId, settled: [{ id: 'ABC', status: 'committed', hash: 'ABC' }] }));

      expect(navigation.popTo).not.toHaveBeenCalled();
      navigation.isFocused.mockReturnValue(true);
      navigation.getState.mockReturnValue({ routes });
      await act(async () => navigation.emit('focus'));
      expect(navigation.popTo).toHaveBeenCalledTimes(1);
      expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet', params: { tab: 'activity' } });
    });

    it('allows a retry once the tx is found failed', async () => {
      const { transactionService } = await setup();

      await confirmOnce(transactionService, new TransactionPendingError('ABC'));
      transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'ABC', status: 'failed', hash: 'ABC' }] });
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

      expect(screen.queryByText(PENDING_NOTICE)).toBeNull();
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(await screen.findByTestId('review-confirm')).toBeTruthy();
    });

    const exhaustPolling = async (): Promise<void> => {
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS * PENDING_POLL_ATTEMPTS));
    };

    it('keeps blocking a new send after polling gives up', async () => {
      const { transactionService } = await setup();

      await confirmOnce(transactionService, new TransactionPendingError('ABC'));
      await exhaustPolling();

      expect(transactionService.reconcilePending).toHaveBeenCalledTimes(PENDING_POLL_ATTEMPTS);
      expect(screen.getByText(UNCONFIRMED_NOTICE)).toBeTruthy();
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(transactionService.estimateFee).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('review-confirm')).toBeNull();
      expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
    });

    it('keeps the block across leaving and reopening the screen, and rechecks on reopen', async () => {
      const first = await setup();

      await confirmOnce(first.transactionService, new TransactionPendingError('ABC'));
      await exhaustPolling();
      await screen.unmount();

      const { transactionService, navigation } = await setup();

      expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(transactionService.estimateFee).not.toHaveBeenCalled();

      transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'ABC', status: 'committed', hash: 'ABC' }] });
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

      expect(transactionService.reconcilePending).toHaveBeenCalledWith(ACCOUNT, NETWORK);
      expect(usePendingBroadcastStore.getState().entries).toEqual({});
      // This screen did not send it, so it only reports the outcome.
      expect(navigation.popTo).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast?.message).toBe('Your previous transaction was confirmed.');
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(await screen.findByTestId('review-confirm')).toBeTruthy();
    });

    it('allows a new send once a recheck finds the tx failed', async () => {
      const first = await setup();

      await confirmOnce(first.transactionService, new TransactionPendingError('ABC'));
      await exhaustPolling();
      await screen.unmount();

      const { transactionService } = await setup();

      transactionService.reconcilePending.mockResolvedValueOnce({ status: 'pending', settled: [] }).mockResolvedValueOnce({ status: 'none', settled: [{ id: 'ABC', status: 'failed', hash: 'ABC' }] });
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS * 2));

      expect(screen.queryByText(PENDING_NOTICE)).toBeNull();
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(await screen.findByTestId('review-confirm')).toBeTruthy();
    });

    const restart = async (): Promise<void> => {
      await screen.unmount();
      usePendingBroadcastStore.setState({ entries: {} });
    };

    it('keeps a re-send blocked after an app restart until the persisted hash is found committed', async () => {
      const first = await setup();
      const repository = new StoragePendingBroadcastRepository(keyValueStore);

      await confirmOnce(first.transactionService, new TransactionPendingError('ABC'));
      expect(repository.list(ACCOUNT.id, NETWORK.chainId)[0]).toMatchObject({ hashes: ['ABC'], accountId: ACCOUNT.id, chainId: NETWORK.chainId });
      await restart();

      const { transactionService, navigation } = await setup();

      expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(transactionService.estimateFee).not.toHaveBeenCalled();

      transactionService.reconcilePending.mockResolvedValueOnce({ status: 'pending', settled: [] }).mockResolvedValueOnce({ status: 'none', settled: [{ id: 'ABC', status: 'committed', hash: 'ABC' }] });
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS * 2));

      expect(transactionService.reconcilePending).toHaveBeenCalledWith(ACCOUNT, NETWORK);
      expect(repository.list(ACCOUNT.id, NETWORK.chainId)[0]).toBeUndefined();
      expect(navigation.popTo).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast?.message).toBe('Your previous transaction was confirmed.');
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(await screen.findByTestId('review-confirm')).toBeTruthy();
    });

    // The app is killed before the broadcast responds, so the screen never sees an error to track.
    it('keeps a re-send blocked after a restart while the broadcast response is still pending', async () => {
      const first = await setup();
      const response = deferred<BroadcastResult>();
      const chain = {
        signTransaction: async () => ({ encoded: 'AAAA' }),
        transactionHash: () => 'SIGNED',
        broadcastTransaction: jest.fn(() => response.promise),
      };
      const real = new TransactionService(
        { forNetwork: () => chain } as unknown as ChainRegistry,
        {} as AccountService,
        { withKeyPair: (_id: string, _index: number, task: (key: unknown) => unknown) => task({}) } as unknown as KeyringSession,
        new StoragePendingBroadcastRepository(keyValueStore),
      );

      first.transactionService.signAndBroadcast.mockImplementationOnce(draft => real.signAndBroadcast(draft, ACCOUNT, NETWORK));
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      await fireEvent.press(await screen.findByTestId('review-confirm'));
      expect(chain.broadcastTransaction).toHaveBeenCalledTimes(1);
      await restart();

      const { transactionService, navigation } = await setup();

      expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(transactionService.estimateFee).not.toHaveBeenCalled();
      expect(screen.queryByTestId('review-confirm')).toBeNull();

      transactionService.reconcilePending.mockResolvedValueOnce({ status: 'pending', settled: [] }).mockResolvedValueOnce({ status: 'none', settled: [{ id: 'SIGNED', status: 'committed', hash: 'SIGNED' }] });
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS * 2));

      expect(transactionService.reconcilePending).toHaveBeenCalledWith(ACCOUNT, NETWORK);
      expect(new StoragePendingBroadcastRepository(keyValueStore).list(ACCOUNT.id, NETWORK.chainId)[0]).toBeUndefined();
      expect(navigation.popTo).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(await screen.findByTestId('review-confirm')).toBeTruthy();

      // Settle the call left over from before the restart so nothing stays open.
      await act(async () => response.resolve({ hash: 'SIGNED', height: '1', committed: true }));
    });

    it('unblocks after a restart once the persisted hash is found failed', async () => {
      const first = await setup();

      await confirmOnce(first.transactionService, new TransactionPendingError('ABC'));
      await exhaustPolling();
      await restart();

      const { transactionService } = await setup();

      expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();
      transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'ABC', status: 'failed', hash: 'ABC' }] });
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

      expect(new StoragePendingBroadcastRepository(keyValueStore).list(ACCOUNT.id, NETWORK.chainId)[0]).toBeUndefined();
      expect(screen.queryByText(PENDING_NOTICE)).toBeNull();
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(await screen.findByTestId('review-confirm')).toBeTruthy();
    });

    // A real TransactionService over a fake chain whose first broadcast never returns (the app is killed).
    const realService = () => {
      const state = { sequence: '3', found: null as TransactionLookup, accountError: null as Error | null };
      const chain = {
        signTransaction: jest.fn(async (draft: TransactionDraft, _key: unknown, _network: unknown, pin?: SignerSequence): Promise<SignedTransaction> => {
          if (pin && pin.sequence !== state.sequence) {
            throw new AppError(AppErrorCode.PREVIOUS_TRANSACTION_PENDING, 'moved');
          }

          return { encoded: `${(draft.messages[0] as { amount: string }).amount}@${state.sequence}`, sequence: state.sequence, accountNumber: '7' };
        }),
        transactionHash: (signed: SignedTransaction) => `H:${signed.encoded}`,
        broadcastTransaction: jest.fn((): Promise<BroadcastResult> => new Promise<never>(() => undefined)),
        findTransaction: jest.fn(async () => state.found),
        getAccountSequence: jest.fn(async () => {
          if (state.accountError) {
            throw state.accountError;
          }

          return state.sequence;
        }),
      };
      const service = new TransactionService(
        { forNetwork: () => chain } as unknown as ChainRegistry,
        { getAddress: () => 'g1self' } as unknown as AccountService,
        { withKeyPair: (_id: string, _index: number, task: (key: unknown) => unknown) => task({}) } as unknown as KeyringSession,
        new StoragePendingBroadcastRepository(keyValueStore),
      );

      return { state, chain, service };
    };

    const delegateTo = (mock: Awaited<ReturnType<typeof setup>>['transactionService'], service: TransactionService): void => {
      mock.signAndBroadcast.mockImplementation((draft, _account, _network, options) => service.signAndBroadcast(draft, ACCOUNT, NETWORK, options as never));
      mock.reconcilePending.mockImplementation(() => service.reconcilePending(ACCOUNT, NETWORK));
      mock.verifyReplacement.mockImplementation(target => service.verifyReplacement(target, ACCOUNT, NETWORK));
    };

    const killedBeforeBroadcast = async () => {
      const first = await setup();
      const real = realService();

      delegateTo(first.transactionService, real.service);
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      await fireEvent.press(await screen.findByTestId('review-confirm'));
      expect(real.chain.broadcastTransaction).toHaveBeenCalledTimes(1);
      await restart();

      const second = await setup();

      delegateTo(second.transactionService, real.service);
      return { ...second, ...real };
    };

    // The real Gno adapter over a node that takes the broadcast and never answers.
    const silentNode = async () => {
      const first = await setup();
      const real = realService();
      const gno = new GnoChainRepository(async () => ({ sendTransaction: () => new Promise<never>(() => undefined) }) as never);

      real.chain.broadcastTransaction.mockImplementation(() => gno.broadcastTransaction({ encoded: 'AAAA' }, NETWORK));
      delegateTo(first.transactionService, real.service);
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      await fireEvent.press(await screen.findByTestId('review-confirm'));
      expect(real.chain.broadcastTransaction).toHaveBeenCalledTimes(1);

      return { ...first, ...real };
    };

    it('leaves the sending review once the broadcast wait ends, and blocks a re-send', async () => {
      const { chain, transactionService } = await silentNode();

      await act(() => jest.advanceTimersByTimeAsync(DEFAULT_GNO_BROADCAST_TIMEOUT_MS - 1));
      expect(screen.getByTestId('review-confirm')).toBeTruthy();
      expect(screen.queryByText(PENDING_NOTICE)).toBeNull();

      await act(() => jest.advanceTimersByTimeAsync(1));

      expect(screen.queryByTestId('review-confirm')).toBeNull();
      expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();
      expect(new StoragePendingBroadcastRepository(keyValueStore).list(ACCOUNT.id, NETWORK.chainId)[0]).toMatchObject({ hashes: ['H:1000000@3'] });
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(screen.queryByTestId('review-confirm')).toBeNull();
      expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
      expect(chain.broadcastTransaction).toHaveBeenCalledTimes(1);
    });

    it('keeps the send blocked when the screen was left while the broadcast was still waiting', async () => {
      const { chain } = await silentNode();

      await restart();
      await act(() => jest.advanceTimersByTimeAsync(DEFAULT_GNO_BROADCAST_TIMEOUT_MS));

      const { transactionService } = await setup();

      expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(screen.queryByTestId('review-confirm')).toBeNull();
      expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
      expect(chain.broadcastTransaction).toHaveBeenCalledTimes(1);
    });

    it('allows only a pinned resend after a restart while the sequence is unchanged', async () => {
      const { chain, transactionService } = await killedBeforeBroadcast();

      expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));
      expect(screen.getByText(REPLACEABLE_NOTICE)).toBeTruthy();

      chain.broadcastTransaction.mockResolvedValueOnce({ hash: 'H:2000000@3', height: '9', committed: true });
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '2' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      await fireEvent.press(await screen.findByTestId('review-confirm'));

      expect(transactionService.signAndBroadcast.mock.calls[0][3]).toEqual({
        replacePending: { accountId: ACCOUNT.id, chainId: NETWORK.chainId, records: [expect.objectContaining({ hashes: ['H:1000000@3'] })], pin: { sequence: '3', accountNumber: '7' } },
        beforeSign: expect.any(Function),
        onSigned: expect.any(Function),
      });
      expect(chain.signTransaction).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), NETWORK, { sequence: '3', accountNumber: '7' }, expect.any(Function));
      expect(chain.broadcastTransaction).toHaveBeenCalledTimes(2);
      expect(new StoragePendingBroadcastRepository(keyValueStore).list(ACCOUNT.id, NETWORK.chainId)[0]).toBeUndefined();
    });

    it('refuses a reviewed replacement once the reviewed tx settled and a new send took the next sequence', async () => {
      const { state, chain } = await killedBeforeBroadcast();
      const repository = new StoragePendingBroadcastRepository(keyValueStore);

      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '2' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      await screen.findByTestId('review-confirm');

      // While the review is open the original commits and another screen sends a tx that is still unknown.
      repository.remove(ACCOUNT.id, NETWORK.chainId, 'H:1000000@3');
      state.sequence = '4';
      repository.add({ hashes: ['NEW'], accountId: ACCOUNT.id, chainId: NETWORK.chainId, createdAt: Date.now(), sequence: '4', accountNumber: '7' });
      await fireEvent.press(screen.getByTestId('review-confirm'));

      expect(await screen.findByText(PREVIOUS_TRANSACTION_PENDING_MESSAGE)).toBeTruthy();
      expect(chain.signTransaction).toHaveBeenCalledTimes(1);
      expect(chain.broadcastTransaction).toHaveBeenCalledTimes(1);
      expect(repository.list(ACCOUNT.id, NETWORK.chainId).map(record => record.hashes)).toEqual([['NEW']]);
    });

    it('never reviews or signs a replacement whose pending tx was replaced while the review was being prepared', async () => {
      const { state, chain, transactionService } = await killedBeforeBroadcast();
      const repository = new StoragePendingBroadcastRepository(keyValueStore);
      const slow = deferred<FeeEstimate>();

      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));
      expect(screen.getByText(REPLACEABLE_NOTICE)).toBeTruthy();
      transactionService.estimateFee.mockImplementationOnce(() => slow.promise);
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '2' }));
      await fireEvent.press(screen.getByTestId('send-review'));

      // While fees are estimated the original commits and another screen sends a tx that is still unknown.
      repository.remove(ACCOUNT.id, NETWORK.chainId, 'H:1000000@3');
      state.sequence = '4';
      repository.add({ hashes: ['NEW'], accountId: ACCOUNT.id, chainId: NETWORK.chainId, createdAt: Date.now(), sequence: '4', accountNumber: '7' });
      await act(async () => slow.resolve(ESTIMATE));

      expect(await screen.findByText(PREVIOUS_TRANSACTION_PENDING_MESSAGE)).toBeTruthy();
      expect(screen.queryByTestId('review-confirm')).toBeNull();
      expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
      expect(chain.signTransaction).toHaveBeenCalledTimes(1);
      expect(chain.broadcastTransaction).toHaveBeenCalledTimes(1);
      expect(repository.list(ACCOUNT.id, NETWORK.chainId).map(record => record.hashes)).toEqual([['NEW']]);
    });

    it('clears the block and allows a normal send once the sequence advanced without the tx', async () => {
      const { state, chain, transactionService } = await killedBeforeBroadcast();

      state.sequence = '4';
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

      expect(useToastStore.getState().toast?.message).toBe(NOT_INCLUDED_MESSAGE);
      expect(screen.queryByText(PENDING_NOTICE)).toBeNull();
      chain.broadcastTransaction.mockResolvedValueOnce({ hash: 'h', height: '9', committed: true });
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      await fireEvent.press(await screen.findByTestId('review-confirm'));
      expect(transactionService.signAndBroadcast.mock.calls[0][3]).toEqual({ replacePending: undefined, beforeSign: expect.any(Function), onSigned: expect.any(Function) });
      expect(transactionService.verifyReplacement).toHaveBeenLastCalledWith(undefined, ACCOUNT, NETWORK);
      expect(chain.signTransaction).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), NETWORK, undefined, expect.any(Function));
    });

    it('stays blocked while the reconcile lookups fail', async () => {
      const { state, transactionService } = await killedBeforeBroadcast();

      state.sequence = '4';
      state.accountError = new Error('socket hang up');
      await exhaustPolling();

      expect(screen.getByText(UNCONFIRMED_NOTICE)).toBeTruthy();
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(transactionService.estimateFee).not.toHaveBeenCalled();
      expect(new StoragePendingBroadcastRepository(keyValueStore).list(ACCOUNT.id, NETWORK.chainId)[0]).toBeDefined();
    });

    it('reports a committed original as confirmed after a restart', async () => {
      const { state, navigation } = await killedBeforeBroadcast();

      state.found = 'committed';
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

      expect(useToastStore.getState().toast?.message).toBe('Your previous transaction was confirmed.');
      expect(navigation.popTo).not.toHaveBeenCalled();
      expect(new StoragePendingBroadcastRepository(keyValueStore).list(ACCOUNT.id, NETWORK.chainId)[0]).toBeUndefined();
    });

    it('shows a generic banner when another hash of the same record commits', async () => {
      const { transactionService, navigation } = await setup();

      // The replacement was broadcast, but the original it shares a record with lands first.
      transactionService.signAndBroadcast.mockResolvedValueOnce({ hash: 'SYNC', height: '0', committed: false });
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      await fireEvent.press(await screen.findByTestId('review-confirm'));
      transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'SYNC', status: 'committed', hash: 'ORIGINAL' }] });
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

      expect(navigation.popTo).toHaveBeenCalledTimes(1);
      expect(useToastStore.getState().toast).toMatchObject({ message: 'Transaction confirmed', placement: 'top' });
    });

    it('waits for a tx the node only accepted into the mempool instead of reporting it confirmed', async () => {
      const { transactionService, navigation } = await setup();

      transactionService.signAndBroadcast.mockResolvedValueOnce({ hash: 'SYNC', height: '0', committed: false });
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      await fireEvent.press(await screen.findByTestId('review-confirm'));

      expect(navigation.popTo).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast?.message).toBe('Transaction sent. Waiting for confirmation.');
      expect(screen.queryByTestId('review-confirm')).toBeNull();
      expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();
      expect(new StoragePendingBroadcastRepository(keyValueStore).list(ACCOUNT.id, NETWORK.chainId)[0]?.hashes).toEqual(['SYNC']);

      transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'SYNC', status: 'committed', hash: 'SYNC' }] });
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

      expect(navigation.popTo).toHaveBeenCalledTimes(1);
      // The confirmation arrives after the review closed but still names what was sent.
      expect(useToastStore.getState().toast).toMatchObject({ message: 'Sent 1 GNOT to g1jg8m...fvsqf5', placement: 'top' });
    });

    it('remembers a send accepted into the mempool once, so its commit does not move it up again', async () => {
      const { transactionService, navigation, recentRecipientService } = await setup();

      transactionService.signAndBroadcast.mockResolvedValueOnce({ hash: 'SYNC', height: '0', committed: false });
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      await fireEvent.press(await screen.findByTestId('review-confirm'));
      expect(recentRecipientService.record).toHaveBeenCalledTimes(1);

      transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'SYNC', status: 'committed', hash: 'SYNC' }] });
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

      expect(navigation.popTo).toHaveBeenCalledTimes(1);
      expect(recentRecipientService.record).toHaveBeenCalledTimes(1);
      expect(recentRecipientService.record).toHaveBeenCalledWith(NETWORK, RECIPIENT);
    });

    describe('when a pending send is replaced', () => {
      const OTHER = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj';

      // The send to RECIPIENT is left pending as ORIGINAL (unknown, or only accepted into the mempool) and found
      // replaceable; the replacement goes to `toAddress` and ends with `outcome`.
      const replaceWith = async (toAddress: string, outcome: BroadcastResult | Error, original: 'unknown' | 'accepted' = 'unknown') => {
        const env = await setup();
        const repository = new StoragePendingBroadcastRepository(keyValueStore);

        if (original === 'accepted') {
          env.transactionService.signAndBroadcast.mockResolvedValueOnce({ hash: 'ORIGINAL', height: '0', committed: false });
          await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
          await fireEvent.press(screen.getByTestId('send-review'));
          await fireEvent.press(await screen.findByTestId('review-confirm'));
        }
        else {
          await confirmOnce(env.transactionService, new TransactionPendingError('ORIGINAL'));
        }

        env.transactionService.reconcilePending.mockImplementation(async () => ({
          status: 'replaceable',
          target: { accountId: ACCOUNT.id, chainId: NETWORK.chainId, records: repository.list(ACCOUNT.id, NETWORK.chainId), pin: { sequence: '3', accountNumber: '7' } },
          settled: [],
        }));
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));
        expect(screen.getByText(REPLACEABLE_NOTICE)).toBeTruthy();

        env.route.params.toAddress = toAddress;
        await env.rerender();

        if (outcome instanceof Error) {
          env.transactionService.signAndBroadcast.mockRejectedValueOnce(outcome);
        }
        else {
          env.transactionService.signAndBroadcast.mockResolvedValueOnce(outcome);
        }

        await fireEvent.press(screen.getByTestId('send-review'));
        await fireEvent.press(await screen.findByTestId('review-confirm'));
        expect(env.transactionService.prepareTransfer).toHaveBeenLastCalledWith(expect.objectContaining({ toAddress }));
        expect(env.transactionService.signAndBroadcast).toHaveBeenCalledTimes(2);

        return env;
      };

      // One hash of the record (the original or its replacement) is found committed.
      const commit = async (transactionService: Awaited<ReturnType<typeof setup>>['transactionService'], hash: string): Promise<void> => {
        transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'ORIGINAL', status: 'committed', hash }] });
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));
      };

      it('remembers the original recipient, not the replacement\'s, when the original commits', async () => {
        const { transactionService, navigation, recentRecipientService } = await replaceWith(OTHER, new TransactionPendingError('REPLACEMENT'));

        expect(recentRecipientService.record).not.toHaveBeenCalled();
        await commit(transactionService, 'ORIGINAL');

        expect(navigation.popTo).toHaveBeenCalledTimes(1);
        expect(recentRecipientService.record).toHaveBeenCalledTimes(1);
        expect(recentRecipientService.record).toHaveBeenCalledWith(NETWORK, RECIPIENT);
      });

      it('remembers the replacement\'s recipient only when the replacement commits', async () => {
        const { transactionService, navigation, recentRecipientService } = await replaceWith(OTHER, new TransactionPendingError('REPLACEMENT'));

        await commit(transactionService, 'REPLACEMENT');

        expect(navigation.popTo).toHaveBeenCalledTimes(1);
        expect(recentRecipientService.record).toHaveBeenCalledTimes(1);
        expect(recentRecipientService.record).toHaveBeenCalledWith(NETWORK, OTHER);
      });

      it.each([
        ['the same recipient', RECIPIENT],
        ['another recipient', OTHER],
      ])('remembers the original recipient when a replacement to %s is rejected outright and the original commits', async (_label, toAddress) => {
        const { transactionService, navigation, recentRecipientService } = await replaceWith(toAddress, new AppError(AppErrorCode.TRANSACTION_FAILED, 'rejected'));

        expect(await screen.findByText('rejected')).toBeTruthy();
        await commit(transactionService, 'ORIGINAL');

        expect(navigation.popTo).toHaveBeenCalledTimes(1);
        expect(recentRecipientService.record).toHaveBeenCalledTimes(1);
        expect(recentRecipientService.record).toHaveBeenCalledWith(NETWORK, RECIPIENT);
      });

      // Re-signing the same draft at the same sequence gives the same hash.
      it.each([
        ['times out and the hash later commits', new TransactionPendingError('ORIGINAL'), true],
        ['commits', { hash: 'ORIGINAL', height: '9', committed: true }, false],
      ])('does not remember an accepted send again when an identical retry %s', async (_label, outcome, later) => {
        const { transactionService, navigation, recentRecipientService } = await replaceWith(RECIPIENT, outcome, 'accepted');

        if (later) {
          await commit(transactionService, 'ORIGINAL');
        }

        expect(navigation.popTo).toHaveBeenCalledTimes(1);
        expect(recentRecipientService.record).toHaveBeenCalledTimes(1);
        expect(recentRecipientService.record).toHaveBeenCalledWith(NETWORK, RECIPIENT);
      });
    });

    it('is blocked by a record of the previous version written for another network of the same chain', async () => {
      writeJson(keyValueStore, StorageKey.PENDING_BROADCASTS, {
        legacy: { hash: 'OLD', accountId: ACCOUNT.id, networkId: `custom:${NETWORK.chainId}:http://localhost:26657`, createdAt: 0 },
      });
      const { transactionService } = await setup();

      expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(transactionService.estimateFee).not.toHaveBeenCalled();
    });

    it('reports each of several records as it settles and stays blocked until none is left', async () => {
      const repository = new StoragePendingBroadcastRepository(keyValueStore);

      repository.add({ hashes: ['A'], accountId: ACCOUNT.id, chainId: NETWORK.chainId, createdAt: 1 });
      repository.add({ hashes: ['B'], accountId: ACCOUNT.id, chainId: NETWORK.chainId, createdAt: 2 });
      const { transactionService } = await setup();

      transactionService.reconcilePending
        .mockResolvedValueOnce({ status: 'pending', settled: [{ id: 'A', status: 'committed', hash: 'A' }] })
        .mockImplementationOnce(async () => {
          // The service drops a record whose sequence was consumed.
          repository.remove(ACCOUNT.id, NETWORK.chainId, 'B');
          return { status: 'none', settled: [{ id: 'B', status: 'not_included' }] };
        });
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

      expect(useToastStore.getState().toast?.message).toBe('Your previous transaction was confirmed.');
      expect(repository.list(ACCOUNT.id, NETWORK.chainId).map(record => record.id)).toEqual(['B']);
      expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();

      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));
      expect(useToastStore.getState().toast?.message).toBe(NOT_INCLUDED_MESSAGE);
      expect(screen.queryByText(PENDING_NOTICE)).toBeNull();
    });

    it('is not blocked by a pending tx of another account or chain', async () => {
      const repository = new StoragePendingBroadcastRepository(keyValueStore);

      repository.add({ hashes: ['OTHER-ACCOUNT'], accountId: 'acc-2', chainId: NETWORK.chainId, createdAt: 0 });
      repository.add({ hashes: ['OTHER-CHAIN'], accountId: ACCOUNT.id, chainId: 'other-chain', createdAt: 0 });
      const { transactionService } = await setup();

      expect(screen.queryByText(PENDING_NOTICE)).toBeNull();
      await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
      await fireEvent.press(screen.getByTestId('send-review'));
      expect(await screen.findByTestId('review-confirm')).toBeTruthy();
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));
      expect(transactionService.reconcilePending).not.toHaveBeenCalled();
    });
  });

  it('keeps the review open for a definitive rejection so the user can retry', async () => {
    const { transactionService } = await setup();

    await confirmOnce(transactionService, new AppError(AppErrorCode.TRANSACTION_FAILED, 'insufficient funds'));

    expect(await screen.findByText('insufficient funds')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('review-confirm'));
    expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(2);
  });

  it('shows and sends the recipient the reviewed draft was built for, even if the params change under it', async () => {
    const { transactionService, route, rerender } = await setup();
    const other = 'g1other0000000000000000000000000000000000';

    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    await screen.findByRole('button', { name: 'Send 1 GNOT' });
    expect(transactionService.prepareTransfer).toHaveBeenCalledWith(expect.objectContaining({ toAddress: RECIPIENT, amount: '1000000', token: GNOT }));

    route.params.toAddress = other;
    await rerender();

    expect(screen.getByLabelText(`To, ${RECIPIENT}`)).toBeTruthy();
    expect(screen.queryByLabelText(`To, ${other}`)).toBeNull();
    await fireEvent.press(screen.getByTestId('review-confirm'));

    const { draft: built } = await transactionService.prepareTransfer.mock.results[0].value;

    expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
    expect(transactionService.signAndBroadcast.mock.calls[0][0]).toMatchObject({ messages: built.messages, memo: built.memo });
    expect(useToastStore.getState().toast).toMatchObject({ message: 'Sent 1 GNOT to g1jg8m...fvsqf5' });
  });

  it('names the token in the review and the toast as the chain reports it', async () => {
    const FOO: Token = { id: 'gno.land/r/demo/foo.FOO', networkId: NETWORK.id, family: NETWORK.family, type: TokenType.GRC20, name: 'Foo', symbol: 'FAKE', decimals: 6, pkgPath: 'gno.land/r/demo/foo', isNative: false };
    const assets = walletAssets();
    const { transactionService } = await setup(undefined, { tokenId: FOO.id });

    jest.mocked(useWalletAssets).mockReturnValue({ ...assets, assets: [...assets.assets, { ...assets.assets[0], token: FOO, quantityLabel: '100 FAKE' }] });
    transactionService.prepareTransfer.mockImplementationOnce(async input => ({ draft: await transactionService.createTransferDraft(input), token: { ...input.token, symbol: 'FOO', name: 'Chain Foo' } }));
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));

    expect(await screen.findByRole('button', { name: 'Send 1 FOO' })).toBeTruthy();
    // The "You send" header names the verified token too, never the listed symbol.
    expect(within(screen.getByTestId('send-review-page')).getByText('FOO')).toBeTruthy();
    expect(within(screen.getByTestId('send-review-page')).queryByText('FAKE')).toBeNull();
    await fireEvent.press(screen.getByTestId('review-confirm'));
    expect(transactionService.assertSufficientFunds.mock.calls[0][3]).toMatchObject({ token: { id: FOO.id, symbol: 'FOO' }, amount: '1000000' });
    expect(useToastStore.getState().toast).toMatchObject({ message: 'Sent 1 FOO to g1jg8m...fvsqf5' });
  });

  it('keeps the review closed when the token cannot be verified against the chain', async () => {
    const FOO: Token = { id: 'gno.land/r/demo/foo.FOO', networkId: NETWORK.id, family: NETWORK.family, type: TokenType.GRC20, name: 'Foo', symbol: 'FOO', decimals: 6, pkgPath: 'gno.land/r/demo/foo', isNative: false };
    const assets = walletAssets();

    const { transactionService } = await setup(undefined, { tokenId: FOO.id });

    jest.mocked(useWalletAssets).mockReturnValue({ ...assets, assets: [...assets.assets, { ...assets.assets[0], token: FOO, quantityLabel: '100 FOO' }] });
    transactionService.prepareTransfer.mockRejectedValueOnce(new AppError(AppErrorCode.INVALID_TOKEN, 'FOO details don’t match the chain. Sending is blocked for this token.'));
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));

    expect(await screen.findByText('FOO details don’t match the chain. Sending is blocked for this token.')).toBeTruthy();
    expect(transactionService.prepareTransfer).toHaveBeenCalledWith(expect.objectContaining({ token: FOO, amount: '1000000' }));
    expect(screen.queryByTestId('review-confirm')).toBeNull();
    expect(transactionService.estimateFee).not.toHaveBeenCalled();
    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
  });

  it('reports a requested token that is not listed instead of sending the native coin', async () => {
    const { transactionService } = await setup(undefined, { tokenId: 'gno.land/r/demo/hidden' });

    expect(screen.getByText(/This token isn’t in your token list/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    expect(transactionService.prepareTransfer).not.toHaveBeenCalled();
  });

  it('goes back to the recipient step to change the recipient', async () => {
    const { navigation } = await setup();

    await fireEvent.press(await screen.findByRole('button', { name: /^Recipient, / }));

    expect(navigation.goBack).toHaveBeenCalledTimes(1);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('opens the recipient step in place of the send when it started from a profile', async () => {
    routeBelow = 'AccountProfile';
    const { navigation } = await setup();

    await fireEvent.press(await screen.findByRole('button', { name: /^Recipient, / }));

    expect(navigation.replace).toHaveBeenCalledWith('SendRecipient', undefined);
    expect(navigation.goBack).not.toHaveBeenCalled();
  });

  const LONG_PATH = 'gno.land/r/g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5/usdc';
  const GRC20 = { id: `${LONG_PATH}.USDC`, networkId: NETWORK.id, family: NETWORK.family, type: TokenType.GRC20, name: 'USD Coin', symbol: 'USDC', decimals: 6, pkgPath: LONG_PATH, isNative: false };

  // The chain's copy of a token never carries the wallet list's flags.
  const reviewToken = async (listEntry: Record<string, unknown>) => {
    const context = await setup(undefined, { tokenId: listEntry.id });
    const { listed: _listed, source: _source, visible: _visible, ...chainToken } = listEntry;

    context.transactionService.prepareTransfer.mockImplementation(async input => ({ draft: await context.transactionService.createTransferDraft(input), token: chainToken as unknown as Token }));
    jest.mocked(useWalletAssets).mockReturnValue({
      ...walletAssets(),
      allTokens: [listEntry],
      assets: [{ token: listEntry, amount: '100000000', quantityLabel: '100', trend: 'neutral', usdValue: null, loading: false }],
    } as unknown as ReturnType<typeof useWalletAssets>);
    await context.rerender();
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    await screen.findByTestId('review-confirm');
  };

  // The whole text is on screen: the label says the same and nothing truncates it.
  const expectIdentity = (identity: string): void => {
    const text = screen.getByText(identity);

    expect(text.props.numberOfLines).toBeUndefined();
    expect(text.props.ellipsizeMode).toBeUndefined();
    expect(screen.getByLabelText(`Token path, ${identity}, Unverified`)).toBeTruthy();
  };

  it.each(['discovered', 'custom'])('names the network and warns about a %s token outside the curated list', async (source) => {
    await reviewToken({ ...GRC20, source, visible: true });

    expect(screen.getByLabelText(`Network, ${NETWORK.chainName} ${NETWORK.networkName}`)).toBeTruthy();
    expectIdentity(GRC20.id);
    expect(screen.getByText('Unverified')).toBeTruthy();
  });

  it.each(['gno.land/r/gnoswap/test_token/usdc', 'gno.land/r/evil/test_token/usdc'])('tells the look-alike %s apart by its full key', async (pkgPath) => {
    await reviewToken({ ...GRC20, id: `${pkgPath}.USDC`, pkgPath, source: 'discovered', visible: true });

    expectIdentity(`${pkgPath}.USDC`);
  });

  it('keeps the key suffix of a factory token', async () => {
    const pkgPath = 'gno.land/r/demo/defi/grc20factory';

    await reviewToken({ ...GRC20, id: `${pkgPath}.padv3.GNOMI`, pkgPath, source: 'discovered', visible: true });

    expectIdentity(`${pkgPath}.padv3.GNOMI`);
  });

  // The transfer is built from the id; pkgPath comes from the account API.
  it('shows the key the transfer calls when pkgPath names another realm', async () => {
    await reviewToken({ ...GRC20, id: 'gno.land/r/evil/usdc.USDC', pkgPath: 'gno.land/r/gnoswap/usdc', source: 'discovered', visible: true });

    expectIdentity('gno.land/r/evil/usdc.USDC');
    expect(screen.queryByText(/r\/gnoswap/)).toBeNull();
  });

  it('falls back to pkgPath when the id is not a registry key', async () => {
    await reviewToken({ ...GRC20, id: 'weird', source: 'discovered', visible: true });

    expectIdentity(LONG_PATH);
  });

  it.each([
    ['a curated token', { ...GRC20, source: 'discovered', visible: true, listed: true }],
    ['the native coin', GNOT as unknown as Record<string, unknown>],
  ])('shows the network but no token path for %s', async (_label, listEntry) => {
    await reviewToken(listEntry);

    expect(screen.getByLabelText(`Network, ${NETWORK.chainName} ${NETWORK.networkName}`)).toBeTruthy();
    expect(screen.queryByText('Token path')).toBeNull();
    expect(screen.queryByText('Unverified')).toBeNull();
  });

  const reviewOn = async (network: typeof NETWORK) => {
    const context = await setup();

    jest.mocked(useWalletAssets).mockReturnValue(walletAssets(network));
    await context.rerender();
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    await screen.findByTestId('review-confirm');
  };

  it('tells a custom network apart from a built-in one with the same name', async () => {
    await reviewOn({ ...NETWORK, isCustom: true, chainId: 'other-chain' });

    const name = `${NETWORK.chainName} ${NETWORK.networkName}`;

    expect(screen.getByLabelText(`Network, ${name}, Custom, chain ID other-chain`)).toBeTruthy();
    expect(screen.getByText('Custom · other-chain')).toBeTruthy();
  });

  it('shows a built-in network by name only', async () => {
    await reviewOn(NETWORK);

    expect(screen.getByLabelText(`Network, ${NETWORK.chainName} ${NETWORK.networkName}`)).toBeTruthy();
    expect(screen.queryByText(/^Custom · /)).toBeNull();
  });

  const listWith = (entry: Record<string, unknown>) => ({
    ...walletAssets(),
    allTokens: [entry],
    assets: [{ token: entry, amount: '100000000', quantityLabel: '100', trend: 'neutral', usdValue: null, loading: false }],
  } as unknown as ReturnType<typeof useWalletAssets>);

  it.each([
    ['delisted', true, false],
    ['listed', false, true],
  ])('follows the token list when the token is %s while the review is open', async (_label, before, after) => {
    const entry = { ...GRC20, source: 'discovered', visible: true };

    const context = await setup(undefined, { tokenId: GRC20.id });

    jest.mocked(useWalletAssets).mockReturnValue(listWith({ ...entry, listed: before }));
    await context.rerender();
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    await screen.findByTestId('review-confirm');
    expect(screen.queryByText('Unverified') === null).toBe(before);

    jest.mocked(useWalletAssets).mockReturnValue(listWith({ ...entry, listed: after }));
    await context.rerender();

    expect(screen.queryByText('Unverified') === null).toBe(after);
    expect(screen.queryByText(GRC20.id) === null).toBe(after);
  });

  it('uses the list as it is when a fee estimate finishes after a delisting', async () => {
    const entry = { ...GRC20, source: 'discovered', visible: true };
    const context = await setup(undefined, { tokenId: GRC20.id });
    const slow = deferred<FeeEstimate>();

    context.transactionService.estimateFee.mockImplementationOnce(() => slow.promise);
    jest.mocked(useWalletAssets).mockReturnValue(listWith({ ...entry, listed: true }));
    await context.rerender();
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '1' }));
    await fireEvent.press(screen.getByTestId('send-review'));
    jest.mocked(useWalletAssets).mockReturnValue(listWith(entry));
    await context.rerender();
    await act(async () => slow.resolve(ESTIMATE));
    await screen.findByTestId('review-confirm');

    expect(screen.getByText('Unverified')).toBeTruthy();
  });
});
