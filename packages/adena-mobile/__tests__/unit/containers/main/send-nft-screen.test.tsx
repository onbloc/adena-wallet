import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SendNftScreen } from '../../../../src/containers/main/send-nft-screen';
import { AppError, AppErrorCode, TransactionPendingError } from '../../../../src/core/errors';
import { FeeEstimate, GNO_FEE_POLICY } from '../../../../src/domain/fee';
import { NftCollection, NftItem } from '../../../../src/domain/nft';
import { BroadcastResult, TransactionDraft } from '../../../../src/domain/transaction';
import {
  PENDING_NOTICE,
  PENDING_POLL_ATTEMPTS,
  PENDING_POLL_INTERVAL_MS,
  REPLACEABLE_NOTICE,
  UNCONFIRMED_NOTICE,
} from '../../../../src/hooks/use-pending-broadcast';
import { GnoChainRepository } from '../../../../src/repositories/chain/gno/gno-chain.repository';
import { DEFAULT_GNO_BROADCAST_TIMEOUT_MS } from '../../../../src/repositories/chain/gno/gno-provider';
import { StoragePendingBroadcastRepository } from '../../../../src/repositories/pending-broadcast.repository';
import {
  PendingReconciliation,
  PREVIOUS_TRANSACTION_PENDING_MESSAGE,
  ReplacementTarget,
  sameReplacementTarget,
  SignAndBroadcastOptions,
} from '../../../../src/services/transaction.service';
import { MemoryKeyValueStore } from '../../../../src/storage/memory-key-value-store';
import { usePendingBroadcastStore } from '../../../../src/stores/pending-broadcast.store';
import { useSessionStore } from '../../../../src/stores/session.store';
import { useToastStore } from '../../../../src/stores/toast.store';
import { normalizeAddress } from '../../../../src/utils/address';
import { journaling } from '../../../helpers/pending-journal';
import { ACCOUNT, createWrapper, NETWORK } from '../../../helpers/query-wrapper';
import { createSettlementFeed, createStackNavigation } from '../../../helpers/stack-navigation';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const FIRST = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const SECOND = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj';
const ESTIMATE: FeeEstimate = { gasUsed: '100000', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY };
const COLLECTION: NftCollection = { id: 'c', packagePath: 'gno.land/r/demo/nft', name: 'Gnophers', symbol: 'GNO', ownedCount: 1, supportsTokenUri: false, supportsMetadata: false };
const ITEM: NftItem = { collectionId: 'c', packagePath: 'gno.land/r/demo/nft', nftId: '42', name: 'Gnopher', symbol: 'GNO' };
const OTHER_NETWORK = { ...NETWORK, id: 'other', feeToken: { id: 'ufoo', symbol: 'FOO', denom: 'ufoo', decimals: 6 } };
let currentNetwork = NETWORK;

// What is journaled now, pinned like the real service.
const journaledTarget = (repository: StoragePendingBroadcastRepository): ReplacementTarget => (
  { accountId: ACCOUNT.id, chainId: NETWORK.chainId, records: repository.list(ACCOUNT.id, NETWORK.chainId), pin: { sequence: '3', accountNumber: '7' } });

// A reconcile finding the journaled records off chain with their sequence still current.
const replaceable = (repository: StoragePendingBroadcastRepository): PendingReconciliation => (
  { status: 'replaceable', target: journaledTarget(repository), settled: [] });

const deferred = <T,>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });

  return { promise, resolve, reject };
};

