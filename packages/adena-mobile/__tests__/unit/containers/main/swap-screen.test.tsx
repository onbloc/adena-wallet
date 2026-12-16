import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';

import { percentOfBalance, searchSwapTokens, sortSwapTokens, SwapScreen } from '../../../../src/containers/main/swap-screen';
import { AppError, AppErrorCode, TransactionPendingError } from '../../../../src/core/errors';
import { KeyringType } from '../../../../src/crypto/keyring';
import { GNO_FEE_POLICY } from '../../../../src/domain/fee';
import { SwapToken } from '../../../../src/domain/swap';
import { BroadcastResult } from '../../../../src/domain/transaction';
import { PENDING_NOTICE, PENDING_POLL_INTERVAL_MS, REPLACEABLE_NOTICE } from '../../../../src/hooks/use-pending-broadcast';
import type { MainStackParamList } from '../../../../src/navigation/types';
import { queryKeys } from '../../../../src/queries/query-keys';
import { DEFAULT_GNO_BROADCAST_TIMEOUT_MS } from '../../../../src/repositories/chain/gno/gno-provider';
import { BiometricOutcome } from '../../../../src/security/memory-secure-store';
import { SWAP_QUOTE_TTL_MS, SwapMaxResult } from '../../../../src/services/swap.service';
import { PREVIOUS_TRANSACTION_RESOLVED_MESSAGE, SignAndBroadcastOptions } from '../../../../src/services/transaction.service';
import { useSessionStore } from '../../../../src/stores/session.store';
import { useToastStore } from '../../../../src/stores/toast.store';
import { GnoswapFakeOptions, GNS, installGnoswapFakes, qeval, WUGNOT } from '../../../helpers/gnoswap-fakes';
import { submittedPending } from '../../../helpers/pending-journal';
import { renderScreen, resetStores, setupWallet, toastMessage } from '../../../helpers/render-screen';
import { createTestContainer } from '../../../helpers/test-container';

// Records each sheet's latest props so a test can dismiss it the way a drag or scrim tap does.
const mockSheetProps = new Map<string, { onClose: () => void }>();

jest.mock('../../../../src/components/molecules/bottom-sheet/bottom-sheet', () => {
  const actual = jest.requireActual('../../../../src/components/molecules/bottom-sheet/bottom-sheet');

  return {
    ...actual,
    BottomSheet: (props: { title: string; onClose: () => void }) => {
      mockSheetProps.set(props.title, props);

      return actual.BottomSheet(props);
    },
  };
});

const LOOKUP = { timeout: 3000 };

const press = async (label: string): Promise<void> => {
  await fireEvent.press(screen.getByRole('button', { name: label }));
};

const typeAmount = async (digits: string): Promise<void> => {
  for (const digit of digits) {
    await fireEvent.press(screen.getByRole('keyboardkey', { name: digit === '.' ? 'Decimal point' : digit }));
  }
};

// The fee line under the cards runs its own prepare; a test mocking the review's prepare waits for it first.
const feeShown = async (): Promise<void> => {
  await within(screen.getByTestId('swap-network-fee')).findByText('Network fee', undefined, LOOKUP);
};

type Wallet = Awaited<ReturnType<typeof setupWallet>>;

const setup = async (
  options: GnoswapFakeOptions = {},
  networkId?: string,
  beforeRender?: (wallet: Wallet) => void,
  makeParams?: (wallet: Wallet) => MainStackParamList['Swap'],
) => {
  const env = createTestContainer();
  const fakes = installGnoswapFakes(env, { grc20Balances: { [GNS]: '5000000' }, ...options });
  const wallet = await setupWallet(env);

  env.gno.state.balances[wallet.address] = '100000000ugnot';

  if (networkId) {
    env.container.networkService.selectNetwork(networkId);
  }

  beforeRender?.(wallet);

  const rendered = await renderScreen(SwapScreen, { env, params: makeParams?.(wallet) });

  return { ...wallet, ...fakes, ...rendered };
};

// Balances move held tokens to the top of the list, so the row is picked once they load.
const pickGns = async (): Promise<void> => {
  await screen.findByTestId('swap-sell-balance', undefined, LOOKUP);
  await fireEvent.press(screen.getByTestId('swap-select-buy'));
  await fireEvent.press(await screen.findByTestId(`swap-token-${GNS}`, undefined, LOOKUP));
  await screen.findByRole('button', { name: 'Token to buy, GNS' }, LOOKUP);
};

type ChatSwap = NonNullable<NonNullable<MainStackParamList['Swap']>['chatSwap']>;

const setupChatSwap = async (overrides: Partial<ChatSwap> = {}, options: GnoswapFakeOptions = {}) => {
  let recordBroadcast!: jest.SpyInstance;
  let recordFailure!: jest.SpyInstance;
  let canSubmit!: jest.SpyInstance;
  const result = await setup(options, undefined, ({ env }) => {
    const { aiSwapService } = env.container;

    recordBroadcast = jest.spyOn(aiSwapService, 'recordBroadcast').mockImplementation(() => undefined);
    recordFailure = jest.spyOn(aiSwapService, 'recordFailure').mockImplementation(() => undefined);
    canSubmit = jest.spyOn(aiSwapService, 'canSubmit').mockImplementation(() => recordBroadcast.mock.calls.length === 0);
  }, ({ account, network }) => ({
    chatSwap: {
      id: 'chat-swap',
      stage: 'swap',
      accountId: account.id,
      networkId: network.id,
      inputTokenId: network.nativeToken.id,
      outputTokenId: GNS,
      amount: '1',
      amountInRaw: '1000000',
      minimumAmountOut: '4130608',
      ...overrides,
    },
  }));

  return { ...result, recordBroadcast, recordFailure, canSubmit };
};

describe('SwapScreen Chat proposal', () => {
  beforeEach(resetStores);

  it('locks the exact-in form, requotes, reviews the minimum, and records the signed hash before broadcast', async () => {
    const { env, navigation, routeBodies, recordBroadcast, recordFailure } = await setupChatSwap();
    const broadcast = env.container.transactionService.broadcast.bind(env.container.transactionService);
    const send = jest.spyOn(env.container.transactionService, 'broadcast').mockImplementation((signed, network) => {
      expect(recordBroadcast).toHaveBeenCalledWith('chat-swap', 'swap', expect.stringMatching(/^[0-9A-F]{64}$/));

      return broadcast(signed, network);
    });

    await screen.findByRole('button', { name: 'Review' }, LOOKUP);
    expect(within(screen.getByTestId('swap-sell')).getByText('1')).toBeTruthy();
    expect(within(screen.getByTestId('swap-sell')).getByText('GNOT')).toBeTruthy();
    expect(within(screen.getByTestId('swap-buy')).getByText('GNS')).toBeTruthy();
    expect(screen.queryByRole('keyboardkey', { name: '1' })).toBeNull();
    ['Swap settings', 'Switch tokens', 'Sell amount', 'Buy amount', 'Max', 'Token to sell, GNOT', 'Token to buy, GNS'].forEach((name) => {
      expect(screen.queryByRole('button', { name })).toBeNull();
    });
    expect(routeBodies.at(-1)).toEqual({ inputTokenPath: WUGNOT, outputTokenPath: GNS, exactType: 'EXACT_IN', amount: '1000000' });

    await press('Review');
    await fireEvent.press(await screen.findByTestId('swap-review-more', undefined, LOOKUP));
    expect(within(screen.getByTestId('swap-review-details')).getByText('4.130608 GNS')).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    expect(recordBroadcast).not.toHaveBeenCalled();

    // goBack must wait for the review sheet to close, or it would pop the sheet instead of returning to Chat.
    navigation.isFocused.mockReturnValue(false);
    navigation.getState.mockReturnValue({ index: 1, routes: [{ key: 'test-route', name: 'Swap' }, { key: 'sheet', name: 'Sheet' }] });
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await waitFor(() => expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.'), LOOKUP);
    expect(navigation.goBack).not.toHaveBeenCalled();
    navigation.isFocused.mockReturnValue(true);
    await act(async () => navigation.emit('focus'));
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
    expect(navigation.popTo).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    expect(recordBroadcast).toHaveBeenCalledTimes(1);
    expect(recordFailure).not.toHaveBeenCalled();
  });

  it('does not refuse the same quote because the page rounds its slippage differently from the proposal', async () => {
    // The quote is 4151365: the proposal's 0.5% minimum rounds to 4130609, the page's own to 4130608.
    await setupChatSwap({ minimumAmountOut: '4130609' });

    expect(await screen.findByRole('button', { name: 'Review' }, LOOKUP)).toBeTruthy();
    expect(screen.queryByText(/does not meet the proposal’s minimum received/)).toBeNull();
  });

  it('does not allow review when the fresh estimated output is below the Chat minimum', async () => {
    const { env, navigation, recordBroadcast } = await setupChatSwap({ minimumAmountOut: '4151366' });

    expect(await screen.findByText(/does not meet the proposal’s minimum received/, undefined, LOOKUP)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
    await press('Back to Chat');
    expect(navigation.goBack).toHaveBeenCalled();
    expect(env.gno.state.broadcasts).toHaveLength(0);
    expect(recordBroadcast).not.toHaveBeenCalled();
  });

  it('locks the requested receive amount and only broadcasts an exact-output swap after approval', async () => {
    const { env, navigation, routeBodies, recordBroadcast } = await setupChatSwap({
      amount: '4',
      amountInRaw: undefined,
      minimumAmountOut: '3999997',
      exactOut: { targetAmountOut: '4000000', maximumAmountIn: '970000' },
    });

    await screen.findByRole('button', { name: 'Review' }, LOOKUP);
    expect(within(screen.getByTestId('swap-buy')).getByText('4')).toBeTruthy();
    expect(routeBodies.at(-1)).toEqual({ inputTokenPath: WUGNOT, outputTokenPath: GNS, exactType: 'EXACT_OUT', amount: '4000000' });

    await press('Review');
    expect(env.gno.state.broadcasts).toHaveLength(0);
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled(), LOOKUP);
    expect(env.gno.state.broadcasts).toHaveLength(1);
    expect(recordBroadcast).toHaveBeenCalledWith('chat-swap', 'swap', expect.any(String));
  });

  it('refuses a new exact-output quote above the maximum spend', async () => {
    const { env, recordBroadcast } = await setupChatSwap({
      amount: '4',
      amountInRaw: undefined,
      minimumAmountOut: '3999997',
      exactOut: { targetAmountOut: '4000000', maximumAmountIn: '900000' },
    });

    expect(await screen.findByText(/exceeds the proposal’s maximum spend/, undefined, LOOKUP)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
    expect(env.gno.state.broadcasts).toHaveLength(0);
    expect(recordBroadcast).not.toHaveBeenCalled();
  });

  it('routes a Chat unwrap through the normal unwrap review without a router quote', async () => {
    const { env, navigation, routeBodies, recordBroadcast } = await setupChatSwap({
      stage: 'unwrap',
      inputTokenId: WUGNOT,
      outputTokenId: 'ugnot',
      minimumAmountOut: undefined,
    }, { grc20Balances: { [WUGNOT]: '5000000' }, decimals: { [WUGNOT]: 0 } });

    await screen.findByRole('button', { name: 'Review unwrap' }, LOOKUP);
    await press('Review unwrap');
    expect(await screen.findByText('You’re unwrapping', undefined, LOOKUP)).toBeTruthy();
    expect(routeBodies).toHaveLength(0);

    await fireEvent.press(screen.getByTestId('review-confirm'));
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled(), LOOKUP);
    expect(env.gno.state.broadcasts).toHaveLength(1);
    expect(recordBroadcast).toHaveBeenCalledWith('chat-swap', 'unwrap', expect.stringMatching(/^[0-9A-F]{64}$/));
  });

  it('does not open review for a proposal approved on another account', async () => {
    const { routeBodies, canSubmit } = await setupChatSwap({ accountId: 'other-account' });

    expect(await screen.findByText(/proposal is no longer available/, undefined, LOOKUP)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
    expect(canSubmit).not.toHaveBeenCalled();
    expect(routeBodies).toHaveLength(0);
  });

  it('rejects a changed raw amount before quoting', async () => {
    const { routeBodies } = await setupChatSwap({ amount: '1.1' });

    expect(await screen.findByText(/pair or amount no longer matches/, undefined, LOOKUP)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
    expect(routeBodies).toHaveLength(0);
  });

  it('blocks confirmation when the stage is attempted while review is open', async () => {
    const { env, canSubmit, recordBroadcast } = await setupChatSwap();

    await screen.findByRole('button', { name: 'Review' }, LOOKUP);
    await press('Review');
    const confirm = await screen.findByTestId('review-confirm', undefined, LOOKUP);

    canSubmit.mockReturnValue(false);
    await fireEvent.press(confirm);
    expect(await within(screen.getByTestId('swap-review')).findByText(/proposal is no longer available/, undefined, LOOKUP)).toBeTruthy();
    expect(recordBroadcast).not.toHaveBeenCalled();
    expect(env.gno.state.broadcasts).toHaveLength(0);
  });

  it.each(['becomes unavailable', 'is closed'] as const)('signs nothing when the Chat review %s during the final funds check', async (outcome) => {
    const { env, canSubmit, recordBroadcast, unmount } = await setupChatSwap();
    const heldFunds = Promise.withResolvers<void>();
    const funds = jest.spyOn(env.container.transactionService, 'assertSufficientFunds').mockReturnValueOnce(heldFunds.promise);
    const sign = jest.spyOn(env.container.transactionService, 'sign');
    const submit = jest.spyOn(env.container.swapService, 'submit');

    await screen.findByRole('button', { name: 'Review' }, LOOKUP);
    await press('Review');
    await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));
    await waitFor(() => expect(funds).toHaveBeenCalled(), LOOKUP);

    if (outcome === 'is closed') {
      await unmount();
    }
    else {
      canSubmit.mockReturnValue(false);
    }

    await act(async () => {
      heldFunds.resolve();
      await expect(submit.mock.results[0].value).rejects.toThrow(/proposal is no longer available/);
    });

    expect(sign).not.toHaveBeenCalled();
    expect(recordBroadcast).not.toHaveBeenCalled();
    expect(env.gno.state.broadcasts).toHaveLength(0);
  });

  it('returns to Chat when a pending proposal is reconciled before its broadcast response', async () => {
    const { env, account, network, navigation, recordBroadcast } = await setupChatSwap();
    const heldBroadcast = Promise.withResolvers<{ hash: string; height: string; committed: boolean }>();
    const broadcast = jest.spyOn(env.container.transactionService, 'broadcast').mockReturnValueOnce(heldBroadcast.promise);

    await screen.findByRole('button', { name: 'Review' }, LOOKUP);
    await press('Review');
    await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));
    await waitFor(() => expect(broadcast).toHaveBeenCalled(), LOOKUP);
    const hash = recordBroadcast.mock.calls[0][2] as string;

    env.gno.state.transactions[hash] = 'committed';
    await act(async () => {
      await env.container.transactionService.reconcilePending(account, network);
    });
    expect(navigation.goBack).not.toHaveBeenCalled();

    await act(async () => heldBroadcast.resolve({ hash, height: '0', committed: false }));
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1), LOOKUP);
    expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.');
    expect(navigation.popTo).not.toHaveBeenCalled();
    expect(env.container.pendingBroadcastRepository.list(account.id, network.chainId)).toEqual([]);
  });

  it.each(['definite rejection', 'unknown transport outcome'] as const)('records a signed stage with %s without allowing a repeat', async (outcome) => {
    const { env, recordBroadcast, recordFailure } = await setupChatSwap();
    const rejected = outcome === 'definite rejection';

    jest.spyOn(env.container.transactionService, 'broadcast').mockImplementation(async () => {
      const hash = recordBroadcast.mock.calls[0][2] as string;

      throw rejected
        ? new AppError(AppErrorCode.TRANSACTION_FAILED, 'Node rejected transaction')
        : new TransactionPendingError(hash);
    });

    await screen.findByRole('button', { name: 'Review' }, LOOKUP);
    await press('Review');
    await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));

    if (rejected) {
      await screen.findByText('Node rejected transaction', undefined, LOOKUP);
      const [id, stage, hash] = recordBroadcast.mock.calls[0];

      expect(recordFailure).toHaveBeenCalledWith(id, stage, hash);
      expect(screen.getByTestId('review-confirm').props.accessibilityState).toMatchObject({ disabled: true });
    }
    else {
      await screen.findByText('Swap pending', undefined, LOOKUP);
      expect(recordBroadcast).toHaveBeenCalledTimes(1);
      expect(recordFailure).not.toHaveBeenCalled();
    }
  });
});

