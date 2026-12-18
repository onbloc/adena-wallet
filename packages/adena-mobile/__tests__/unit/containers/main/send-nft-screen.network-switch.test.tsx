import { NavigationContext } from '@react-navigation/native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SendNftScreen } from '../../../../src/containers/main/send-nft-screen';
import { requireSigningAccount } from '../../../../src/containers/main/view-only-gate';
import { AppError, AppErrorCode, TransactionPendingError } from '../../../../src/core/errors';
import { deriveKeyPair, KeyPair } from '../../../../src/crypto/key-pair';
import { mnemonicToSeed } from '../../../../src/crypto/mnemonic';
import { Account, AccountKind } from '../../../../src/domain/account';
import { FeeEstimate, GNO_FEE_POLICY } from '../../../../src/domain/fee';
import { Network } from '../../../../src/domain/network';
import { NftCollection, NftItem } from '../../../../src/domain/nft';
import { BroadcastResult, TransactionDraft } from '../../../../src/domain/transaction';
import { SEND_NETWORK_CHANGED_NOTICE, SEND_WALLET_CHANGED_NOTICE } from '../../../../src/hooks/use-send-draft-pin';
import { SendOrigin } from '../../../../src/navigation/types';
import { ChainRegistry } from '../../../../src/repositories/chain/chain-registry';
import { GnoChainRepository } from '../../../../src/repositories/chain/gno/gno-chain.repository';
import { StoragePendingBroadcastRepository } from '../../../../src/repositories/pending-broadcast.repository';
import { AccountService } from '../../../../src/services/account.service';
import { KeyringSession } from '../../../../src/services/keyring-session';
import { PendingReconciliation, SignAndBroadcastOptions, TransactionService } from '../../../../src/services/transaction.service';
import { MemoryKeyValueStore } from '../../../../src/storage/memory-key-value-store';
import { usePendingBroadcastStore } from '../../../../src/stores/pending-broadcast.store';
import { useSessionStore } from '../../../../src/stores/session.store';
import { useToastStore } from '../../../../src/stores/toast.store';
import { normalizeAddress } from '../../../../src/utils/address';
import { createFakeGnoProvider } from '../../../helpers/fake-gno-provider';
import { journaling } from '../../../helpers/pending-journal';
import { ACCOUNT, createWrapper, NETWORK } from '../../../helpers/query-wrapper';
import { createMockNavigation } from '../../../helpers/render-screen';
import { TEST_MNEMONIC } from '../../../helpers/test-container';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const RECIPIENT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const ESTIMATE: FeeEstimate = { gasUsed: '100000', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY };
// NFT realm paths are the same on every Gno network, so the item alone does not say which chain it came from.
const COLLECTION: NftCollection = { id: 'c', packagePath: 'gno.land/r/demo/nft', name: 'Gnophers', symbol: 'GNO', ownedCount: 1, supportsTokenUri: false, supportsMetadata: false };
const ITEM: NftItem = { collectionId: 'c', packagePath: 'gno.land/r/demo/nft', nftId: '42', name: 'Gnopher', symbol: 'GNO' };
const OTHER_NETWORK: Network = { ...NETWORK, id: 'other', chainId: 'other', networkName: 'Other' };
const OTHER_ACCOUNT = { ...ACCOUNT, id: 'acc-2' };
const WATCH_ACCOUNT: Account = { id: 'watch-1', kind: AccountKind.WATCH, name: 'W', address: 'g1watch', createdAt: 0 };
// The selection the NFT was listed for, carried on the route from the collection.
const ORIGIN: SendOrigin = { networkId: NETWORK.id, accountId: ACCOUNT.id };
// The screen as the navigator mounts it: behind the view-only gate, which swaps the form out for a watch account.
const GatedSendNftScreen = requireSigningAccount(SendNftScreen);

const deferred = <T,>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });

  return { promise, resolve, reject };
};

// The wallet's live selection; a test changes it the way a dApp request or the Networks screen does.
let currentNetwork = NETWORK;
let currentAccount: Account = ACCOUNT;
// Bumped by every change of the selection, as the services do.
const epochs = { network: 0, account: 0 };

const select = (network: Network, account: Account): void => {
  epochs.network += network.id === currentNetwork.id ? 0 : 1;
  epochs.account += account.id === currentAccount.id ? 0 : 1;
  currentNetwork = network;
  currentAccount = account;
};