const setup = async (extraParams: Record<string, unknown> = {}, ownAddress = 'g1self', repository = new StoragePendingBroadcastRepository(new MemoryKeyValueStore())) => {
  const nftService = {
    createTransferDraft: jest.fn((_account: unknown, _network: unknown, _item: unknown, toAddress: string): TransactionDraft => (
      { networkId: NETWORK.id, chainId: NETWORK.chainId, messages: [{ toAddress }], fee: { gasWanted: '0', gasFee: '' }, memo: '' })),
    getTokenUri: jest.fn(),
  };
  const settlements = createSettlementFeed();
  const transactionService = {
    estimateFee: jest.fn(async () => ESTIMATE),
    assertSufficientFunds: jest.fn(async (..._args: unknown[]) => undefined),
    signAndBroadcast: jest.fn(async (_draft: TransactionDraft, ..._rest: unknown[]): Promise<BroadcastResult> => ({ hash: 'h', height: '1', committed: true })),
    reconcilePending: jest.fn(async (..._args: unknown[]): Promise<PendingReconciliation> => ({ status: 'pending', settled: [] })),
    verifyReplacement: jest.fn((target?: ReplacementTarget): ReplacementTarget | undefined => {
      if (target && !sameReplacementTarget(target, journaledTarget(repository))) {
        throw new AppError(AppErrorCode.PREVIOUS_TRANSACTION_PENDING, PREVIOUS_TRANSACTION_PENDING_MESSAGE);
      }

      return target;
    }),
    onPendingSettled: settlements.onPendingSettled,
  };
  const { Wrapper } = createWrapper({
    nftService,
    transactionService: { ...transactionService, signAndBroadcast: journaling(transactionService.signAndBroadcast, repository) },
    pendingBroadcastRepository: repository,
    accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT], getAddress: () => ownAddress },
    networkService: { getCurrentNetwork: () => currentNetwork, getNetworks: () => [NETWORK] },
    addressBookService: { getEntriesFor: () => [] },
    chainRegistry: { forNetwork: () => ({ normalizeAddress: (value: string) => normalizeAddress(value, 'g') }) },
    walletService: { confirmTransactionBiometrics: async () => undefined },
  });
  const navigation = createStackNavigation('SendNft');
  const route = { key: 'SendNft', name: 'SendNft', params: { collection: COLLECTION, item: ITEM, origin: { networkId: NETWORK.id, accountId: ACCOUNT.id }, ...extraParams } };
  const Screen = SendNftScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <Wrapper><Screen navigation={navigation} route={route} /></Wrapper>
    </SafeAreaProvider>,
  );

  return { transactionService, navigation, settlements, repository };
};