describe('SwapScreen', () => {
  beforeEach(resetStores);

  afterEach(() => act(() => new Promise<void>((done) => {
    setTimeout(done, 0);
  })));

  it('offers Max in the sell card, with no percentage chips, close button or buy suggestions', async () => {
    const { navigation } = await setup();

    await screen.findByLabelText('Balance 100', undefined, LOOKUP);

    expect(within(screen.getByTestId('swap-sell')).getByRole('button', { name: 'Max' }).props.accessibilityState).toMatchObject({ disabled: false });
    ['25%', '50%', '75%', 'Close', 'Buy GNS'].forEach(label => expect(screen.queryByRole('button', { name: label })).toBeNull());
    // Swipe-down closes the modal instead; only a broadcast turns it off.
    expect(navigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
  });

  it('starts with GNOT to sell and asks for a token to buy', async () => {
    await setup();

    expect(await screen.findByLabelText('Balance 100', undefined, LOOKUP)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Token to sell, GNOT' })).toBeTruthy();
    expect(screen.getByTestId('swap-select-buy')).toBeTruthy();
    expect(screen.getByText('Select a token')).toBeTruthy();
  });

  it('quotes through the router dry run and enables review', async () => {
    const { dryExpressions } = await setup();

    await pickGns();
    expect(screen.getByText('Enter an amount')).toBeTruthy();
    await typeAmount('1');
    expect(await screen.findByText('4.15136', undefined, LOOKUP)).toBeTruthy();
    expect(screen.getByText('Review')).toBeTruthy();
    expect(dryExpressions).toHaveLength(1);
    expect(screen.queryByText(/^1 GNOT = /)).toBeNull();
  });

  it('shows the quoted swap\'s network fee under the cards, in USD when GNOT has a price', async () => {
    const { env } = await setup();

    jest.spyOn(env.container.transactionService, 'estimateFee')
      .mockResolvedValue({ gasUsed: '1000000', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY });
    await pickGns();
    expect(within(screen.getByTestId('swap-network-fee')).queryByText('Network fee')).toBeNull();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    // 1,100 ugnot at the Average tier is far below a cent.
    expect(await within(screen.getByTestId('swap-network-fee')).findByText('<$0.01', undefined, LOOKUP)).toBeTruthy();
    expect(within(screen.getByTestId('swap-network-fee')).getByText('Network fee')).toBeTruthy();
  });

  it('estimates the fee line without signing and drops it once the amount exceeds the balance', async () => {
    const { env } = await setup();
    const estimate = jest.spyOn(env.container.transactionService, 'estimateFee')
      .mockResolvedValue({ gasUsed: '1000000', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY });

    await pickGns();
    await typeAmount('1');
    await feeShown();
    expect(estimate.mock.calls.every(call => call[3]?.signing === false)).toBe(true);

    await typeAmount('000');
    expect(await screen.findByText('Not enough GNOT', undefined, LOOKUP)).toBeTruthy();
    expect(within(screen.getByTestId('swap-network-fee')).queryByText('Network fee')).toBeNull();
  });

  it('greys an empty estimate but keeps the typed card dark', async () => {
    await setup();

    await pickGns();
    expect(StyleSheet.flatten(within(screen.getByRole('button', { name: 'Sell amount' })).getByText('0').props.style).color).not.toBe(StyleSheet.flatten(within(screen.getByRole('button', { name: 'Buy amount' })).getByText('0').props.style).color);
  });

  it('announces each amount field value and marks the estimated one busy while quoting', async () => {
    await setup();

    await pickGns();
    await typeAmount('1');
    expect(screen.getByRole('button', { name: 'Sell amount' }).props.accessibilityValue).toEqual({ text: '1' });
    expect(screen.getByRole('button', { name: 'Buy amount' }).props.accessibilityState).toMatchObject({ busy: true });
    await screen.findByText('4.15136', undefined, LOOKUP);
    expect(screen.getByRole('button', { name: 'Buy amount' }).props.accessibilityValue).toEqual({ text: '4.15136' });
    expect(screen.getByRole('button', { name: 'Buy amount' }).props.accessibilityState).toMatchObject({ busy: false });
  });

  it('flags an amount above the balance', async () => {
    await setup();

    await pickGns();
    await typeAmount('200');
    expect(await screen.findByText('Not enough GNOT', undefined, LOOKUP)).toBeTruthy();
    expect(screen.getByTestId('swap-sell-balance').props.children).toBe('100 GNOT');
  });

  it('falls back to the bundled reserve without a token to buy and says the max is approximate', async () => {
    await setup();
    await screen.findByLabelText('Balance 100', undefined, LOOKUP);

    await press('Max');
    // 100 GNOT minus the 1 GNOT fallback reserve from dex-apis.json.
    expect(await screen.findByText('99', undefined, LOOKUP)).toBeTruthy();
    expect(screen.getByText(/1 GNOT is kept back\. The amount is approximate\./)).toBeTruthy();
  });

  it('sizes the native Max from the simulated swap fee and storage deposit', async () => {
    const { env } = await setup();

    jest.spyOn(env.container.transactionService, 'estimateFee')
      .mockResolvedValue({ gasUsed: '1000000', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY, storageDeposit: '2500000' });
    const maxInputAmount = jest.spyOn(env.container.swapService, 'maxInputAmount');

    await pickGns();
    await press('Max');
    // 100 GNOT - 1,320 ugnot (fee x1.2) - 2.5 GNOT deposit.
    expect(await screen.findByText('97.49868', undefined, LOOKUP)).toBeTruthy();
    // A second Max reuses the cached estimate.
    await typeAmount('1');
    await press('Max');
    expect(within(screen.getByTestId('swap-sell')).getByText('97.49868')).toBeTruthy();
    expect(maxInputAmount).toHaveBeenCalledTimes(1);
  });

  it('shows the fee message when the fee exceeds the balance', async () => {
    const { env, address } = await setup();

    env.gno.state.balances[address] = '1500ugnot';
    jest.spyOn(env.container.transactionService, 'estimateFee')
      .mockResolvedValue({ gasUsed: '1000000', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY });
    await pickGns();
    await screen.findByLabelText('Balance 0.0015', undefined, LOOKUP);
    await press('Max');
    expect(await screen.findByText('Insufficient GNOT for the network fee', undefined, LOOKUP)).toBeTruthy();
  });

  it('ignores a max estimate that lands after the amount was edited', async () => {
    const { env } = await setup();
    let resolve!: (value: SwapMaxResult) => void;

    jest.spyOn(env.container.swapService, 'maxInputAmount').mockReturnValue(new Promise((done) => {
      resolve = done;
    }));
    await pickGns();
    await press('Max');
    expect(screen.getByRole('button', { name: 'Max' }).props.accessibilityState).toMatchObject({ busy: true });
    await typeAmount('5');
    await act(async () => resolve({ amount: '97000000', approximate: false }));
    expect(within(screen.getByTestId('swap-sell')).getByText('5')).toBeTruthy();
    expect(screen.queryByText('97')).toBeNull();
    expect(screen.getByRole('button', { name: 'Max' }).props.accessibilityState).toMatchObject({ busy: false });
  });

  it('flips the tokens and keeps the typed amount with its token, like Uniswap', async () => {
    const { routeBodies } = await setup();

    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Switch tokens');
    expect(screen.getByRole('button', { name: 'Token to sell, GNS' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Token to buy, GNOT' })).toBeTruthy();
    // The typed 1 GNOT is now the exact output; the GNS to sell is quoted.
    expect(screen.getByRole('button', { name: 'Buy amount' }).props.accessibilityState).toMatchObject({ selected: true });
    expect(within(screen.getByTestId('swap-buy')).getByText('1')).toBeTruthy();
    await waitFor(() => expect(routeBodies.at(-1)).toMatchObject({ exactType: 'EXACT_OUT', amount: '1000000', outputTokenPath: 'gno.land/r/gnoland/wugnot.wugnot' }), LOOKUP);
  });

  it('quotes the input when the buy card is typed and reviews with max sent', async () => {
    const { routeBodies, dryExpressions } = await setup();

    await pickGns();
    await fireEvent.press(screen.getByRole('button', { name: 'Buy amount' }));
    expect(screen.getByRole('button', { name: 'Buy amount' }).props.accessibilityState).toMatchObject({ selected: true });
    await typeAmount('4');
    expect(await within(screen.getByTestId('swap-sell')).findByText('0.962929', undefined, LOOKUP)).toBeTruthy();
    expect(routeBodies.at(-1)).toEqual({ inputTokenPath: 'gno.land/r/gnoland/wugnot.wugnot', outputTokenPath: GNS, exactType: 'EXACT_OUT', amount: '4000000' });
    expect(dryExpressions.at(-1)).toContain('"4000000", "EXACT_OUT"');

    await press('Review');
    expect(await screen.findByText('You’re swapping', undefined, LOOKUP)).toBeTruthy();
    // The cards show the quote; the captions read out which side is estimated.
    expect(screen.getByLabelText(/^You pay \(estimated\), 0\.962929 GNOT/)).toBeTruthy();
    expect(screen.getByLabelText(/^You receive, 4 GNS/)).toBeTruthy();
    // The maximum sent replaces the minimum received, under Show more.
    expect(screen.queryByText('Max. sent')).toBeNull();
    await fireEvent.press(screen.getByTestId('swap-review-more'));
    expect(screen.getByText('Max. sent')).toBeTruthy();
    expect(screen.queryByText('Min. received')).toBeNull();
    // ceil(962,929 x 1.005) = 967,744.
    expect(within(screen.getByTestId('swap-review-details')).getByText('0.967744 GNOT')).toBeTruthy();
    // The native-input warning names the maximum that is wrapped, without Show more.
    await fireEvent.press(screen.getByTestId('swap-review-more'));
    expect(screen.queryByText('Max. sent')).toBeNull();
    expect(screen.getByText(/^0\.967744 GNOT is wrapped for the swap; what it doesn’t use stays in your wallet as wugnot/)).toBeTruthy();
  });

  it('shows the exact output in the review at full precision', async () => {
    await setup();

    await pickGns();
    await fireEvent.press(screen.getByRole('button', { name: 'Buy amount' }));
    await typeAmount('4.123456');
    await within(screen.getByTestId('swap-sell')).findByText('0.962929', undefined, LOOKUP);
    await press('Review');
    await screen.findByText('You’re swapping', undefined, LOOKUP);
    expect(screen.getByText('4.123456 GNS')).toBeTruthy();
  });

  it('checks the balance against amountInMax for an exact output', async () => {
    const { env, address } = await setup();

    env.gno.state.balances[address] = '965000ugnot';
    await pickGns();
    await screen.findByLabelText('Balance 0.965', undefined, LOOKUP);
    await fireEvent.press(screen.getByRole('button', { name: 'Buy amount' }));
    await typeAmount('4');
    // 962,929 quoted fits, but the 967,744 maximum does not.
    expect(await screen.findByText('Not enough GNOT', undefined, LOOKUP)).toBeTruthy();
  });

  it('switches back to an exact input when Max is used', async () => {
    await setup();

    await pickGns();
    await fireEvent.press(screen.getByRole('button', { name: 'Buy amount' }));
    await typeAmount('4');
    await within(screen.getByTestId('swap-sell')).findByText('0.962929', undefined, LOOKUP);
    await press('Max');
    // Balance minus the simulated fee x1.2 of the fake node (no storage deposit).
    expect(await within(screen.getByTestId('swap-sell')).findByText(/^99\.9998/, undefined, LOOKUP)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sell amount' }).props.accessibilityState).toMatchObject({ selected: true });
  });

  it('keeps the shown estimate when focus moves to the other card', async () => {
    await setup();

    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await fireEvent.press(screen.getByRole('button', { name: 'Buy amount' }));
    expect(within(screen.getByTestId('swap-buy')).getByText('4.151365')).toBeTruthy();
    await fireEvent.press(screen.getByRole('keyboardkey', { name: 'Delete' }));
    expect(within(screen.getByTestId('swap-buy')).getByText('4.15136')).toBeTruthy();
  });

  it('says an amount beyond int64 raw units is too large instead of offering a retry', async () => {
    const { routeBodies } = await setup();

    await pickGns();
    await fireEvent.press(screen.getByRole('button', { name: 'Buy amount' }));
    // 10^13 GNS is 10^19 raw units, above int64.
    await typeAmount('10000000000000');
    expect(await screen.findByText('Amount too large', undefined, LOOKUP)).toBeTruthy();
    await act(() => new Promise<void>((done) => {
      setTimeout(done, 600);
    }));
    expect(screen.getByText('Amount too large')).toBeTruthy();
    expect(screen.queryByText('Retry quote')).toBeNull();
    expect(screen.queryByText('Enter an amount greater than zero')).toBeNull();
    expect(routeBodies).toHaveLength(0);
  });

  it('searches the token selector by symbol and package path', async () => {
    await setup();
    await screen.findByLabelText('Balance 100', undefined, LOOKUP);

    await press('Token to sell, GNOT');
    await fireEvent.changeText(screen.getByLabelText('Search tokens'), 'gnomi');
    expect(screen.getByTestId('swap-token-gno.land/r/nym-thegnomic001/gnomic.GNOMIC')).toBeTruthy();
    expect(screen.getByTestId('swap-token-gno.land/r/g1n4pl5uc4yt5r96m9w6fmdznx3x0jyg8l6arhmt/gnomi/padv3.GNOMI')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Search tokens'), 'nym-thegnomic');
    expect(screen.queryByTestId('swap-token-gno.land/r/g1n4pl5uc4yt5r96m9w6fmdznx3x0jyg8l6arhmt/gnomi/padv3.GNOMI')).toBeNull();
    await fireEvent.press(screen.getByTestId('swap-token-gno.land/r/nym-thegnomic001/gnomic.GNOMIC'));
    expect(screen.getByRole('button', { name: 'Token to sell, GNOMIC' })).toBeTruthy();
  });

  it('shows insufficient liquidity when no route exists', async () => {
    await setup({ route: { estimatedRoutes: [] }, pools: [] });

    await pickGns();
    await typeAmount('1');
    expect(await screen.findByText('Insufficient liquidity', undefined, LOOKUP)).toBeTruthy();
  });

  it('offers a retry instead of insufficient liquidity when the swap APIs are unreachable', async () => {
    await setup({ route: null, pools: null });

    await pickGns();
    await typeAmount('1');
    expect(await screen.findByText('Retry quote', undefined, LOOKUP)).toBeTruthy();
    expect(screen.queryByText('Insufficient liquidity')).toBeNull();
  });

  it('stops offering review when a background quote refresh fails, until a retry succeeds', async () => {
    let down = false;
    const { client } = await setup({
      drySwap: (expression) => {
        if (down) {
          throw new Error('socket hang up');
        }

        return qeval.drySwapSplit.replace('"1000000"', `"${/"(\d+)", "EXACT_IN"/.exec(expression)?.[1]}"`);
      },
    });

    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    down = true;
    await act(() => client.refetchQueries({ queryKey: [...queryKeys.all, 'swap-quote'] }));

    expect(await screen.findByText('Retry quote', undefined, LOOKUP)).toBeTruthy();
    expect(screen.queryByText('Review')).toBeNull();
    expect(screen.queryByText('4.15136')).toBeNull();
    down = false;
    await press('Retry quote');
    expect(await screen.findByText('Review', undefined, LOOKUP)).toBeTruthy();
  });

  it('offers a retry instead of review once the shown quote is past its TTL', async () => {
    await setup();
    await pickGns();
    // The screen's clock runs past the TTL; the service still stamps quotes with the real time.
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + SWAP_QUOTE_TTL_MS + 1000);

    try {
      await typeAmount('1');
      expect(await screen.findByText('Retry quote', undefined, LOOKUP)).toBeTruthy();
      expect(screen.queryByText('Review')).toBeNull();
      expect(screen.getByText('The quote expired. Fetch a new one.')).toBeTruthy();
    }
    finally {
      now.mockRestore();
    }
  });

  it('reviews and submits the swap, then closes the modal with a toast naming it', async () => {
    const { env, navigation } = await setup();

    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    expect(await screen.findByText('You’re swapping', undefined, LOOKUP)).toBeTruthy();
    expect(screen.getByText('GnoSwap')).toBeTruthy();
    expect(screen.getByLabelText(/^You pay, 1 GNOT/)).toBeTruthy();
    expect(screen.getByLabelText(/^You receive \(estimated\), 4\.15136 GNS/)).toBeTruthy();
    // Collapsed, only the network fee shows.
    const details = (): string[] => within(screen.getByTestId('swap-review-details')).queryAllByText(/./).map(node => String(node.props.children));

    expect(details()).toEqual(['Network fee', expect.any(String)]);
    await fireEvent.press(screen.getByTestId('swap-review-more'));
    expect(screen.getByText('Show less')).toBeTruthy();
    expect(details().filter((_, index) => index % 2 === 0)).toEqual(['Rate', 'Max slippage', 'Min. received', 'Fee (0.15%)', 'Network fee']);
    expect(screen.getByText(/^1 GNOT = 4\.15136 GNS/)).toBeTruthy();
    expect(screen.getByText('0.5%')).toBeTruthy();
    // Auto 0.5% of 4,151,365.
    expect(screen.getByText('4.130608 GNS')).toBeTruthy();
    ['Route', 'Router fee', 'Deadline', 'Network', 'Price impact'].forEach(label => expect(screen.queryByText(label)).toBeNull());
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await waitFor(() => expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.'), LOOKUP);
    expect(useToastStore.getState().toast).toMatchObject({ tone: 'success', placement: 'top' });
    expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
    expect(env.gno.state.broadcasts).toHaveLength(1);
  });

  describe('closing on confirmation', () => {
    const SWAP = { key: 'test-route', name: 'Swap' };
    const MAIN = { key: 'main', name: 'Main' };
    const SHEET = { key: 'sheet', name: 'Sheet' };
    const DAPP = { key: 'dapp', name: 'DappRequest' };

    const confirm = async (): Promise<void> => {
      await pickGns();
      await typeAmount('1');
      await screen.findByText('4.15136', undefined, LOOKUP);
      await press('Review');
      await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));
    };

    it('leaves at once when only its own sheet covers the swap', async () => {
      const { navigation } = await setup();

      navigation.isFocused.mockReturnValue(false);
      navigation.getState.mockReturnValue({ index: 2, routes: [MAIN, SWAP, SHEET] });
      await confirm();
      await waitFor(() => expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.'), LOOKUP);
      expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
    });

    it.each([
      ['a dApp request', [MAIN, SWAP, DAPP]],
      ['a dApp request with its own sheet', [MAIN, SWAP, SHEET, DAPP, { ...SHEET, key: 'sheet-2' }]],
    ])('announces at once but stays under %s, leaving once the swap is back on top', async (_, routes) => {
      const { navigation } = await setup();

      navigation.isFocused.mockReturnValue(false);
      navigation.getState.mockReturnValue({ index: routes.length - 1, routes });
      // A focus before any confirmation leaves nothing.
      await act(async () => navigation.emit('focus'));
      await confirm();
      await waitFor(() => expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.'), LOOKUP);
      expect(useToastStore.getState().toast).toMatchObject({ tone: 'success', placement: 'top' });
      expect(navigation.popTo).not.toHaveBeenCalled();

      navigation.isFocused.mockReturnValue(true);
      await act(async () => navigation.emit('focus'));
      expect(navigation.popTo).toHaveBeenCalledTimes(1);
      expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
      await act(async () => navigation.emit('focus'));
      expect(navigation.popTo).toHaveBeenCalledTimes(1);
    });

    it('stays under a dApp request when a mempool-only swap confirms while its pending view is up', async () => {
      const { env, account, network, navigation } = await setup();
      let committed = false;

      jest.spyOn(env.container.swapService, 'submit').mockImplementationOnce(submittedPending(env.container.pendingBroadcastRepository, { hash: 'SUBMITTED', height: '0', committed: false }));
      jest.spyOn(env.container.transactionService, 'reconcilePending').mockImplementation(async () => {
        const [record] = env.container.pendingBroadcastRepository.list(account.id, network.chainId);

        return committed && record
          ? { status: 'none', settled: [{ id: record.id, status: 'committed', hash: 'SUBMITTED' }] }
          : { status: 'pending', settled: [] };
      });
      await confirm();
      expect(await screen.findByText('Swap pending', undefined, LOOKUP)).toBeTruthy();

      navigation.isFocused.mockReturnValue(false);
      navigation.getState.mockReturnValue({ index: 2, routes: [MAIN, SWAP, DAPP] });
      committed = true;
      await waitFor(() => expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.'), { timeout: PENDING_POLL_INTERVAL_MS + 2000 });
      expect(navigation.popTo).not.toHaveBeenCalled();

      navigation.isFocused.mockReturnValue(true);
      await act(async () => navigation.emit('focus'));
      expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
    }, 15_000);
  });

  describe('completion toast amounts', () => {
    const confirmAndRead = async (): Promise<string | undefined> => {
      await press('Review');
      await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));
      await waitFor(() => expect(toastMessage()).toMatch(/^Swapped /), LOOKUP);

      return toastMessage();
    };

    // GNS to sell, native GNOT to buy.
    const pickGnsToGnot = async (): Promise<void> => {
      await screen.findByTestId('swap-sell-balance', undefined, LOOKUP);
      await press('Token to sell, GNOT');
      await fireEvent.press(await screen.findByTestId(`swap-token-${GNS}`, undefined, LOOKUP));
      await fireEvent.press(screen.getByTestId('swap-select-buy'));
      await fireEvent.press(await screen.findByTestId('swap-token-ugnot', undefined, LOOKUP));
      await screen.findByRole('button', { name: 'Token to buy, GNOT' }, LOOKUP);
    };

    it('names an exact input in full', async () => {
      await setup();
      await pickGns();
      await typeAmount('12.345678');
      await screen.findByText('Review', undefined, LOOKUP);

      expect(await confirmAndRead()).toBe('Swapped 12.345678 GNOT for ~4.15136 GNS.');
    });

    it('names the GNOT an exact-input swap unwraps, not the wrapped output', async () => {
      await setup({ grc20Balances: { [GNS]: '5000000' } });
      await pickGnsToGnot();
      await typeAmount('1');
      await screen.findByText('Review', undefined, LOOKUP);

      // Withdraw(minAmountOut): auto 0.5% below the 4,151,365 quoted, in full.
      expect(await confirmAndRead()).toBe('Swapped 1 GNS for ~4.130608 GNOT.');
    });

    it('names the GNOT an exact-output swap unwraps, at full precision', async () => {
      const { env } = await setup({ grc20Balances: { [GNS]: '5000000' } });
      const prepare = jest.spyOn(env.container.swapService, 'prepare');

      await pickGnsToGnot();
      await fireEvent.press(screen.getByRole('button', { name: 'Buy amount' }));
      await typeAmount('1');
      await within(screen.getByTestId('swap-sell')).findByText('0.962929', undefined, LOOKUP);
      const message = await confirmAndRead();
      const signed = await prepare.mock.results.at(-1)!.value;

      // The requested 1 GNOT less the router's per-hop rounding tolerance is what Withdraw unwraps.
      expect(signed.minAmountOut).not.toBe('1000000');
      expect(message).toBe(`Swapped ~0.962929 GNS for ${Number(signed.minAmountOut) / 1e6} GNOT.`);
    });
  });

  it('hides Back and shows progress while the swap is submitted, and steps back to the form otherwise', async () => {
    const { env } = await setup();
    let resolveSubmit!: (value: { hash: string; height: string; committed: boolean }) => void;

    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await screen.findByText('You’re swapping', undefined, LOOKUP);
    await fireEvent.press(screen.getByTestId('review-back'));
    expect(screen.queryByText('You’re swapping')).toBeNull();
    expect(within(screen.getByTestId('swap-sell')).getByText('1')).toBeTruthy();

    jest.spyOn(env.container.swapService, 'submit').mockReturnValueOnce(new Promise((done) => {
      resolveSubmit = done;
    }));
    await press('Review');
    await screen.findByText('You’re swapping', undefined, LOOKUP);
    await fireEvent.press(screen.getByTestId('review-confirm'));
    expect(await screen.findByText('Submitting swap…', undefined, LOOKUP)).toBeTruthy();
    expect(screen.queryByTestId('review-back')).toBeNull();
    expect(screen.getByTestId('review-confirm').props.accessibilityState).toMatchObject({ busy: true });
    await act(async () => resolveSubmit({ hash: 'DONE', height: '10', committed: true }));
  });

  it('submits the swap only after the transaction biometric check passes', async () => {
    const { env } = await setup();

    await env.container.walletService.enableTransactionBiometrics({ title: 'Turn on' });
    env.secureStore.biometricOutcome = BiometricOutcome.CANCEL;
    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    expect(await screen.findByText('You’re swapping', undefined, LOOKUP)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await waitFor(() => expect(screen.getByTestId('review-confirm')).toBeEnabled());
    expect(env.gno.state.broadcasts).toHaveLength(0);
    expect(screen.getByText('You’re swapping')).toBeTruthy();

    env.secureStore.biometricOutcome = BiometricOutcome.SUCCESS;
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await waitFor(() => expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.'), LOOKUP);
    expect(env.gno.state.broadcasts).toHaveLength(1);
  });

  it('does not submit when the review closed while the biometric prompt was up', async () => {
    const { env } = await setup();
    let pass: () => void = () => undefined;

    await env.container.walletService.enableTransactionBiometrics({ title: 'Turn on' });
    const confirm = jest.spyOn(env.container.walletService, 'confirmTransactionBiometrics').mockImplementationOnce(() => new Promise<void>((resolve) => {
      pass = resolve;
    }));
    const submit = jest.spyOn(env.container.swapService, 'submit');

    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await screen.findByText('You’re swapping', undefined, LOOKUP);
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await fireEvent.press(screen.getByTestId('review-back'));
    expect(screen.queryByText('You’re swapping')).toBeNull();
    // Reviewed again before the first prompt settles: that prompt must not submit this one either.
    await press('Review');
    await screen.findByText('You’re swapping', undefined, LOOKUP);
    await act(async () => pass());
    expect(submit).not.toHaveBeenCalled();
    expect(env.gno.state.broadcasts).toHaveLength(0);

    await fireEvent.press(screen.getByTestId('review-confirm'));
    await waitFor(() => expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.'), LOOKUP);
    expect(env.gno.state.broadcasts).toHaveLength(1);
  });

  it('clears a moved-quote review error once the quote is fetched again', async () => {
    const { env, dryExpressions } = await setup();
    const message = 'The quote is inconsistent. Fetch a new one.';

    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await feeShown();
    jest.spyOn(env.container.swapService, 'prepare').mockRejectedValueOnce(new AppError(AppErrorCode.SWAP_PRICE_MOVED, message));
    await press('Review');

    await waitFor(() => expect(dryExpressions).toHaveLength(2), LOOKUP);
    expect(await screen.findByText('Review', undefined, LOOKUP)).toBeTruthy();
    expect(screen.queryByText(message)).toBeNull();
    expect(toastMessage()).toBe(message);
  });

  it('keeps the pending notice visible next to a review error', async () => {
    const { env } = await setup({}, undefined, ({ env: testEnv, account: sender, network: current }) => {
      testEnv.container.pendingBroadcastRepository.add({ hashes: ['OLD'], accountId: sender.id, chainId: current.chainId, createdAt: Date.now(), sequence: '3', accountNumber: '7' });
    });

    await screen.findByText(REPLACEABLE_NOTICE, undefined, { timeout: PENDING_POLL_INTERVAL_MS + 2000 });
    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await feeShown();
    jest.spyOn(env.container.swapService, 'prepare').mockRejectedValueOnce(new Error('Simulation failed'));
    await press('Review');

    expect(await screen.findByText('Simulation failed', undefined, LOOKUP)).toBeTruthy();
    expect(screen.getByText(REPLACEABLE_NOTICE)).toBeTruthy();
  }, 15_000);

  it('drops the approximate-Max notice once the swap completes', async () => {
    const { env } = await setup();

    jest.spyOn(env.container.swapService, 'maxInputAmount').mockResolvedValue({ amount: '99000000', approximate: true });
    await pickGns();
    await press('Max');
    expect(await screen.findByText(/The amount is approximate\./, undefined, LOOKUP)).toBeTruthy();
    await screen.findByText('Review', undefined, LOOKUP);
    await press('Review');
    await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));

    await waitFor(() => expect(toastMessage()).toMatch(/^Swapped /), LOOKUP);
    expect(screen.queryByText(/The amount is approximate\./)).toBeNull();
  });

  it('closes the review and fetches a new quote when the price moved before confirm', async () => {
    let amountOut = '4151365';
    const { env } = await setup({ drySwap: () => `("1000000" string)\n("${amountOut}" string)\n(undefined)` });

    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await screen.findByText('You’re swapping', undefined, LOOKUP);
    amountOut = '4000000';
    await fireEvent.press(screen.getByTestId('review-confirm'));

    await waitFor(() => expect(screen.queryByText('You’re swapping')).toBeNull(), LOOKUP);
    expect(toastMessage()).toBe('The price moved beyond your slippage. Review a new quote.');
    expect(await within(screen.getByTestId('swap-buy')).findByText('4', undefined, LOOKUP)).toBeTruthy();
    expect(screen.getByText('Review')).toBeTruthy();
    expect(env.gno.state.broadcasts).toHaveLength(0);
  });

  it('labels the review fee with the reviewed network even if the current network changes', async () => {
    const { env, network } = await setup();

    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await screen.findByText('You’re swapping', undefined, LOOKUP);
    jest.spyOn(env.container.networkService, 'getCurrentNetwork')
      .mockReturnValue({ ...network, feeToken: { ...network.feeToken, symbol: 'OTHER' } });
    await act(async () => useSessionStore.setState(state => ({ revision: state.revision + 1 })));

    expect(screen.getAllByText(/ GNOT$/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/ OTHER$/)).toBeNull();
  });

  it('waits for a swap that was only accepted into the mempool instead of reporting it confirmed', async () => {
    const { env, navigation } = await setup();

    jest.spyOn(env.container.swapService, 'submit').mockImplementationOnce(submittedPending(env.container.pendingBroadcastRepository, { hash: 'SUBMITTED', height: '0', committed: false }));
    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));

    expect(await screen.findByText(PENDING_NOTICE, undefined, LOOKUP)).toBeTruthy();
    expect(toastMessage()).not.toMatch(/^Swapped /);
    expect(navigation.popTo).not.toHaveBeenCalled();
  });

  it('finishes like a direct confirmation when a mempool-only swap confirms while its pending view is up', async () => {
    const { env, account, network, navigation } = await setup();
    let committed = false;

    jest.spyOn(env.container.swapService, 'submit').mockImplementationOnce(submittedPending(env.container.pendingBroadcastRepository, { hash: 'SUBMITTED', height: '0', committed: false }));
    jest.spyOn(env.container.transactionService, 'reconcilePending').mockImplementation(async () => {
      const [record] = env.container.pendingBroadcastRepository.list(account.id, network.chainId);

      return committed && record
        ? { status: 'none', settled: [{ id: record.id, status: 'committed', hash: 'SUBMITTED' }] }
        : { status: 'pending', settled: [] };
    });
    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));
    expect(await screen.findByText('Swap pending', undefined, LOOKUP)).toBeTruthy();

    committed = true;
    await waitFor(() => expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.'), { timeout: PENDING_POLL_INTERVAL_MS + 2000 });
    expect(useToastStore.getState().toast?.placement).toBe('top');
    expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
  }, 15_000);

  it('keeps the swap being typed when an earlier mempool-only swap confirms later', async () => {
    const { env, account, network, navigation } = await setup();
    let committed = false;

    jest.spyOn(env.container.swapService, 'submit').mockImplementationOnce(submittedPending(env.container.pendingBroadcastRepository, { hash: 'SUBMITTED', height: '0', committed: false }));
    jest.spyOn(env.container.transactionService, 'reconcilePending').mockImplementation(async () => {
      const [record] = env.container.pendingBroadcastRepository.list(account.id, network.chainId);

      return committed && record
        ? { status: 'none', settled: [{ id: record.id, status: 'committed', hash: 'SUBMITTED' }] }
        : { status: 'pending', settled: [] };
    });
    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));
    await screen.findByText(PENDING_NOTICE, undefined, LOOKUP);
    expect(screen.getByText('Swap pending')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('swap-pending-close'));

    await typeAmount('2');
    committed = true;
    await waitFor(() => expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.'), { timeout: PENDING_POLL_INTERVAL_MS + 2000 });
    expect(within(screen.getByTestId('swap-sell')).getByText('12')).toBeTruthy();
    expect(screen.queryByText(PENDING_NOTICE)).toBeNull();
    expect(navigation.popTo).not.toHaveBeenCalled();
  }, 15_000);

  it('keeps a replacement review open mid-confirm when the replaced swap confirms, and shows why it failed', async () => {
    const { env, account, network } = await setup();
    let phase: 'replaceable' | 'committed' = 'replaceable';
    let rejectReplacement!: (error: unknown) => void;

    jest.spyOn(env.container.swapService, 'submit')
      .mockImplementationOnce(submittedPending(env.container.pendingBroadcastRepository, { hash: 'SUBMITTED', height: '0', committed: false }))
      .mockReturnValueOnce(new Promise((_, reject) => {
        rejectReplacement = reject;
      }));
    jest.spyOn(env.container.transactionService, 'reconcilePending').mockImplementation(async () => {
      const [record] = env.container.pendingBroadcastRepository.list(account.id, network.chainId);

      return phase === 'committed' && record
        ? { status: 'none', settled: [{ id: record.id, status: 'committed', hash: 'SUBMITTED' }] }
        : { status: 'replaceable', sequence: '3', settled: [] };
    });
    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));
    await screen.findByText(REPLACEABLE_NOTICE, undefined, { timeout: PENDING_POLL_INTERVAL_MS + 2000 });
    await fireEvent.press(screen.getByTestId('swap-pending-close'));

    await press('Review');
    await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));
    phase = 'committed';
    await waitFor(() => expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.'), { timeout: PENDING_POLL_INTERVAL_MS + 2000 });
    expect(screen.getByTestId('review-confirm')).toBeTruthy();
    await act(async () => rejectReplacement(new AppError(AppErrorCode.PREVIOUS_TRANSACTION_PENDING, PREVIOUS_TRANSACTION_RESOLVED_MESSAGE)));
    expect(await screen.findByText(PREVIOUS_TRANSACTION_RESOLVED_MESSAGE, undefined, LOOKUP)).toBeTruthy();
  }, 20_000);

  it('stores a swap with an unknown outcome for its account and network, so it stays blocked after a restart', async () => {
    const { env, account, network } = await setup();
    const provider = await env.gno.factory();

    // A transport failure leaves the outcome unknown; the hash is never indexed in this fake.
    provider.sendTransaction = async () => {
      throw new Error('socket hang up');
    };

    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));

    await waitFor(() => expect(env.container.pendingBroadcastRepository.list(account.id, network.chainId)).toHaveLength(1), LOOKUP);
    expect(await screen.findByText(PENDING_NOTICE, undefined, LOOKUP)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
  });

  it('leaves the submitting review as an unknown outcome when the node never answers the broadcast', async () => {
    const { env, account, network } = await setup();
    const provider = await env.gno.factory();

    provider.sendTransaction = (encoded: string) => new Promise<never>(() => {
      env.gno.state.broadcasts.push(encoded);
    });

    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    const confirm = await screen.findByTestId('review-confirm', undefined, LOOKUP);

    try {
      // Faked from the tap on, so the broadcast deadline runs on the fake clock.
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
      await fireEvent.press(confirm);

      while (env.gno.state.broadcasts.length === 0) {
        await act(() => jest.advanceTimersByTimeAsync(0));
      }

      await act(() => jest.advanceTimersByTimeAsync(DEFAULT_GNO_BROADCAST_TIMEOUT_MS - 1));
      expect(screen.getByText('Submitting swap…')).toBeTruthy();
      await act(() => jest.advanceTimersByTimeAsync(1));
    }
    finally {
      jest.useRealTimers();
    }

    expect(await screen.findByText('Swap pending', undefined, LOOKUP)).toBeTruthy();
    expect(screen.getByText(PENDING_NOTICE)).toBeTruthy();
    expect(screen.queryByText('Submitting swap…')).toBeNull();
    expect(screen.queryByText('You’re swapping')).toBeNull();
    expect(env.container.pendingBroadcastRepository.list(account.id, network.chainId)).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
    expect(env.gno.state.broadcasts).toHaveLength(1);
  });

  it('replaces a replaceable pending tx pinned to its sequence and clears the record', async () => {
    const { env, account, network } = await setup({}, undefined, ({ env: testEnv, account: sender, network: current }) => {
      // Off chain and signed with the current on-chain sequence (3 in the fake node).
      testEnv.container.pendingBroadcastRepository.add({ hashes: ['OLD'], accountId: sender.id, chainId: current.chainId, createdAt: Date.now(), sequence: '3', accountNumber: '7' });
    });
    const sign = jest.spyOn(env.container.transactionService, 'sign');

    expect(await screen.findByText(REPLACEABLE_NOTICE, undefined, { timeout: PENDING_POLL_INTERVAL_MS + 2000 })).toBeTruthy();
    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));

    await waitFor(() => expect(toastMessage()).toMatch(/^Swapped /), LOOKUP);
    expect(env.gno.state.broadcasts).toHaveLength(1);
    expect(sign).toHaveBeenLastCalledWith(expect.anything(), account, network, { sequence: '3', accountNumber: '7' });
    expect(env.container.pendingBroadcastRepository.list(account.id, network.chainId)).toEqual([]);
  }, 15_000);

  it('stores the slippage when the editor is left, without Save or a deadline', async () => {
    const { env } = await setup();
    const saved = (): number | null => env.container.preferenceService.get().swapSlippage;

    await fireEvent.press(screen.getByTestId('swap-settings'));
    expect(screen.getByText('Swap settings')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Max slippage, Auto · 0.5%' })).toBeTruthy();
    ['Swap deadline', 'Save'].forEach(label => expect(screen.queryByText(label)).toBeNull());

    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    expect(screen.getByText('Slippage Settings')).toBeTruthy();
    // Typing "10" passes through "1"; nothing is stored per keystroke.
    await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '1');
    await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '10');
    expect(screen.getByText(/may be front-run/)).toBeTruthy();
    expect(saved()).toBeNull();
    await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '100');
    expect(screen.getByText('Enter 0.01% to 50% with up to two decimals.')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '0.01');
    expect(screen.getByText('Very low slippage: the swap may fail.')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '1');
    expect(saved()).toBeNull();
    await fireEvent.press(screen.getByTestId('swap-settings-back'));
    expect(saved()).toBe(1);
    expect(screen.getByRole('button', { name: 'Max slippage, 1%' })).toBeTruthy();

    // An emptied field shows the value that stays in effect, and leaving it keeps that value.
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '');
    expect(screen.getByTestId('swap-settings-slippage').props.placeholder).toBe('1.00');
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Slippage Settings')).toBeNull();
    expect(saved()).toBe(1);

    // An invalid entry reverts on blur.
    await fireEvent.press(screen.getByTestId('swap-settings'));
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    expect(screen.getByTestId('swap-settings-slippage').props.value).toBe('1');
    await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '80');
    await fireEvent(screen.getByTestId('swap-settings-slippage'), 'blur');
    expect(screen.getByTestId('swap-settings-slippage').props.value).toBe('1');
    expect(saved()).toBe(1);

    // A high value keeps its warning on the rows once stored.
    await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '10');
    await fireEvent.press(screen.getByTestId('swap-settings-back'));
    expect(saved()).toBe(10);
    expect(screen.getByText(/may be front-run/)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    await fireEvent.press(screen.getByTestId('swap-settings-auto'));
    await fireEvent.press(screen.getByTestId('swap-settings-back'));
    expect(saved()).toBeNull();
    expect(screen.getByRole('button', { name: 'Max slippage, Auto · 0.5%' })).toBeTruthy();
  });

  it('accepts a comma as the slippage decimal separator', async () => {
    const { env } = await setup();

    await fireEvent.press(screen.getByTestId('swap-settings'));
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '0,75');
    expect(screen.queryByText('Enter 0.01% to 50% with up to two decimals.')).toBeNull();
    await fireEvent(screen.getByTestId('swap-settings-slippage'), 'submitEditing');
    expect(env.container.preferenceService.get().swapSlippage).toBe(0.75);
    expect(screen.getByRole('button', { name: 'Max slippage, 0.75%' })).toBeTruthy();
  });

  it('previews the limit while editing and re-estimates the fee once the slippage is stored', async () => {
    const { env } = await setup();
    const prepare = jest.spyOn(env.container.swapService, 'prepare');

    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await feeShown();
    const estimates = prepare.mock.calls.length;

    await fireEvent.press(screen.getByTestId('swap-settings'));
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    // Auto 0.5% of 4,151,365.
    expect(screen.getByText('Receive at least 4.130608 GNS')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '1');
    await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '1.5');
    await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '1');
    expect(screen.getByText('Receive at least 4.109851 GNS')).toBeTruthy();
    await act(() => new Promise<void>((done) => {
      setTimeout(done, 100);
    }));
    expect(prepare.mock.calls.length).toBe(estimates);

    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(prepare.mock.calls.length).toBeGreaterThan(estimates), LOOKUP);
    expect(prepare.mock.calls.slice(estimates).map(call => call[0].settings)).toEqual([{ slippage: 1, deadlineMinutes: 10 }]);
  });

  it('signs the default deadline even when an older build saved another one', async () => {
    const { env } = await setup();
    const prepare = jest.spyOn(env.container.swapService, 'prepare');

    await act(async () => env.container.preferenceService.update({ swapDeadlineMinutes: 45 }));
    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await feeShown();
    expect(prepare.mock.calls.every(call => call[0].settings.deadlineMinutes === 10)).toBe(true);
  });

  it('applies saved slippage to the quote limits', async () => {
    const { env } = await setup();

    env.container.preferenceService.update({ swapSlippage: 1 });
    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await screen.findByText('You’re swapping', undefined, LOOKUP);
    await fireEvent.press(screen.getByTestId('swap-review-more'));
    // 4,151,365 x 0.99 = 4,109,851, shown in full.
    expect(screen.getByText('4.109851 GNS')).toBeTruthy();
    expect(within(screen.getByTestId('swap-review-details')).getByText('1%')).toBeTruthy();
  });

  it('stores a valid value and drops an invalid one when the sheet is dismissed', async () => {
    const { env } = await setup();

    await fireEvent.press(screen.getByTestId('swap-settings'));
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '2');
    // The inline test sheet has no scrim or drag; dismiss through the same onClose they call.
    await act(async () => mockSheetProps.get(' ')?.onClose());
    expect(screen.queryByText('Slippage Settings')).toBeNull();
    expect(env.container.preferenceService.get().swapSlippage).toBe(2);

    await fireEvent.press(screen.getByTestId('swap-settings'));
    expect(screen.getByRole('button', { name: 'Max slippage, 2%' })).toBeTruthy();
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    expect(screen.getByTestId('swap-settings-slippage').props.value).toBe('2');
    await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '2.');
    await act(async () => mockSheetProps.get(' ')?.onClose());
    expect(env.container.preferenceService.get().swapSlippage).toBe(2);
    await fireEvent.press(screen.getByTestId('swap-settings'));
    await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
    expect(screen.getByTestId('swap-settings-slippage').props.value).toBe('2');
  });

  describe('a review prepared while a sheet is open', () => {
    // Holds the signing prepare (the review) while the fee line's estimate runs through.
    const holdReviewPrepare = (env: Wallet['env']) => {
      const original = env.container.swapService.prepare.bind(env.container.swapService);
      const held: { release: () => Promise<void> } = { release: async () => undefined };

      jest.spyOn(env.container.swapService, 'prepare').mockImplementation((input, options) => {
        if (options?.signing === false) {
          return original(input, options);
        }

        return new Promise((resolve, reject) => {
          held.release = async () => {
            await original(input, options).then(resolve, reject);
          };
        });
      });
      return held;
    };

    it('drops a prepare that lands after the pair changed', async () => {
      const { env } = await setup();
      const held = holdReviewPrepare(env);

      await pickGns();
      await typeAmount('1');
      await screen.findByText('4.15136', undefined, LOOKUP);
      await feeShown();
      await press('Review');
      await fireEvent.press(screen.getByRole('button', { name: 'Token to buy, GNS' }));
      await fireEvent.press(await screen.findByTestId(`swap-token-${WUGNOT}`, undefined, LOOKUP));
      await act(() => held.release());

      expect(screen.queryByText('You’re swapping')).toBeNull();
      expect(screen.queryByText('You’re wrapping')).toBeNull();
    });

    it('clears a finished review when the pair or the slippage changes before it is shown', async () => {
      const { env } = await setup();

      await pickGns();
      await typeAmount('1');
      await screen.findByText('4.15136', undefined, LOOKUP);
      await press('Review');
      await screen.findByText('You’re swapping', undefined, LOOKUP);
      // The review waits behind a token sheet opened while it was preparing.
      await fireEvent.press(screen.getByRole('button', { name: 'Token to buy, GNS' }));
      await fireEvent.press(await screen.findByTestId(`swap-token-${WUGNOT}`, undefined, LOOKUP));
      expect(screen.queryByText('You’re swapping')).toBeNull();

      await fireEvent.press(screen.getByRole('button', { name: /^Token to buy, / }));
      await fireEvent.press(await screen.findByTestId(`swap-token-${GNS}`, undefined, LOOKUP));
      await screen.findByText('4.15136', undefined, LOOKUP);
      await press('Review');
      await screen.findByText('You’re swapping', undefined, LOOKUP);
      await fireEvent.press(screen.getByTestId('swap-settings'));
      await fireEvent.press(screen.getByTestId('swap-settings-slippage-row'));
      await fireEvent.changeText(screen.getByTestId('swap-settings-slippage'), '3');
      await fireEvent.press(screen.getByTestId('swap-settings-back'));
      expect(env.container.preferenceService.get().swapSlippage).toBe(3);
      expect(screen.queryByText('You’re swapping')).toBeNull();
      expect(env.gno.state.broadcasts).toHaveLength(0);
    });
  });

  it('explains that swap is unavailable on networks without GnoSwap', async () => {
    await setup({}, 'atomone-1');

    expect(screen.getByText('Swap isn’t available here')).toBeTruthy();
    expect(screen.queryByTestId('swap-action')).toBeNull();
  });

  it('offers a close button and the escape gesture only to screen reader users', async () => {
    const { navigation } = await setup();

    expect(screen.queryByTestId('swap-close')).toBeNull();
    await fireEvent(screen.getByTestId('swap-screen'), 'accessibilityEscape');
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('shows the close button while a screen reader is running', async () => {
    const screenReader = jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);

    try {
      const { navigation } = await setup();

      await fireEvent.press(await screen.findByTestId('swap-close'));
      expect(navigation.goBack).toHaveBeenCalledTimes(1);
    }
    finally {
      screenReader.mockRestore();
    }
  });
});