const setup = async ({ origin = ORIGIN, gated = false }: { origin?: SendOrigin; gated?: boolean } = {}) => {
  const nftService = {
    createTransferDraft: jest.fn((_account: unknown, network: Network, _item: unknown, toAddress: string): TransactionDraft => (
      { networkId: network.id, chainId: network.chainId, messages: [{ toAddress }], fee: { gasWanted: '0', gasFee: '' }, memo: '' })),
    getTokenUri: jest.fn(),
  };
  const transactionService = {
    estimateFee: jest.fn(async (..._args: unknown[]) => ESTIMATE),
    assertSufficientFunds: jest.fn(async (..._args: unknown[]) => undefined),
    signAndBroadcast: jest.fn(async (_draft: TransactionDraft, ..._rest: unknown[]): Promise<BroadcastResult> => ({ hash: 'h', height: '1', committed: true })),
    reconcilePending: jest.fn(async (..._args: unknown[]): Promise<PendingReconciliation> => ({ status: 'pending', settled: [] })),
    onPendingSettled: jest.fn((_listener: unknown) => () => undefined),
    verifyReplacement: (target?: unknown) => target,
  };
  const confirmTransactionBiometrics = jest.fn(async (..._args: unknown[]): Promise<void> => undefined);
  const pendingBroadcastRepository = new StoragePendingBroadcastRepository(new MemoryKeyValueStore());
  const { Wrapper } = createWrapper({
    nftService,
    transactionService: { ...transactionService, signAndBroadcast: journaling(transactionService.signAndBroadcast, pendingBroadcastRepository) },
    pendingBroadcastRepository,
    accountService: { getCurrentAccount: () => currentAccount, getAccounts: () => [ACCOUNT, OTHER_ACCOUNT], getAddress: () => 'g1self', getSelectionEpoch: () => epochs.account },
    networkService: { getCurrentNetwork: () => currentNetwork, getNetworks: () => [NETWORK, OTHER_NETWORK], getSelectionEpoch: () => epochs.network },
    addressBookService: { getEntriesFor: () => [] },
    chainRegistry: { forNetwork: () => ({ normalizeAddress: (value: string) => normalizeAddress(value, 'g') }) },
    walletService: { confirmTransactionBiometrics },
  });
  const navigation = createMockNavigation();
  const route = { key: 'SendNft', name: 'SendNft', params: { collection: COLLECTION, item: ITEM, origin } };
  const Screen = (gated ? GatedSendNftScreen : SendNftScreen) as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <Wrapper>
        <NavigationContext value={navigation as never}><Screen navigation={navigation} route={route} /></NavigationContext>
      </Wrapper>
    </SafeAreaProvider>,
  );

  return { nftService, transactionService, confirmTransactionBiometrics, navigation };
};

const enterRecipient = (): Promise<unknown> => fireEvent.changeText(screen.getByPlaceholderText('Recipient address'), RECIPIENT);

const reviewButton = () => screen.getByRole('button', { name: 'Review transfer' });

const openReview = async (): Promise<void> => {
  await enterRecipient();
  await fireEvent.press(reviewButton());
  await screen.findByTestId('review-confirm');
};

// The Networks screen (or a dApp request) selects another network and bumps the session revision.
const switchTo = async (network = OTHER_NETWORK, account: Account = ACCOUNT): Promise<void> => {
  select(network, account);
  await act(async () => useSessionStore.getState().bumpRevision());
};

// A real TransactionService over the Gno adapter, whose account (sequence) lookup waits until released.
const signingService = async () => {
  const keyPair: KeyPair = await deriveKeyPair(await mnemonicToSeed(TEST_MNEMONIC), 0);
  const fake = createFakeGnoProvider({ chainId: NETWORK.chainId });
  const provider = fake.provider as unknown as Record<string, (...args: never[]) => Promise<unknown>>;
  const lookup = provider.getAccount;
  const release = deferred<void>();
  const looking = jest.fn();

  provider.getAccount = async (...args: never[]) => {
    looking();
    await release.promise;
    return lookup(...args);
  };

  const gno = new GnoChainRepository(fake.factory);
  const broadcast = jest.spyOn(gno, 'broadcastTransaction');
  const service = new TransactionService(
    { forNetwork: () => gno } as unknown as ChainRegistry,
    {} as AccountService,
    { withKeyPair: (_id: string, _index: number, task: (key: KeyPair) => unknown) => task(keyPair) } as unknown as KeyringSession,
    new StoragePendingBroadcastRepository(new MemoryKeyValueStore()),
  );

  return { service, release, looking, broadcast };
};