describe('SendNftScreen', () => {
  beforeEach(() => {
    currentNetwork = NETWORK;
    usePendingBroadcastStore.setState({ entries: {} });
  });

  it('scans into the recipient field and consumes the scanned param', async () => {
    const { navigation } = await setup({ scannedAddress: FIRST });

    expect(screen.getByPlaceholderText('Recipient address').props.value).toBe(FIRST);
    expect(navigation.setParams).toHaveBeenCalledWith({ scannedAddress: undefined });
    await fireEvent.press(screen.getByRole('button', { name: 'Scan QR code' }));
    expect(navigation.navigate).toHaveBeenCalledWith('QrScanner', { returnKey: 'SendNft' });
  });

  // Let query notifications scheduled on a timer land before the tree unmounts.
  afterEach(() => act(() => new Promise<void>((done) => {
    setTimeout(done, 0);
  })));

  it('never reviews or signs a recipient that was replaced while estimating', async () => {
    const { transactionService } = await setup();
    const slow = deferred<FeeEstimate>();
    const field = screen.getByPlaceholderText('Recipient address');

    transactionService.estimateFee.mockImplementationOnce(() => slow.promise);
    await fireEvent.changeText(field, FIRST);
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
    await fireEvent.changeText(field, SECOND);
    await act(async () => slow.resolve(ESTIMATE));

    expect(screen.queryByText('Review NFT transfer')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
    expect(await screen.findByText(SECOND)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('review-confirm'));

    expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
    expect(transactionService.signAndBroadcast.mock.calls[0][0].messages).toEqual([{ toAddress: SECOND }]);
  });

  it('broadcasts once when confirm is pressed twice before a re-render', async () => {
    const { transactionService, navigation } = await setup();

    await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
    const confirm = await screen.findByTestId('review-confirm');
    const broadcast = deferred<BroadcastResult>();

    transactionService.signAndBroadcast.mockImplementationOnce(() => broadcast.promise);
    await fireEvent.press(confirm);
    await fireEvent.press(confirm);
    await act(async () => broadcast.resolve({ hash: 'h', height: '1', committed: true }));

    expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
    expect(navigation.popToTop).toHaveBeenCalledTimes(1);
  });

  it('normalizes an uppercase recipient so the self-send check still applies', async () => {
    await setup({}, FIRST);

    await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST.toUpperCase());

    expect(screen.getByText('This is your current account.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Review transfer' }).props.accessibilityState?.disabled).toBe(true);
  });

  it('signs the canonical lowercase recipient', async () => {
    const { transactionService } = await setup();

    await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST.toUpperCase());
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
    await fireEvent.press(await screen.findByTestId('review-confirm'));

    expect(transactionService.signAndBroadcast.mock.calls[0][0].messages).toEqual([{ toAddress: FIRST }]);
  });

  it('checks funds including the storage deposit and shows it in the review', async () => {
    const { transactionService } = await setup();

    transactionService.estimateFee.mockResolvedValueOnce({ ...ESTIMATE, storageDeposit: '2500000' });
    await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));

    expect(await screen.findByText('Storage deposit')).toBeTruthy();
    expect(screen.getByText('2.5 GNOT')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('review-confirm'));
    expect(transactionService.assertSufficientFunds.mock.calls[0][4]).toBe('2500000');
  });

  it('shows an unestimated storage deposit as not estimated in the review', async () => {
    const { transactionService } = await setup();

    transactionService.estimateFee.mockResolvedValueOnce({ ...ESTIMATE, storageDepositUnknown: true });
    await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));

    expect(await screen.findByText('Storage deposit')).toBeTruthy();
    expect(screen.getByText('Not estimated')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('review-confirm'));
    expect(transactionService.assertSufficientFunds.mock.calls[0][4]).toBeNull();
  });

  it('keeps formatting the fee with the reviewed network while its send is in flight across a network change', async () => {
    const { transactionService } = await setup();
    const broadcast = deferred<BroadcastResult>();

    await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
    transactionService.signAndBroadcast.mockImplementationOnce(() => broadcast.promise);
    await fireEvent.press(await screen.findByTestId('review-confirm'));
    currentNetwork = OTHER_NETWORK;
    await act(async () => useSessionStore.getState().bumpRevision());

    expect(screen.getByTestId('review-confirm')).toBeTruthy();
    expect(screen.getByText(/ GNOT$/)).toBeTruthy();
    expect(screen.queryByText(/ FOO$/)).toBeNull();
    await act(async () => broadcast.resolve({ hash: 'h', height: '1', committed: true }));
  });

  describe('with a custom gas multiplier', () => {
    const openCustom = async () => {
      const context = await setup();

      await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
      await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
      await screen.findByTestId('review-confirm');
      await fireEvent.press(screen.getByRole('button', { name: 'Custom' }));

      return context;
    };
    const type = (value: string) => fireEvent.changeText(screen.getByLabelText('Gas multiplier'), value);

    it.each(['1,5', '1.5'])('signs %s as 1.5 times the simulated gas', async (value) => {
      const { transactionService } = await openCustom();

      await type(value);
      await fireEvent.press(screen.getByTestId('review-confirm'));

      expect(transactionService.signAndBroadcast.mock.calls[0][0].fee.gasWanted).toBe('150000');
    });

    it.each(['abc', '0', '-1', ''])('keeps the review open and signs nothing for %p', async (value) => {
      const { transactionService } = await openCustom();

      await type(value);

      expect(screen.getByText('Enter a multiplier greater than 0')).toBeTruthy();
      expect(screen.getByTestId('review-confirm')).toBeDisabled();
      // No fee is shown for a multiplier that would not be signed.
      expect(screen.queryByText(/^0\.0001 GNOT$/)).toBeNull();
      await fireEvent.press(screen.getByTestId('review-confirm'));
      expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
    });

    it('signs nothing for a multiplier too large for a transaction', async () => {
      const { transactionService } = await openCustom();

      await type('10000000000000000');

      expect(screen.getByText('Multiplier is too large')).toBeTruthy();
      expect(screen.getByTestId('review-confirm')).toBeDisabled();
      await fireEvent.press(screen.getByTestId('review-confirm'));
      expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
    });

    it('confirms again after going back to a preset tier', async () => {
      const { transactionService } = await openCustom();

      await type('abc');
      await fireEvent.press(screen.getByRole('button', { name: 'Average' }));

      expect(screen.queryByText('Enter a multiplier greater than 0')).toBeNull();
      await fireEvent.press(screen.getByTestId('review-confirm'));
      expect(transactionService.signAndBroadcast.mock.calls[0][0].fee.gasWanted).toBe('110000');
    });
  });

  describe('when the broadcast outcome is unknown', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('closes the review and blocks a re-send until the tx hash is found committed', async () => {
      const { transactionService, navigation } = await setup();

      transactionService.signAndBroadcast.mockRejectedValueOnce(new TransactionPendingError('ABC'));
      await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
      await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
      await fireEvent.press(await screen.findByTestId('review-confirm'));
      // Let the sheet's exit animation finish (well before the first poll).
      await act(() => jest.advanceTimersByTimeAsync(500));

      expect(screen.queryByTestId('review-confirm')).toBeNull();
      expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Review transfer' }).props.accessibilityState?.disabled).toBe(true);

      transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'ABC', status: 'committed', hash: 'ABC' }] });
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

      expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
      expect(navigation.popToTop).toHaveBeenCalledTimes(1);
    });

    it('closes the sending review once a broadcast the node never answers times out', async () => {
      const { transactionService } = await setup();
      const silent = new GnoChainRepository(async () => ({ sendTransaction: () => new Promise<never>(() => undefined) }) as never);

      transactionService.signAndBroadcast.mockImplementationOnce(() => silent.broadcastTransaction({ encoded: 'AAAA' }, NETWORK));
      await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
      await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
      await fireEvent.press(await screen.findByTestId('review-confirm'));
      await act(() => jest.advanceTimersByTimeAsync(DEFAULT_GNO_BROADCAST_TIMEOUT_MS - 1));

      expect(screen.getByTestId('review-confirm')).toBeTruthy();

      await act(() => jest.advanceTimersByTimeAsync(1 + 500));

      expect(screen.queryByTestId('review-confirm')).toBeNull();
      expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Review transfer' }).props.accessibilityState?.disabled).toBe(true);
      expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
    });

    it('leaves only after a dApp request covering the screen closes when the tx commits', async () => {
      const { transactionService, navigation, settlements } = await setup();

      transactionService.signAndBroadcast.mockRejectedValueOnce(new TransactionPendingError('ABC'));
      await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
      await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
      await fireEvent.press(await screen.findByTestId('review-confirm'));
      await act(() => jest.advanceTimersByTimeAsync(500));
      navigation.cover('DappRequest');
      await act(async () => settlements.publish({ accountId: ACCOUNT.id, chainId: NETWORK.chainId, settled: [{ id: 'ABC', status: 'committed', hash: 'ABC' }] }));

      expect(useToastStore.getState().toast?.message).toBe('NFT sent');
      expect(navigation.popToTop).not.toHaveBeenCalled();
      await act(async () => navigation.uncover());
      expect(navigation.popToTop).toHaveBeenCalledTimes(1);
      expect(navigation.popTo).not.toHaveBeenCalled();
    });

    it('waits for a tx only accepted into the mempool, then reports it once committed', async () => {
      const { transactionService, navigation } = await setup();

      transactionService.signAndBroadcast.mockResolvedValueOnce({ hash: 'SYNC', height: '0', committed: false });
      await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
      await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
      await fireEvent.press(await screen.findByTestId('review-confirm'));
      await act(() => jest.advanceTimersByTimeAsync(500));

      expect(navigation.popToTop).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast?.message).toBe('Transaction sent. Waiting for confirmation.');
      expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();

      transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'SYNC', status: 'committed', hash: 'SYNC' }] });
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

      expect(navigation.popToTop).toHaveBeenCalledTimes(1);
      expect(useToastStore.getState().toast?.message).toBe('NFT sent');
    });

    describe.each([
      ['accepted into the mempool', (hash: string) => Promise.resolve({ hash, height: '0', committed: false })],
      ['of unknown outcome', (hash: string) => Promise.reject(new TransactionPendingError(hash))],
    ])('when a replacement %s shares its record with an earlier tx', (_label, outcome) => {
      // An earlier tx this screen did not send, off chain with its sequence still current.
      const replace = async () => {
        const repository = new StoragePendingBroadcastRepository(new MemoryKeyValueStore());

        repository.add({ hashes: ['ORIGINAL'], accountId: ACCOUNT.id, chainId: NETWORK.chainId, createdAt: 0, sequence: '3', accountNumber: '7' });
        const env = await setup({}, 'g1self', repository);

        env.transactionService.reconcilePending.mockImplementation(async () => replaceable(env.repository));
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));
        expect(screen.getByText(REPLACEABLE_NOTICE)).toBeTruthy();

        // Like TransactionService, the replacement's hash joins the original's record.
        env.transactionService.signAndBroadcast.mockImplementationOnce(() => {
          const [record] = repository.list(ACCOUNT.id, NETWORK.chainId);

          repository.update({ ...record, hashes: [...record.hashes, 'REPLACEMENT'] });
          return outcome('REPLACEMENT');
        });
        await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
        await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
        await fireEvent.press(await screen.findByTestId('review-confirm'));
        await act(() => jest.advanceTimersByTimeAsync(500));
        expect(env.transactionService.signAndBroadcast.mock.calls[0][3]).toEqual(expect.objectContaining({
          replacePending: expect.objectContaining({ records: [expect.objectContaining({ hashes: ['ORIGINAL'] })] }),
        }));

        return env;
      };

      it('says the earlier tx confirmed and stays open when only the original commits', async () => {
        const { transactionService, navigation } = await replace();

        transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'ORIGINAL', status: 'committed', hash: 'ORIGINAL' }] });
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

        expect(useToastStore.getState().toast?.message).toBe('Your previous transaction was confirmed.');
        expect(navigation.popToTop).not.toHaveBeenCalled();
        // The NFT is still here, so it can be sent again.
        expect(screen.queryByText(REPLACEABLE_NOTICE)).toBeNull();
        expect(screen.getByRole('button', { name: 'Review transfer' }).props.accessibilityState?.disabled).toBeFalsy();
      });

      it('reports the NFT sent and closes when the replacement commits', async () => {
        const { transactionService, navigation } = await replace();

        transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'ORIGINAL', status: 'committed', hash: 'REPLACEMENT' }] });
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

        expect(useToastStore.getState().toast?.message).toBe('NFT sent');
        expect(navigation.popToTop).toHaveBeenCalledTimes(1);
      });

      it('reports nothing as sent while neither commits', async () => {
        const { transactionService, navigation } = await replace();

        transactionService.reconcilePending.mockResolvedValue({ status: 'pending', settled: [] });
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS * PENDING_POLL_ATTEMPTS));

        expect(screen.getByText(UNCONFIRMED_NOTICE)).toBeTruthy();
        expect(useToastStore.getState().toast?.message).not.toBe('NFT sent');
        expect(navigation.popToTop).not.toHaveBeenCalled();
      });
    });

    it('reports the NFT sent when its own earlier send commits instead of its replacement', async () => {
      const { transactionService, navigation, repository } = await setup();

      transactionService.signAndBroadcast.mockRejectedValueOnce(new TransactionPendingError('FIRST'));
      await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
      await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
      await fireEvent.press(await screen.findByTestId('review-confirm'));
      await act(() => jest.advanceTimersByTimeAsync(500));
      transactionService.reconcilePending.mockImplementation(async () => replaceable(repository));
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

      transactionService.signAndBroadcast.mockRejectedValueOnce(new TransactionPendingError('SECOND'));
      await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
      await fireEvent.press(await screen.findByTestId('review-confirm'));
      await act(() => jest.advanceTimersByTimeAsync(500));
      // Like TransactionService, the replacement joined the record of the send it replaced.
      transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'FIRST', status: 'committed', hash: 'FIRST' }] });
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

      expect(useToastStore.getState().toast?.message).toBe('NFT sent');
      expect(navigation.popToTop).toHaveBeenCalledTimes(1);
    });

    describe('when the replacement goes to another recipient', () => {
      // FIRST is sent and left replaceable, then replaced with a transfer to SECOND.
      const replaceRecipient = async () => {
        const env = await setup();

        env.transactionService.signAndBroadcast.mockRejectedValueOnce(new TransactionPendingError('TO_FIRST'));
        await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
        await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
        await fireEvent.press(await screen.findByTestId('review-confirm'));
        await act(() => jest.advanceTimersByTimeAsync(500));
        env.transactionService.reconcilePending.mockImplementation(async () => replaceable(env.repository));
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

        // Like TransactionService, the replacement's hash joins the first transfer's record.
        env.transactionService.signAndBroadcast.mockImplementationOnce(() => {
          const [record] = env.repository.list(ACCOUNT.id, NETWORK.chainId);

          env.repository.update({ ...record, hashes: [...record.hashes, 'TO_SECOND'] });
          return Promise.reject(new TransactionPendingError('TO_SECOND'));
        });
        await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), SECOND);
        await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
        await fireEvent.press(await screen.findByTestId('review-confirm'));
        await act(() => jest.advanceTimersByTimeAsync(500));
        expect(env.transactionService.signAndBroadcast.mock.calls[1][0].messages).toEqual([{ toAddress: SECOND }]);

        return env;
      };

      it('says the earlier tx confirmed and stays open when only the transfer to the first recipient commits', async () => {
        const { transactionService, navigation } = await replaceRecipient();

        transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'TO_FIRST', status: 'committed', hash: 'TO_FIRST' }] });
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

        expect(useToastStore.getState().toast?.message).toBe('Your previous transaction was confirmed.');
        expect(navigation.popToTop).not.toHaveBeenCalled();
      });

      it('does not finish a send back to the first recipient that reuses its hash when the second transfer commits', async () => {
        const { transactionService, navigation } = await replaceRecipient();

        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));
        // Re-signing the identical draft to FIRST yields its already tracked hash again.
        transactionService.signAndBroadcast.mockRejectedValueOnce(new TransactionPendingError('TO_FIRST'));
        await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
        await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
        await fireEvent.press(await screen.findByTestId('review-confirm'));
        await act(() => jest.advanceTimersByTimeAsync(500));
        expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(3);

        transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'TO_FIRST', status: 'committed', hash: 'TO_SECOND' }] });
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

        expect(useToastStore.getState().toast?.message).toBe('Your previous transaction was confirmed.');
        expect(navigation.popToTop).not.toHaveBeenCalled();
      });

      it('reports the NFT sent and closes when the transfer to the new recipient commits', async () => {
        const { transactionService, navigation } = await replaceRecipient();

        transactionService.reconcilePending.mockResolvedValueOnce({ status: 'none', settled: [{ id: 'TO_FIRST', status: 'committed', hash: 'TO_SECOND' }] });
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

        expect(useToastStore.getState().toast?.message).toBe('NFT sent');
        expect(navigation.popToTop).toHaveBeenCalledTimes(1);
      });
    });

    describe('when the earlier transfer settles while the response for a new recipient is in flight', () => {
      type Response = ReturnType<typeof deferred<BroadcastResult>>;

      const responses: [string, (response: Response) => void][] = [
        ['accepted into the mempool', response => response.resolve({ hash: 'TO_SECOND', height: '0', committed: false })],
        ['of unknown outcome', response => response.reject(new TransactionPendingError('TO_SECOND'))],
      ];

      // FIRST is left replaceable, then the transfer to SECOND is journaled and its response held.
      const holdSecond = async () => {
        const env = await setup();

        env.transactionService.signAndBroadcast.mockRejectedValueOnce(new TransactionPendingError('TO_FIRST'));
        await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
        await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
        await fireEvent.press(await screen.findByTestId('review-confirm'));
        await act(() => jest.advanceTimersByTimeAsync(500));
        env.transactionService.reconcilePending.mockImplementation(async () => replaceable(env.repository));
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

        // Like TransactionService, the replacement's hash is journaled before its broadcast is answered.
        const response = deferred<BroadcastResult>();

        env.transactionService.signAndBroadcast.mockImplementationOnce((_draft: TransactionDraft, ...rest: unknown[]) => {
          const [record] = env.repository.list(ACCOUNT.id, NETWORK.chainId);

          env.repository.update({ ...record, hashes: [...record.hashes, 'TO_SECOND'] });
          (rest[2] as SignAndBroadcastOptions | undefined)?.onSigned?.('TO_SECOND');
          return response.promise;
        });
        await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), SECOND);
        await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
        await fireEvent.press(await screen.findByTestId('review-confirm'));
        await act(() => jest.advanceTimersByTimeAsync(500));

        return { ...env, response };
      };

      const expectSettled = (navigation: { popToTop: jest.Mock }, repository: StoragePendingBroadcastRepository, toast: string | undefined): void => {
        expect(navigation.popToTop).not.toHaveBeenCalled();
        expect(useToastStore.getState().toast?.message).toBe(toast);
        expect(repository.list(ACCOUNT.id, NETWORK.chainId)).toEqual([]);
        expect(screen.queryByText(PENDING_NOTICE)).toBeNull();
        expect(screen.queryByText(REPLACEABLE_NOTICE)).toBeNull();
        expect(screen.queryByTestId('review-confirm')).toBeNull();
      };

      it.each(responses)('does not finish or reopen it when this screen settles the record (%s)', async (_label, respond) => {
        const { transactionService, navigation, repository, response } = await holdSecond();

        // Like reconcilePending, settling the record removes it with every hash it holds.
        transactionService.reconcilePending.mockImplementationOnce(async () => {
          repository.remove(ACCOUNT.id, NETWORK.chainId, 'TO_FIRST');
          return { status: 'none', settled: [{ id: 'TO_FIRST', status: 'committed', hash: 'TO_FIRST' }] };
        });
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

        // The outcome waits for the screen to take the broadcast result.
        expect(navigation.popToTop).not.toHaveBeenCalled();

        await act(async () => respond(response));
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

        expectSettled(navigation, repository, 'Your previous transaction was confirmed.');
      });

      it.each([
        ...responses,
        ['committed', (response: Response) => response.resolve({ hash: 'TO_SECOND', height: '5', committed: true })] as [string, (response: Response) => void],
      ])('reports the NFT sent once when the transfer to the new recipient commits before its response (%s)', async (_label, respond) => {
        const { transactionService, navigation, repository, response } = await holdSecond();

        transactionService.reconcilePending.mockImplementationOnce(async () => {
          repository.remove(ACCOUNT.id, NETWORK.chainId, 'TO_SECOND');
          return { status: 'none', settled: [{ id: 'TO_FIRST', status: 'committed', hash: 'TO_SECOND' }] };
        });
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

        // The outcome waits for the screen to take the broadcast result.
        expect(navigation.popToTop).not.toHaveBeenCalled();

        await act(async () => respond(response));
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

        expect(navigation.popToTop).toHaveBeenCalledTimes(1);
        expect(useToastStore.getState().toast?.message).toBe('NFT sent');
        expect(repository.list(ACCOUNT.id, NETWORK.chainId)).toEqual([]);
        expect(screen.queryByText(PENDING_NOTICE)).toBeNull();
      });

      it('reports the NFT sent once when the committed response arrives before any poll settles it', async () => {
        const { navigation, response } = await holdSecond();

        await act(async () => response.resolve({ hash: 'TO_SECOND', height: '5', committed: true }));
        await act(() => jest.advanceTimersByTimeAsync(500));

        expect(navigation.popToTop).toHaveBeenCalledTimes(1);
        expect(useToastStore.getState().toast?.message).toBe('NFT sent');
      });

      it.each(responses)('does not reopen it when another reconcile settles the record first (%s)', async (_label, respond) => {
        const { transactionService, navigation, repository, response } = await holdSecond();

        // Another consumer (e.g. a dApp request) reconciles the same account and chain first.
        repository.remove(ACCOUNT.id, NETWORK.chainId, 'TO_FIRST');
        transactionService.reconcilePending.mockResolvedValue({ status: 'none', settled: [] });
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));
        const toast = useToastStore.getState().toast?.message;

        await act(async () => respond(response));
        await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));

        expectSettled(navigation, repository, toast);
      });

      it.each(responses)('keeps waiting for it while the record is still pending (%s)', async (_label, respond) => {
        const { navigation, repository, response } = await holdSecond();

        await act(async () => respond(response));
        await act(() => jest.advanceTimersByTimeAsync(500));

        expect(navigation.popToTop).not.toHaveBeenCalled();
        expect(repository.find(ACCOUNT.id, NETWORK.chainId, 'TO_SECOND')?.hashes).toEqual(['TO_FIRST', 'TO_SECOND']);
        expect(screen.queryByTestId('review-confirm')).toBeNull();
        expect(useToastStore.getState().toast?.message).toBe('Transaction sent. Waiting for confirmation.');
      });
    });

    it('sends a replacement through the pinned path while the previous tx is replaceable', async () => {
      const { transactionService, repository } = await setup();

      transactionService.signAndBroadcast.mockRejectedValueOnce(new TransactionPendingError('ABC'));
      await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
      await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
      await fireEvent.press(await screen.findByTestId('review-confirm'));
      await act(() => jest.advanceTimersByTimeAsync(500));

      transactionService.reconcilePending.mockImplementation(async () => replaceable(repository));
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));
      expect(screen.getByText(REPLACEABLE_NOTICE)).toBeTruthy();

      await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
      await fireEvent.press(await screen.findByTestId('review-confirm'));

      // The records the replaceability check found are sent, as the review was prepared with them.
      expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(2);
      expect(transactionService.signAndBroadcast.mock.calls[1][3]).toEqual({ replacePending: journaledTarget(repository), beforeSign: expect.any(Function), onSigned: expect.any(Function) });
      expect(transactionService.signAndBroadcast.mock.calls[0][3]).toEqual({ replacePending: undefined, beforeSign: expect.any(Function), onSigned: expect.any(Function) });
    });

    it('never reviews or signs a replacement whose pending tx was replaced while the review was being prepared', async () => {
      const { transactionService, repository } = await setup();
      const slow = deferred<FeeEstimate>();

      transactionService.signAndBroadcast.mockRejectedValueOnce(new TransactionPendingError('ABC'));
      await fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), FIRST);
      await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
      await fireEvent.press(await screen.findByTestId('review-confirm'));
      await act(() => jest.advanceTimersByTimeAsync(500));
      transactionService.reconcilePending.mockImplementation(async () => replaceable(repository));
      await act(() => jest.advanceTimersByTimeAsync(PENDING_POLL_INTERVAL_MS));
      expect(screen.getByText(REPLACEABLE_NOTICE)).toBeTruthy();

      transactionService.estimateFee.mockImplementationOnce(() => slow.promise);
      await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
      // While fees are estimated ABC commits and another screen sends a tx that is still unknown.
      repository.remove(ACCOUNT.id, NETWORK.chainId, 'ABC');
      repository.add({ hashes: ['NEW'], accountId: ACCOUNT.id, chainId: NETWORK.chainId, createdAt: 2, sequence: '3', accountNumber: '7' });
      await act(async () => slow.resolve(ESTIMATE));

      expect(await screen.findByText(PREVIOUS_TRANSACTION_PENDING_MESSAGE)).toBeTruthy();
      expect(screen.queryByTestId('review-confirm')).toBeNull();
      expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
    });
  });
});