describe('SwapScreen wrap', () => {
  beforeEach(resetStores);

  afterEach(() => act(() => new Promise<void>((done) => {
    setTimeout(done, 0);
  })));

  // As on gnoland-1, where the registry reports wugnot with 0 decimals but the swap API lists 6.
  it('reviews a GNOT to wugnot wrap', async () => {
    await setup({ decimals: { [WUGNOT]: 0 } });
    await screen.findByLabelText('Balance 100', undefined, LOOKUP);

    await fireEvent.press(screen.getByTestId('swap-select-buy'));
    await fireEvent.press(await screen.findByTestId(`swap-token-${WUGNOT}`, undefined, LOOKUP));
    await typeAmount('1');
    await screen.findByText('Review wrap', undefined, LOOKUP);
    await press('Review wrap');
    expect(await screen.findByText('You’re wrapping', undefined, LOOKUP)).toBeTruthy();
  });

  it('reviews a wugnot to GNOT unwrap', async () => {
    await setup({ grc20Balances: { [GNS]: '5000000', [WUGNOT]: '5000000' }, decimals: { [WUGNOT]: 0 } });
    await screen.findByLabelText('Balance 100', undefined, LOOKUP);

    await press('Token to sell, GNOT');
    await fireEvent.press(await screen.findByTestId(`swap-token-${WUGNOT}`, undefined, LOOKUP));
    await fireEvent.press(screen.getByTestId('swap-select-buy'));
    await fireEvent.press(await screen.findByTestId('swap-token-ugnot', undefined, LOOKUP));
    await typeAmount('1');
    await screen.findByText('Review unwrap', undefined, LOOKUP);
    await press('Review unwrap');
    expect(await screen.findByText('You’re unwrapping', undefined, LOOKUP)).toBeTruthy();
  });

  // gnoland-1 BUBBLE: the plain token is read from its own realm, as grc20reg does not list it.
  it('confirms a BUBBLE wrap covered by the balance it shows', async () => {
    const BUBBLE = 'gno.land/r/g1leu8d2vsplhehcfkjg50mwgdpxdkt8tztu95wr/bubble.BUBBLE';
    const WBUBBLE = 'gno.land/r/g1leu8d2vsplhehcfkjg50mwgdpxdkt8tztu95wr/wbubble.BUBBLE';
    const { env } = await setup({ unregistered: [BUBBLE], realmBalances: { 'gno.land/r/g1leu8d2vsplhehcfkjg50mwgdpxdkt8tztu95wr/bubble': '5000000' } });

    await screen.findByLabelText('Balance 100', undefined, LOOKUP);
    await press('Token to sell, GNOT');
    await fireEvent.press(await screen.findByTestId(`swap-token-${BUBBLE}`, undefined, LOOKUP));
    await fireEvent.press(screen.getByTestId('swap-select-buy'));
    await fireEvent.press(await screen.findByTestId(`swap-token-${WBUBBLE}`, undefined, LOOKUP));
    await screen.findByLabelText('Balance 5', undefined, LOOKUP);
    await typeAmount('5');
    await screen.findByText('Review wrap', undefined, LOOKUP);
    await press('Review wrap');
    await screen.findByText('You’re wrapping', undefined, LOOKUP);
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await waitFor(() => expect(env.gno.state.broadcasts).toHaveLength(1), LOOKUP);
    expect(screen.queryByText('Insufficient BUBBLE balance')).toBeNull();
  });
});