type Navigation = ReturnType<typeof createMockNavigation>;

// Another screen covers the send while the network switches: a dApp request, or the QR scanner replaced by
// Receive and then by Networks. The send is on top again once that screen closes.
const coverWith = (navigation: Navigation, name: string): void => {
  navigation.isFocused.mockReturnValue(false);
  navigation.getState.mockReturnValue({ routes: [{ key: 'SendNft', name: 'SendNft' }, { key: `${name}-1`, name }] });
};

const uncover = async (navigation: Navigation): Promise<void> => {
  navigation.isFocused.mockReturnValue(true);
  await act(async () => navigation.emit('focus'));
};

const WALLET = ['Main', { screen: 'Wallet' }];

describe('SendNftScreen when the selected network or account changes', () => {
  beforeEach(() => {
    currentNetwork = NETWORK;
    currentAccount = ACCOUNT;
    epochs.network = 0;
    epochs.account = 0;
    usePendingBroadcastStore.setState({ entries: {} });
    useToastStore.setState({ toast: null });
  });

  afterEach(() => act(() => new Promise<void>((done) => {
    setTimeout(done, 0);
  })));

  it('cancels the NFT send instead of building it on the new network', async () => {
    const { nftService, navigation } = await setup();

    await enterRecipient();
    await switchTo();

    expect(reviewButton().props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(reviewButton());
    expect(nftService.createTransferDraft).not.toHaveBeenCalled();
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(navigation.popToTop).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast).toMatchObject({ message: SEND_NETWORK_CHANGED_NOTICE, tone: 'info', placement: 'top' });
  });

  it('cancels once back on top after the network was switched from Receive via the QR scanner', async () => {
    const { nftService, transactionService, navigation } = await setup();

    await enterRecipient();
    coverWith(navigation, 'Networks');
    await switchTo();

    // The screen above keeps its own close path; nothing leaves or is announced while it is open.
    expect(navigation.popTo).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast).toBeNull();

    await uncover(navigation);
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
    await fireEvent.press(reviewButton());
    expect(nftService.createTransferDraft).not.toHaveBeenCalled();
    expect(transactionService.estimateFee).not.toHaveBeenCalled();
  });

  it('stays canceled when the network switches back before the send is on top again', async () => {
    const { nftService, navigation } = await setup();

    await enterRecipient();
    coverWith(navigation, 'DappRequest');
    await switchTo();
    await switchTo(NETWORK);
    await fireEvent.press(reviewButton());

    expect(nftService.createTransferDraft).not.toHaveBeenCalled();
    await uncover(navigation);
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  // The route carries the selection the NFT was listed for; a send opened under another one builds nothing.
  it('rejects a route whose NFT was listed on another network before building or estimating a draft', async () => {
    currentNetwork = OTHER_NETWORK;
    const { nftService, transactionService, navigation } = await setup();

    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
    await enterRecipient();
    expect(reviewButton().props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(reviewButton());
    expect(nftService.createTransferDraft).not.toHaveBeenCalled();
    expect(transactionService.estimateFee).not.toHaveBeenCalled();
  });

  it('rejects a route whose NFT was listed for another account', async () => {
    currentAccount = OTHER_ACCOUNT;
    const { nftService, transactionService, navigation } = await setup();

    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_WALLET_CHANGED_NOTICE);
    await enterRecipient();
    await fireEvent.press(reviewButton());
    expect(nftService.createTransferDraft).not.toHaveBeenCalled();
    expect(transactionService.estimateFee).not.toHaveBeenCalled();
  });

  // A switch to a view-only wallet swaps the form for the gate's notice; the next wallet remounts a fresh form.
  it('does not hand the NFT to the wallet selected after the view-only notice remounts the form', async () => {
    const { nftService, transactionService, navigation } = await setup({ gated: true });

    coverWith(navigation, 'DappRequest');
    await switchTo(NETWORK, WATCH_ACCOUNT);
    expect(screen.getByText('This is a view-only wallet')).toBeTruthy();
    await switchTo(NETWORK, OTHER_ACCOUNT);
    await enterRecipient();
    await fireEvent.press(reviewButton());

    expect(nftService.createTransferDraft).not.toHaveBeenCalled();
    expect(transactionService.estimateFee).not.toHaveBeenCalled();
    await uncover(navigation);
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_WALLET_CHANGED_NOTICE);
  });

  it('does not hand the NFT to another network after the view-only notice remounts the form', async () => {
    const { nftService, transactionService, navigation } = await setup({ gated: true });

    coverWith(navigation, 'DappRequest');
    await switchTo(NETWORK, WATCH_ACCOUNT);
    await switchTo(OTHER_NETWORK, ACCOUNT);
    await enterRecipient();
    await fireEvent.press(reviewButton());

    expect(nftService.createTransferDraft).not.toHaveBeenCalled();
    expect(transactionService.estimateFee).not.toHaveBeenCalled();
    await uncover(navigation);
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  it('builds the draft for the listed selection when the gated form mounts under it', async () => {
    const { nftService, navigation } = await setup({ gated: true });

    await openReview();
    expect(nftService.createTransferDraft.mock.calls[0][0]).toBe(ACCOUNT);
    expect(nftService.createTransferDraft.mock.calls[0][1]).toBe(NETWORK);
    expect(navigation.popTo).not.toHaveBeenCalled();
  });

  it('names the wallet when the account changed instead', async () => {
    const { nftService, navigation } = await setup();

    await enterRecipient();
    await switchTo(NETWORK, OTHER_ACCOUNT);
    await fireEvent.press(reviewButton());

    expect(nftService.createTransferDraft).not.toHaveBeenCalled();
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_WALLET_CHANGED_NOTICE);
  });

  it('builds no draft when Review is pressed after the switch but before the screen re-rendered', async () => {
    const { nftService } = await setup();

    await enterRecipient();
    currentNetwork = OTHER_NETWORK;
    await fireEvent.press(reviewButton());

    expect(nftService.createTransferDraft).not.toHaveBeenCalled();
    expect(screen.queryByTestId('review-confirm')).toBeNull();
  });

  it('drops a review estimated for the pinned network when the switch lands during the estimate', async () => {
    const { nftService, transactionService, navigation } = await setup();
    const slow = deferred<FeeEstimate>();

    coverWith(navigation, 'DappRequest');
    transactionService.estimateFee.mockImplementationOnce(() => slow.promise);
    await enterRecipient();
    await fireEvent.press(reviewButton());
    expect(nftService.createTransferDraft.mock.calls[0][1]).toBe(NETWORK);
    currentNetwork = OTHER_NETWORK;
    await act(async () => slow.resolve(ESTIMATE));

    expect(screen.queryByTestId('review-confirm')).toBeNull();
    await switchTo();
    await uncover(navigation);
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
  });

  it('closes an open review without signing when the network changes', async () => {
    const { transactionService, navigation } = await setup();

    await openReview();
    coverWith(navigation, 'DappRequest');
    await switchTo();

    expect(screen.queryByTestId('review-confirm')).toBeNull();
    expect(navigation.popTo).not.toHaveBeenCalled();
    await uncover(navigation);
    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
  });

  it('signs nothing when Confirm is pressed after the switch but before the screen re-rendered', async () => {
    const { transactionService, navigation } = await setup();

    await openReview();
    currentNetwork = OTHER_NETWORK;
    await fireEvent.press(screen.getByTestId('review-confirm'));

    expect(transactionService.assertSufficientFunds).not.toHaveBeenCalled();
    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
    expect(screen.queryByTestId('review-confirm')).toBeNull();
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  // Both switches land before React renders, so the screen only ever renders the pinned network.
  it('cancels when the network switches away and back within one render', async () => {
    const { transactionService, navigation } = await setup();

    await openReview();
    await act(async () => {
      select(OTHER_NETWORK, ACCOUNT);
      useSessionStore.getState().bumpRevision();
      select(NETWORK, ACCOUNT);
      useSessionStore.getState().bumpRevision();
    });

    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
    // The review left open until the pop lands cannot sign either.
    await fireEvent.press(screen.getByTestId('review-confirm'));
    expect(transactionService.assertSufficientFunds).not.toHaveBeenCalled();
    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
  });

  it('cancels when the account switches away and back within one render', async () => {
    const { transactionService, navigation } = await setup();

    await openReview();
    await act(async () => {
      select(NETWORK, OTHER_ACCOUNT);
      useSessionStore.getState().bumpRevision();
      select(NETWORK, ACCOUNT);
      useSessionStore.getState().bumpRevision();
    });

    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_WALLET_CHANGED_NOTICE);
    await fireEvent.press(screen.getByTestId('review-confirm'));
    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
  });

  // The Gno signer still awaits the chain id and the account sequence after the service's first check.
  it('signs nothing when the network changes while the signer looks up the account sequence', async () => {
    const { nftService, transactionService, navigation } = await setup();
    const real = await signingService();

    nftService.createTransferDraft.mockImplementation((_account, network, _item, toAddress) => ({
      networkId: network.id,
      chainId: network.chainId,
      messages: [{ type: '/bank.MsgSend', value: { from_address: RECIPIENT, to_address: toAddress, amount: '1ugnot' } }] as never,
      fee: { gasWanted: '0', gasFee: '' },
      memo: '',
    }));
    transactionService.signAndBroadcast.mockImplementationOnce((draft, account, network, options) => real.service.signAndBroadcast(draft, account as Account, network as Network, options as SignAndBroadcastOptions));
    await openReview();
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await waitFor(() => expect(real.looking).toHaveBeenCalled());
    await switchTo();
    await act(async () => real.release.resolve());

    expect(real.broadcast).not.toHaveBeenCalled();
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  it('signs and sends through the same path when nothing changes during the lookup', async () => {
    const { nftService, transactionService } = await setup();
    const real = await signingService();

    nftService.createTransferDraft.mockImplementation((_account, network, _item, toAddress) => ({
      networkId: network.id,
      chainId: network.chainId,
      messages: [{ type: '/bank.MsgSend', value: { from_address: RECIPIENT, to_address: toAddress, amount: '1ugnot' } }] as never,
      fee: { gasWanted: '0', gasFee: '' },
      memo: '',
    }));
    transactionService.signAndBroadcast.mockImplementationOnce((draft, account, network, options) => real.service.signAndBroadcast(draft, account as Account, network as Network, options as SignAndBroadcastOptions));
    await openReview();
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await waitFor(() => expect(real.looking).toHaveBeenCalled());
    await act(async () => real.release.resolve());

    await waitFor(() => expect(real.broadcast).toHaveBeenCalledTimes(1));
  });

  it('signs nothing when the network changes while the funds check runs', async () => {
    const { transactionService, navigation } = await setup();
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
    await switchTo();
    await act(async () => funds.resolve(undefined));

    expect(signed).toBe(false);
    expect(screen.queryByTestId('review-confirm')).toBeNull();
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  it('leaves with the cancel notice when the biometric prompt is canceled after the switch', async () => {
    const { transactionService, confirmTransactionBiometrics, navigation } = await setup();
    const prompt = deferred<void>();

    await openReview();
    confirmTransactionBiometrics.mockImplementationOnce(() => prompt.promise);
    await fireEvent.press(screen.getByTestId('review-confirm'));
    coverWith(navigation, 'DappRequest');
    await switchTo();
    await act(async () => prompt.reject(new AppError(AppErrorCode.BIOMETRICS_CANCELED, 'canceled')));
    await uncover(navigation);

    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  it('signs nothing and leaves with the cancel notice when the biometric prompt passes after the switch', async () => {
    const { transactionService, confirmTransactionBiometrics, navigation } = await setup();
    const prompt = deferred<void>();

    await openReview();
    confirmTransactionBiometrics.mockImplementationOnce(() => prompt.promise);
    await fireEvent.press(screen.getByTestId('review-confirm'));
    coverWith(navigation, 'DappRequest');
    await switchTo();
    await act(async () => prompt.resolve(undefined));
    await uncover(navigation);

    expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  it('finishes a send in flight on its pinned network and reports it as sent', async () => {
    const { transactionService, navigation } = await setup();
    const broadcast = deferred<BroadcastResult>();

    await openReview();
    transactionService.signAndBroadcast.mockImplementationOnce(() => broadcast.promise);
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await switchTo();

    // Signing already started on the reviewed network; the review stays until the result decides.
    expect(screen.getByTestId('review-confirm')).toBeTruthy();
    expect(navigation.popTo).not.toHaveBeenCalled();
    await act(async () => broadcast.resolve({ hash: 'h', height: '1', committed: true }));

    expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
    expect(transactionService.signAndBroadcast.mock.calls[0][2]).toBe(NETWORK);
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(navigation.popToTop).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast?.message).toBe('NFT sent');
  });

  it('leaves without a cancel notice when a send in flight was accepted into the mempool after the switch', async () => {
    const { transactionService, navigation } = await setup();
    const broadcast = deferred<BroadcastResult>();

    await openReview();
    transactionService.signAndBroadcast.mockImplementationOnce(() => broadcast.promise);
    await fireEvent.press(screen.getByTestId('review-confirm'));
    coverWith(navigation, 'DappRequest');
    await switchTo();

    expect(navigation.popTo).not.toHaveBeenCalled();
    await act(async () => broadcast.resolve({ hash: 'h', height: '0', committed: false }));
    expect(transactionService.signAndBroadcast.mock.calls[0][2]).toBe(NETWORK);
    expect(useToastStore.getState().toast?.message).toBe('Transaction sent. Waiting for confirmation.');

    await uncover(navigation);
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast?.message).toBe('Transaction sent. Waiting for confirmation.');
  });

  it('shows the on-chain failure instead of a cancel when the broadcast fails after the switch', async () => {
    const { transactionService, navigation } = await setup();
    const broadcast = deferred<void>();

    await openReview();
    transactionService.signAndBroadcast.mockImplementationOnce(() => broadcast.promise.then(() => {
      throw new AppError(AppErrorCode.TRANSACTION_FAILED, 'out of gas');
    }));
    await fireEvent.press(screen.getByTestId('review-confirm'));
    coverWith(navigation, 'DappRequest');
    await switchTo();
    await act(async () => broadcast.resolve(undefined));

    expect(navigation.popTo).not.toHaveBeenCalled();
    await uncover(navigation);
    expect(navigation.popTo.mock.calls).toEqual([WALLET]);
    expect(useToastStore.getState().toast).toMatchObject({ message: 'out of gas', tone: 'error' });
  });

  describe('when a sent NFT is still pending and the network switches later', () => {
    const PENDING_NOTICE = 'Transaction sent. Waiting for confirmation.';

    it.each([
      ['accepted into the mempool', (broadcast: ReturnType<typeof deferred<BroadcastResult>>) => broadcast.resolve({ hash: 'h', height: '0', committed: false })],
      ['with an unknown outcome', (broadcast: ReturnType<typeof deferred<BroadcastResult>>) => broadcast.reject(new TransactionPendingError('h'))],
    ])('leaves without a cancel notice when %s', async (_label, settle) => {
      const { transactionService, navigation } = await setup();
      const broadcast = deferred<BroadcastResult>();

      await openReview();
      transactionService.signAndBroadcast.mockImplementationOnce(() => broadcast.promise);
      await fireEvent.press(screen.getByTestId('review-confirm'));
      await act(async () => settle(broadcast));
      expect(navigation.popTo).not.toHaveBeenCalled();

      coverWith(navigation, 'DappRequest');
      await switchTo();
      await uncover(navigation);

      expect(navigation.popTo.mock.calls).toEqual([WALLET]);
      expect(useToastStore.getState().toast?.message).toBe(PENDING_NOTICE);
    });

    it('leaves without a cancel notice when the send screen is on top during the switch', async () => {
      const { transactionService, navigation } = await setup();

      await openReview();
      transactionService.signAndBroadcast.mockResolvedValueOnce({ hash: 'h', height: '0', committed: false });
      await fireEvent.press(screen.getByTestId('review-confirm'));
      await switchTo();

      expect(navigation.popTo.mock.calls).toEqual([WALLET]);
      expect(useToastStore.getState().toast?.message).toBe(PENDING_NOTICE);
    });
  });

  describe('when the network switches away and back while the confirm is pending', () => {
    const switchAwayAndBack = async (): Promise<void> => {
      await switchTo();
      await switchTo(NETWORK, ACCOUNT);
    };

    it('signs nothing when the funds check resolves after the round trip', async () => {
      const { transactionService, navigation } = await setup();
      const funds = deferred<undefined>();
      let signed = false;

      await openReview();
      coverWith(navigation, 'DappRequest');
      transactionService.assertSufficientFunds.mockImplementationOnce(() => funds.promise);
      transactionService.signAndBroadcast.mockImplementationOnce(async (_draft, _account, _network, options) => {
        (options as SignAndBroadcastOptions).beforeSign?.();
        signed = true;
        return { hash: 'h', height: '1', committed: true };
      });
      await fireEvent.press(screen.getByTestId('review-confirm'));
      await switchAwayAndBack();
      await act(async () => funds.resolve(undefined));
      await uncover(navigation);

      expect(signed).toBe(false);
      expect(navigation.popTo.mock.calls).toEqual([WALLET]);
      expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
    });

    it('signs nothing when the biometric prompt passes after the round trip', async () => {
      const { transactionService, confirmTransactionBiometrics, navigation } = await setup();
      const prompt = deferred<void>();

      await openReview();
      coverWith(navigation, 'DappRequest');
      confirmTransactionBiometrics.mockImplementationOnce(() => prompt.promise);
      await fireEvent.press(screen.getByTestId('review-confirm'));
      await switchAwayAndBack();
      await act(async () => prompt.resolve(undefined));
      await uncover(navigation);

      expect(transactionService.assertSufficientFunds).not.toHaveBeenCalled();
      expect(transactionService.signAndBroadcast).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
    });

    it('stops before signing when the round trip lands inside the broadcast', async () => {
      const { transactionService, navigation } = await setup();
      let signed = false;

      await openReview();
      coverWith(navigation, 'DappRequest');
      transactionService.signAndBroadcast.mockImplementationOnce(async (_draft, _account, _network, options) => {
        await switchAwayAndBack();
        (options as SignAndBroadcastOptions).beforeSign?.();
        signed = true;
        return { hash: 'h', height: '1', committed: true };
      });
      await fireEvent.press(screen.getByTestId('review-confirm'));
      await uncover(navigation);

      expect(signed).toBe(false);
      expect(navigation.popToTop).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
    });
  });

  describe('when an in-flight send commits under a dApp request', () => {
    const confirmInFlight = async () => {
      const env = await setup();
      const broadcast = deferred<BroadcastResult>();

      await openReview();
      env.transactionService.signAndBroadcast.mockImplementationOnce(() => broadcast.promise);
      await fireEvent.press(screen.getByTestId('review-confirm'));
      coverWith(env.navigation, 'DappRequest');

      return { ...env, commit: () => act(async () => broadcast.resolve({ hash: 'h', height: '1', committed: true })) };
    };

    it('does not pop the dApp request and returns to where the send started once it closes', async () => {
      const { navigation, commit } = await confirmInFlight();

      await commit();
      expect(navigation.popTo).not.toHaveBeenCalled();
      expect(navigation.popToTop).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast?.message).toBe('NFT sent');

      await uncover(navigation);
      expect(navigation.popToTop).toHaveBeenCalledTimes(1);
      expect(navigation.popTo).not.toHaveBeenCalled();
    });

    it('keeps the sent outcome and closes to the wallet when the network switched before the commit', async () => {
      const { navigation, commit } = await confirmInFlight();

      await switchTo();
      await commit();
      expect(navigation.popTo).not.toHaveBeenCalled();
      await uncover(navigation);

      expect(navigation.popTo.mock.calls).toEqual([WALLET]);
      expect(navigation.popToTop).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast?.message).toBe('NFT sent');
    });

    it('keeps the sent outcome and its exit when the network switches after the commit', async () => {
      const { navigation, commit } = await confirmInFlight();

      await commit();
      await switchTo();
      expect(navigation.popTo).not.toHaveBeenCalled();
      expect(navigation.popToTop).not.toHaveBeenCalled();
      await uncover(navigation);

      // Only the committed exit runs; the switch after it is no cancel.
      expect(navigation.popToTop).toHaveBeenCalledTimes(1);
      expect(navigation.popTo).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast?.message).toBe('NFT sent');
    });
  });

  it('keeps the draft and sends normally while the selection is unchanged', async () => {
    const { transactionService, navigation } = await setup();

    await enterRecipient();
    await switchTo(NETWORK, ACCOUNT);
    expect(screen.getByPlaceholderText('Recipient address').props.value).toBe(RECIPIENT);
    await fireEvent.press(reviewButton());
    await fireEvent.press(await screen.findByTestId('review-confirm'));

    expect(transactionService.signAndBroadcast).toHaveBeenCalledTimes(1);
    expect(navigation.popToTop).toHaveBeenCalledTimes(1);
    expect(navigation.popTo).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast?.message).toBe('NFT sent');
  });
});