describe('SwapScreen review', () => {
  beforeEach(resetStores);

  afterEach(() => act(() => new Promise<void>((done) => {
    setTimeout(done, 0);
  })));

  it.each([
    ['2500000', '2.5 GNOT'],
    ['0', null],
  ])('discloses a storage deposit of %s ugnot in the fee token without Show more, only when positive', async (storageDeposit, label) => {
    const { env } = await setup();

    jest.spyOn(env.container.transactionService, 'estimateFee')
      .mockResolvedValue({ gasUsed: '1000000', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY, storageDeposit });
    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await screen.findByText('You’re swapping', undefined, LOOKUP);

    if (label) {
      expect(screen.getByText('Storage deposit')).toBeTruthy();
      expect(screen.getByText(label)).toBeTruthy();
    }
    else {
      expect(screen.queryByText('Storage deposit')).toBeNull();
    }
  });

  it('discloses an unestimated storage deposit without Show more', async () => {
    const { env } = await setup();

    jest.spyOn(env.container.transactionService, 'estimateFee')
      .mockResolvedValue({ gasUsed: '1000000', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY, storageDepositUnknown: true });
    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await screen.findByText('You’re swapping', undefined, LOOKUP);

    expect(screen.getByText('Storage deposit')).toBeTruthy();
    expect(screen.getByText('Not estimated')).toBeTruthy();
  });

  it('reviews the requested exact output when the dry run rounds one unit below it', async () => {
    await setup({ drySwap: '("962929" string)\n("4123455" string)\n(undefined)' });

    await pickGns();
    await fireEvent.press(screen.getByRole('button', { name: 'Buy amount' }));
    await typeAmount('4.123456');
    await within(screen.getByTestId('swap-sell')).findByText('0.962929', undefined, LOOKUP);
    await press('Review');
    await screen.findByText('You’re swapping', undefined, LOOKUP);
    expect(screen.getByText('4.123456 GNS')).toBeTruthy();
    expect(screen.queryByText('4.123455 GNS')).toBeNull();
  });
});

describe('SwapScreen pending settlement', () => {
  beforeEach(resetStores);

  afterEach(() => act(() => new Promise<void>((done) => {
    setTimeout(done, 0);
  })));

  it('refreshes balances when a restored pending tx it does not own confirms', async () => {
    const { env, account, network, address } = await setup({}, undefined, ({ env: testEnv, account: sender, network: current }) => {
      testEnv.container.pendingBroadcastRepository.add({ hashes: ['OLD'], accountId: sender.id, chainId: current.chainId, createdAt: Date.now() });
    });
    const balance = (): unknown => screen.getByTestId('swap-sell-balance').props.accessibilityLabel;

    await waitFor(() => expect(balance()).toBe('Balance 100'), LOOKUP);
    jest.spyOn(env.container.transactionService, 'reconcilePending').mockImplementation(async () => {
      const [record] = env.container.pendingBroadcastRepository.list(account.id, network.chainId);

      env.gno.state.balances[address] = '50000000ugnot';
      return { status: 'none', settled: record ? [{ id: record.id, status: 'committed', hash: 'OLD' }] : [] };
    });

    await waitFor(() => expect(balance()).toBe('Balance 50'), { timeout: PENDING_POLL_INTERVAL_MS + 2000 });
    expect(toastMessage()).toBe('Your previous transaction was confirmed.');
  }, 15_000);

  it('closes the pending view when the tracked swap fails on chain', async () => {
    const { env, account, network } = await setup();
    let failed = false;

    jest.spyOn(env.container.swapService, 'submit').mockImplementationOnce(submittedPending(env.container.pendingBroadcastRepository, { hash: 'SUBMITTED', height: '0', committed: false }));
    jest.spyOn(env.container.transactionService, 'reconcilePending').mockImplementation(async () => {
      const [record] = env.container.pendingBroadcastRepository.list(account.id, network.chainId);

      return failed && record
        ? { status: 'none', settled: [{ id: record.id, status: 'failed', hash: 'SUBMITTED' }] }
        : { status: 'pending', settled: [] };
    });
    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));
    expect(await screen.findByText('Swap pending', undefined, LOOKUP)).toBeTruthy();

    failed = true;
    await waitFor(() => expect(toastMessage()).toBe('The transaction failed. You can try again.'), { timeout: PENDING_POLL_INTERVAL_MS + 2000 });
    expect(screen.queryByText('Swap pending')).toBeNull();
  }, 15_000);
});

describe.each([
  ['accepted into the mempool', (hash: string): Promise<BroadcastResult> => Promise.resolve({ hash, height: '0', committed: false })],
  ['of unknown outcome', (hash: string): Promise<BroadcastResult> => Promise.reject(new TransactionPendingError(hash))],
])('SwapScreen when a replacement %s shares its record with an earlier tx', (_label, outcome) => {
  beforeEach(resetStores);

  afterEach(() => act(() => new Promise<void>((done) => {
    setTimeout(done, 0);
  })));

  // An earlier tx the swap did not send, off chain with its sequence still current; the swap replaces it.
  const replace = async () => {
    const chain: { landed: 'ORIGINAL' | 'REPLACEMENT' | null } = { landed: null };
    const rendered = await setup({}, undefined, ({ env: testEnv, account: sender, network: current }) => {
      const repository = testEnv.container.pendingBroadcastRepository;

      repository.add({ hashes: ['ORIGINAL'], accountId: sender.id, chainId: current.chainId, createdAt: Date.now(), sequence: '3', accountNumber: '7' });
      jest.spyOn(testEnv.container.transactionService, 'reconcilePending').mockImplementation(async () => {
        const [record] = repository.list(sender.id, current.chainId);

        if (!record) {
          return { status: 'none', settled: [] };
        }

        if (!chain.landed) {
          return record.hashes.includes('REPLACEMENT') ? { status: 'pending', settled: [] } : { status: 'replaceable', sequence: '3', settled: [] };
        }

        repository.remove(sender.id, current.chainId, chain.landed);
        return { status: 'none', settled: [{ id: record.id, status: 'committed', hash: chain.landed }] };
      });
      // Like TransactionService, the replacement's hash joins the original's record.
      jest.spyOn(testEnv.container.swapService, 'submit').mockImplementationOnce(async () => {
        const [record] = repository.list(sender.id, current.chainId);

        repository.update({ ...record, hashes: [...record.hashes, 'REPLACEMENT'] });
        return outcome('REPLACEMENT');
      });
    });

    expect(await screen.findByText(REPLACEABLE_NOTICE, undefined, { timeout: PENDING_POLL_INTERVAL_MS + 2000 })).toBeTruthy();
    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));
    expect(await screen.findByText('Swap pending', undefined, LOOKUP)).toBeTruthy();
    expect(jest.mocked(rendered.env.container.swapService.submit).mock.calls[0][2]).toMatchObject({ replacePending: true });

    return { ...rendered, chain };
  };

  it('says the earlier tx confirmed and keeps the swap open when only the original commits', async () => {
    const { chain, navigation } = await replace();

    chain.landed = 'ORIGINAL';
    await waitFor(() => expect(toastMessage()).toBe('Your previous transaction was confirmed.'), { timeout: PENDING_POLL_INTERVAL_MS + 2000 });
    await waitFor(() => expect(screen.queryByText('Swap pending')).toBeNull(), LOOKUP);
    expect(navigation.popTo).not.toHaveBeenCalled();
    expect(toastMessage()).not.toMatch(/^Swap/);
    // Nothing was swapped, so the form stays as typed.
    expect(within(screen.getByTestId('swap-sell')).getByText('1')).toBeTruthy();
  }, 20_000);

  it('reports the swap and closes when the replacement commits', async () => {
    const { chain, navigation } = await replace();

    chain.landed = 'REPLACEMENT';
    await waitFor(() => expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.'), { timeout: PENDING_POLL_INTERVAL_MS + 2000 });
    expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
  }, 20_000);

  it('reports nothing as swapped while neither commits', async () => {
    const { env, navigation } = await replace();
    const polls = jest.mocked(env.container.transactionService.reconcilePending).mock.calls.length;

    await waitFor(() => expect(jest.mocked(env.container.transactionService.reconcilePending).mock.calls.length).toBeGreaterThan(polls + 1), { timeout: 2 * PENDING_POLL_INTERVAL_MS + 2000 });
    expect(screen.getByText('Swap pending')).toBeTruthy();
    expect(toastMessage()).not.toMatch(/^Swap|confirmed/);
    expect(navigation.popTo).not.toHaveBeenCalled();
  }, 20_000);
});

describe.each([
  ['accepted into the mempool', (respond: { resolve: (result: BroadcastResult) => void }) => respond.resolve({ hash: 'REPLACEMENT', height: '0', committed: false })],
  ['of unknown outcome', (respond: { reject: (error: unknown) => void }) => respond.reject(new TransactionPendingError('REPLACEMENT'))],
  ['committed', (respond: { resolve: (result: BroadcastResult) => void }) => respond.resolve({ hash: 'REPLACEMENT', height: '5', committed: true })],
] as [string, (respond: { resolve: (result: BroadcastResult) => void; reject: (error: unknown) => void }) => void][])(
  'SwapScreen when its own replacement lands before the response, which then arrives %s',
  (_label, respond) => {
    beforeEach(resetStores);

    afterEach(() => act(() => new Promise<void>((done) => {
      setTimeout(done, 0);
    })));

    it('reports the swap once, closes, and does not reopen pending', async () => {
      const { env, account, network, navigation } = await setup();
      const repository = env.container.pendingBroadcastRepository;
      let landed = false;
      let response!: { resolve: (result: BroadcastResult) => void; reject: (error: unknown) => void };

      jest.spyOn(env.container.swapService, 'submit')
        .mockImplementationOnce(submittedPending(repository, { hash: 'SUBMITTED', height: '0', committed: false }))
        // Like TransactionService, the replacement's hash joins this screen's record and is reported once journaled.
        .mockImplementationOnce((_prepared, _fee, options?: SignAndBroadcastOptions) => {
          const [record] = repository.list(account.id, network.chainId);

          repository.update({ ...record, hashes: [...record.hashes, 'REPLACEMENT'] });
          options?.onSigned?.('REPLACEMENT');
          return new Promise<BroadcastResult>((resolve, reject) => {
            response = { resolve, reject };
          });
        });
      jest.spyOn(env.container.transactionService, 'reconcilePending').mockImplementation(async () => {
        const [record] = repository.list(account.id, network.chainId);

        if (!record) {
          return { status: 'none', settled: [] };
        }

        if (!landed) {
          return { status: 'replaceable', sequence: '3', settled: [] };
        }

        repository.remove(account.id, network.chainId, 'REPLACEMENT');
        return { status: 'none', settled: [{ id: record.id, status: 'committed', hash: 'REPLACEMENT' }] };
      });
      await pickGns();
      await typeAmount('1');
      await screen.findByText('4.15136', undefined, LOOKUP);
      await press('Review');
      await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));
      await screen.findByText(REPLACEABLE_NOTICE, undefined, { timeout: PENDING_POLL_INTERVAL_MS + 2000 });
      await fireEvent.press(screen.getByTestId('swap-pending-close'));

      await press('Review');
      await fireEvent.press(await screen.findByTestId('review-confirm', undefined, LOOKUP));
      landed = true;
      await waitFor(() => expect(repository.list(account.id, network.chainId)).toEqual([]), { timeout: PENDING_POLL_INTERVAL_MS + 2000 });
      // The landed outcome waits for the screen to take the broadcast result.
      expect(navigation.popTo).not.toHaveBeenCalled();

      await act(async () => respond(response));
      await waitFor(() => expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.'), LOOKUP);
      expect(navigation.popTo).toHaveBeenCalledTimes(1);
      await act(() => new Promise<void>((done) => {
        setTimeout(done, PENDING_POLL_INTERVAL_MS + 500);
      }));

      expect(navigation.popTo).toHaveBeenCalledTimes(1);
      expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.');
      expect(repository.list(account.id, network.chainId)).toEqual([]);
      expect(screen.queryByText(PENDING_NOTICE)).toBeNull();
      expect(screen.queryByText('Swap pending')).toBeNull();
    }, 25_000);
  },
);

describe('SwapScreen Max estimate', () => {
  beforeEach(resetStores);

  afterEach(() => act(() => new Promise<void>((done) => {
    setTimeout(done, 0);
  })));

  const estimate = { gasUsed: '1000000', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY, storageDeposit: '2500000' };

  it('estimates again on Max after an approximate result once estimation recovers', async () => {
    const { env } = await setup();
    const estimateFee = jest.spyOn(env.container.transactionService, 'estimateFee').mockRejectedValueOnce(new Error('timeout'));
    // The network fee line estimates too, so Max estimates are counted on the service.
    const maxInputAmount = jest.spyOn(env.container.swapService, 'maxInputAmount');

    await pickGns();
    await press('Max');
    expect(await screen.findByText('99', undefined, LOOKUP)).toBeTruthy();
    expect(screen.getByText(/The amount is approximate\./)).toBeTruthy();

    estimateFee.mockResolvedValue(estimate);
    await press('Max');
    expect(await screen.findByText('97.49868', undefined, LOOKUP)).toBeTruthy();
    expect(screen.queryByText(/The amount is approximate\./)).toBeNull();
    expect(maxInputAmount).toHaveBeenCalledTimes(2);
  });

  it('holds Review while Max is estimating, so a review of the pre-Max amount is never prepared', async () => {
    const { env } = await setup();
    let resolve!: (value: SwapMaxResult) => void;

    jest.spyOn(env.container.transactionService, 'estimateFee').mockResolvedValue(estimate);
    await pickGns();
    await typeAmount('1');
    await screen.findByText('Review', undefined, LOOKUP);
    await feeShown();
    const prepare = jest.spyOn(env.container.swapService, 'prepare');

    jest.spyOn(env.container.swapService, 'maxInputAmount').mockReturnValue(new Promise((done) => {
      resolve = done;
    }));
    await press('Max');
    expect(screen.getByTestId('swap-action').props.accessibilityState).toMatchObject({ disabled: true, busy: true });
    await fireEvent.press(screen.getByTestId('swap-action'));
    expect(prepare.mock.calls.filter(call => call[1]?.signing !== false)).toHaveLength(0);

    await act(async () => resolve({ amount: '97498680', approximate: false }));
    expect(within(screen.getByTestId('swap-sell')).getByText('97.49868')).toBeTruthy();
    await screen.findByText('Review', undefined, LOOKUP);
    await press('Review');
    await screen.findByText('You’re swapping', undefined, LOOKUP);
    expect(screen.getByLabelText(/^You pay, 97\.49868 GNOT/)).toBeTruthy();
  });

  it('drops a review whose prepare finishes before a Max tapped during it lands', async () => {
    const { env } = await setup();
    let resolveMax!: (value: SwapMaxResult) => void;
    let releasePrepare!: () => Promise<void>;
    const original = env.container.swapService.prepare.bind(env.container.swapService);

    jest.spyOn(env.container.transactionService, 'estimateFee').mockResolvedValue(estimate);
    jest.spyOn(env.container.swapService, 'prepare').mockImplementation((input, options) => (options?.signing === false
      ? original(input, options)
      : new Promise((done, fail) => {
          releasePrepare = async () => {
            await original(input, options).then(done, fail);
          };
        })));
    jest.spyOn(env.container.swapService, 'maxInputAmount').mockReturnValue(new Promise((done) => {
      resolveMax = done;
    }));
    await pickGns();
    await typeAmount('1');
    await screen.findByText('Review', undefined, LOOKUP);
    await feeShown();
    await press('Review');
    await press('Max');
    await act(() => releasePrepare());
    expect(screen.queryByText('You’re swapping')).toBeNull();

    await act(async () => resolveMax({ amount: '97498680', approximate: false }));
    expect(within(screen.getByTestId('swap-sell')).getByText('97.49868')).toBeTruthy();
    expect(screen.queryByText('You’re swapping')).toBeNull();
    expect(env.gno.state.broadcasts).toHaveLength(0);
  });

  it('estimates again when the swap settings that build the draft change', async () => {
    const { env } = await setup();

    jest.spyOn(env.container.transactionService, 'estimateFee').mockResolvedValue(estimate);
    const maxInputAmount = jest.spyOn(env.container.swapService, 'maxInputAmount');

    await pickGns();
    await press('Max');
    expect(await screen.findByText('97.49868', undefined, LOOKUP)).toBeTruthy();
    expect(maxInputAmount).toHaveBeenCalledTimes(1);

    await act(async () => env.container.preferenceService.update({ swapSlippage: 1 }));
    await press('Max');
    await waitFor(() => expect(maxInputAmount).toHaveBeenCalledTimes(2), LOOKUP);
  });
});

describe('swap screen helpers', () => {
  const token = (id: string, symbol: string, volume?: number): SwapToken => ({ id, symbol, name: symbol, swapPath: id, volume24hUsd: volume } as SwapToken);

  it('sorts by volume, then held tokens, and searches name, symbol and path', () => {
    const tokens = [token('gno.land/r/a/x.AAA', 'AAA'), token('gno.land/r/b/y.BBB', 'BBB', 10), token('gno.land/r/c/z.CCC', 'CCC')];

    expect(sortSwapTokens(tokens, { 'gno.land/r/c/z.CCC': '1' }).map(item => item.symbol)).toEqual(['BBB', 'CCC', 'AAA']);
    expect(searchSwapTokens(tokens, 'r/b/').map(item => item.symbol)).toEqual(['BBB']);
    expect(searchSwapTokens(tokens, ' ccc ').map(item => item.symbol)).toEqual(['CCC']);
  });

  it('computes percentage amounts capped at the spendable maximum', () => {
    expect(percentOfBalance('100000000', 25)).toBe('25000000');
    expect(percentOfBalance('100000000', 100, '97498680')).toBe('97498680');
    expect(percentOfBalance('100000000', 50, '97498680')).toBe('50000000');
    expect(percentOfBalance('100000000', 75, '60000000')).toBe('60000000');
    expect(percentOfBalance('3', 50)).toBe('1');
  });
});

describe('SwapScreen when the selected network or account changes under the review', () => {
  beforeEach(resetStores);

  afterEach(() => act(() => new Promise<void>((done) => {
    setTimeout(done, 0);
  })));

  const OTHER_NETWORK_ID = 'gnoswap';

  const openReview = async (): Promise<void> => {
    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await press('Review');
    await screen.findByText('You’re swapping', undefined, LOOKUP);
  };

  // What a dApp request's network switch does: select, then re-render the wallet.
  const switchNetwork = async (env: Wallet['env'], networkId = OTHER_NETWORK_ID): Promise<void> => {
    await act(async () => {
      env.container.networkService.selectNetwork(networkId);
      useSessionStore.getState().bumpRevision();
    });
  };

  it('closes an open review when the network is switched', async () => {
    const { env } = await setup();
    const submit = jest.spyOn(env.container.swapService, 'submit');

    await openReview();
    await switchNetwork(env);

    expect(screen.queryByText('You’re swapping')).toBeNull();
    expect(screen.queryByTestId('review-confirm')).toBeNull();
    expect(submit).not.toHaveBeenCalled();
    expect(env.gno.state.broadcasts).toHaveLength(0);
  });

  it('closes an open review when the account is switched', async () => {
    const { env, account } = await setup();

    await openReview();
    await act(async () => {
      const second = await env.container.accountService.createAccount(account.keyringId, KeyringType.HD_WALLET);

      env.container.accountService.selectAccount(second.id);
      useSessionStore.getState().bumpRevision();
    });

    expect(screen.queryByText('You’re swapping')).toBeNull();
    expect(env.gno.state.broadcasts).toHaveLength(0);
  });

  it('signs nothing when the network was switched after Swap was tapped but before the swap is submitted', async () => {
    const { env, navigation } = await setup();
    const submit = jest.spyOn(env.container.swapService, 'submit');

    await openReview();
    // Selected, but the wallet has not re-rendered yet (e.g. behind an authentication prompt).
    env.container.networkService.selectNetwork(OTHER_NETWORK_ID);
    await fireEvent.press(screen.getByTestId('review-confirm'));

    await waitFor(() => expect(screen.queryByText('You’re swapping')).toBeNull(), LOOKUP);
    expect(submit).not.toHaveBeenCalled();
    expect(env.gno.state.broadcasts).toHaveLength(0);
    expect(navigation.popTo).not.toHaveBeenCalled();
    expect(toastMessage()).toBeUndefined();
  });

  it('keeps a review whose swap is already being submitted and finishes it on the reviewed network', async () => {
    const { env, network, navigation } = await setup();
    let resolveSubmit!: (value: { hash: string; height: string; committed: boolean }) => void;
    const submit = jest.spyOn(env.container.swapService, 'submit').mockReturnValueOnce(new Promise((done) => {
      resolveSubmit = done;
    }));

    await openReview();
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await screen.findByText('Submitting swap…', undefined, LOOKUP);
    await switchNetwork(env);

    expect(screen.getByText('Submitting swap…')).toBeTruthy();
    await act(async () => resolveSubmit({ hash: 'DONE', height: '10', committed: true }));
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0].network.id).toBe(network.id);
    await waitFor(() => expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.'), LOOKUP);
    expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
  });

  it('closes the review without its error when a swap being submitted fails after the network was switched', async () => {
    const { env } = await setup();
    let rejectSubmit!: (error: Error) => void;

    jest.spyOn(env.container.swapService, 'submit').mockReturnValueOnce(new Promise((_, fail) => {
      rejectSubmit = fail;
    }));
    await openReview();
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await screen.findByText('Submitting swap…', undefined, LOOKUP);
    await switchNetwork(env);
    await act(async () => rejectSubmit(new Error('node rejected the tx')));

    expect(screen.queryByText('You’re swapping')).toBeNull();
    expect(screen.queryByText('node rejected the tx')).toBeNull();
  });

  it('drops a review prepare that lands after the network was switched', async () => {
    const { env } = await setup();
    const original = env.container.swapService.prepare.bind(env.container.swapService);
    let release!: () => Promise<void>;

    await pickGns();
    await typeAmount('1');
    await screen.findByText('4.15136', undefined, LOOKUP);
    await feeShown();
    jest.spyOn(env.container.swapService, 'prepare').mockImplementationOnce((input, options) => new Promise((resolve, reject) => {
      release = () => original(input, options).then(resolve, reject);
    }));
    await press('Review');
    await switchNetwork(env);
    await act(() => release());

    expect(screen.queryByText('You’re swapping')).toBeNull();
  });

  it('signs nothing when the network is switched while the swap’s pre-sign checks run', async () => {
    const { env, navigation } = await setup();
    let releaseFunds!: () => void;
    const funds = jest.spyOn(env.container.transactionService, 'assertSufficientFunds').mockImplementationOnce(() => new Promise<void>((done) => {
      releaseFunds = done;
    }));
    const sign = jest.spyOn(env.container.transactionService, 'sign');

    await openReview();
    await fireEvent.press(screen.getByTestId('review-confirm'));
    await waitFor(() => expect(funds).toHaveBeenCalled(), LOOKUP);
    await switchNetwork(env);
    await act(async () => releaseFunds());

    await waitFor(() => expect(screen.queryByText('You’re swapping')).toBeNull(), LOOKUP);
    expect(sign).not.toHaveBeenCalled();
    expect(env.gno.state.broadcasts).toHaveLength(0);
    expect(navigation.popTo).not.toHaveBeenCalled();
    expect(toastMessage()).toBeUndefined();
  });

  it('submits normally when the wallet re-renders without a switch', async () => {
    const { env, navigation } = await setup();
    const submit = jest.spyOn(env.container.swapService, 'submit');

    await openReview();
    await act(async () => useSessionStore.getState().bumpRevision());
    expect(screen.getByText('You’re swapping')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('review-confirm'));

    await waitFor(() => expect(toastMessage()).toBe('Swapped 1 GNOT for ~4.15136 GNS.'), LOOKUP);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(env.gno.state.broadcasts).toHaveLength(1);
    expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
  });
});
