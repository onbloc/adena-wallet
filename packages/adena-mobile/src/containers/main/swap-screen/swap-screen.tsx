import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { applyKeypadKey, KeypadKey } from '../../../components/molecules';
import { SwapPage, SwapReviewRow, SwapReviewView, SwapTokenView } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { AppError, AppErrorCode, isAppError, TransactionPendingError } from '../../../core/errors';
import { useContainer } from '../../../di/container-provider';
import { computeFee, DEFAULT_FEE_SELECTION, FeeEstimate } from '../../../domain/fee';
import { HapticKind } from '../../../domain/haptics';
import { Network } from '../../../domain/network';
import {
  AUTO_SLIPPAGE_PERCENT,
  DEFAULT_DEADLINE_MINUTES,
  effectiveSlippage,
  exactOutTarget,
  isRawAmount,
  isValidSlippage,
  isWrapKind,
  MAX_INT64,
  slippageToBps,
  SwapKind,
  swapLimits,
  SwapQuote,
  SwapSettings,
  SwapToken,
  SwapType,
} from '../../../domain/swap';
import { useDebouncedValue } from '../../../hooks/use-debounced-value';
import { useFeeSelection } from '../../../hooks/use-fee-selection';
import { useHaptics } from '../../../hooks/use-haptics';
import { PREVIOUS_CONFIRMED_MESSAGE, usePendingBroadcast } from '../../../hooks/use-pending-broadcast';
import { usePreference } from '../../../hooks/use-preference';
import { SelectionChangedError, useSelectionGuard } from '../../../hooks/use-selection-guard';
import { useTransactionAuth } from '../../../hooks/use-transaction-auth';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { useWhenOnTop } from '../../../hooks/use-when-on-top';
import { MainStackParamList } from '../../../navigation/types';
import {
  carriedAmountOnFocus,
  displayAmount,
  exactTypeOfSide,
  formatNetworkFee,
  formatPercent,
  formatPriceImpact,
  formatRouterFee,
  formatSlippageSetting,
  formatSwapAmount,
  formatSwapRate,
  isHighPriceImpact,
  isQuoteForRequest,
  SwapAction,
  swapActionState,
  swapCompletionMessage,
  SwapQuoteStatus,
  SwapSide,
  swapVerbOf,
} from '../../../presenters/swap.presenter';
import { NO_ID_KEY, queryKeys } from '../../../queries/query-keys';
import { PreparedSwap, SWAP_QUOTE_TTL_MS, SwapMaxResult, SwapService } from '../../../services/swap.service';
import { useToastStore } from '../../../stores/toast.store';
import { formatPackagePath } from '../../../utils/address';
import { compareAmount, formatTokenAmount, isPositiveAmount, toBaseUnit, toDisplayAmount } from '../../../utils/amount';
import { formatUSD } from '../../../utils/price';
import { useSlippageDraft } from './use-slippage-draft';

type ChatSwap = NonNullable<NonNullable<MainStackParamList['Swap']>['chatSwap']>;

const CHAT_SWAP_UNAVAILABLE = 'This proposal is no longer available for this account and network. Return to Chat to check its status.';
const chatPriceMovedMessage = (request: ChatSwap): string => request.exactOut
  ? 'The new quote exceeds the proposal’s maximum spend or falls below its minimum received. Return to Chat for a new proposal.'
  : 'The new quote does not meet the proposal’s minimum received. Return to Chat for a new proposal.';

const chatAmountMatches = (request: ChatSwap, raw: string, decimals: number): boolean =>
  raw === (request.exactOut?.targetAmountOut ?? request.amountInRaw)
  && compareAmount(toDisplayAmount(raw, decimals), request.amount) === 0;

// The fresh quote must stay inside what the proposal allowed: an estimated output not below its minimum, or for exact
// output an estimated input not above its maximum. Slippage is the proposal's own allowance, so it is not applied to the
// fresh quote a second time; the page's own slippage then protects the swap as in any other. `exactOutMinimum` is the
// page's minimum for an exact-output swap, which does not depend on the price.
const chatLimitsMet = (request: ChatSwap, quote: Pick<SwapQuote, 'amountIn' | 'amountOut'>, exactOutMinimum: string): boolean => {
  const floor = request.minimumAmountOut;

  if (!request.exactOut) {
    return floor === undefined || (isRawAmount(floor) && compareAmount(quote.amountOut, floor) >= 0);
  }

  return (floor === undefined || (isRawAmount(floor) && compareAmount(exactOutMinimum, floor) >= 0))
    && isRawAmount(request.exactOut.maximumAmountIn) && compareAmount(quote.amountIn, request.exactOut.maximumAmountIn) <= 0;
};

const QUOTE_DEBOUNCE_MS = 400;
const QUOTE_STALE_MS = 15_000;
const QUOTE_REFRESH_MS = 30_000;
const TOKENS_STALE_MS = 5 * 60_000;

const matches = (token: SwapToken, query: string): boolean => {
  const needle = query.trim().toLowerCase();

  return !needle || [token.name, token.symbol, token.id, token.swapPath].some(value => value.toLowerCase().includes(needle));
};

// Volume first (the list is "by 24H volume"), then held tokens, then symbol.
export const sortSwapTokens = (tokens: SwapToken[], balances?: Record<string, string>): SwapToken[] =>
  [...tokens].sort((a, b) =>
    (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0)
    || Number(compareAmount(balances?.[b.id] ?? '0', '0') > 0) - Number(compareAmount(balances?.[a.id] ?? '0', '0') > 0)
    || a.symbol.localeCompare(b.symbol));

export const searchSwapTokens = (tokens: SwapToken[], query: string): SwapToken[] => tokens.filter(token => matches(token, query));

// Locked in the reviewed network's fee token on top of the gas fee; shown without Show more as it leaves the wallet too.
const storageDepositRows = ({ estimate, network }: PreparedSwap): SwapReviewRow[] => {
  if (estimate.storageDepositUnknown) {
    return [{ label: 'Storage deposit', value: 'Not estimated', pinned: true }];
  }

  const deposit = estimate.storageDeposit ?? '0';

  return compareAmount(deposit, '0') > 0
    ? [{ label: 'Storage deposit', value: `${formatTokenAmount(deposit, network.feeToken.decimals)} ${network.feeToken.symbol}`, pinned: true }]
    : [];
};

const fullLabel = (raw: string, token: SwapToken): string => `${formatTokenAmount(raw, token.decimals)} ${token.symbol}`;
const compactLabel = (raw: string, token: SwapToken): string => `${formatSwapAmount(displayAmount(raw, token.decimals))} ${token.symbol}`;

// What the completion toast names: exact amounts in full, the estimated side compact. A native output names
// what the signed Withdraw unwraps (the minimum), not the router's wrapped output.
const completionOf = ({ input, output, quote, minAmountOut }: PreparedSwap): string => {
  if (isWrapKind(quote.kind)) {
    return swapCompletionMessage({ kind: quote.kind, exactType: quote.exactType, paid: fullLabel(quote.amountIn, input), received: fullLabel(quote.amountOut, output) });
  }

  const exactOut = quote.exactType === SwapType.EXACT_OUT;
  const received = output.isNative
    ? fullLabel(minAmountOut, output)
    : exactOut ? fullLabel(exactOutTarget(quote), output) : compactLabel(quote.amountOut, output);

  return swapCompletionMessage({
    kind: quote.kind,
    exactType: quote.exactType,
    paid: exactOut ? compactLabel(quote.amountIn, input) : fullLabel(quote.amountIn, input),
    received,
  });
};

// The chain on mainnet ("Gno.land"), else the network ("GnoSwap Dev").
const networkLabelOf = (network: Network): string => (network.isMainnet ? network.chainName : network.networkName);

const reviewWarning = ({ input, output, quote }: PreparedSwap, maxLabel: string, minLabel: string): string | undefined => {
  if (isWrapKind(quote.kind)) {
    return undefined;
  }

  const warnings = [
    isHighPriceImpact(quote.priceImpactPercent) ? `High price impact (${formatPriceImpact(quote.priceImpactPercent)}).` : undefined,
    quote.exactType === SwapType.EXACT_OUT && input.isNative ? `${maxLabel} is wrapped for the swap; what it doesn’t use stays in your wallet as wugnot.` : undefined,
    output.isNative ? `At least ${minLabel} arrives as ${output.symbol}; anything above it stays wrapped as wugnot.` : undefined,
  ].filter(Boolean);

  return warnings.length ? warnings.join(' ') : undefined;
};

// GNOT/wugnot share a router path but wrap 1:1, so only a routed pair on one path is the same token.
const pairStateOf = (swapService: SwapService, network: Network, input?: SwapToken, output?: SwapToken): { pairKind?: SwapKind | null; unsupportedPairMessage?: string; sameToken: boolean } => {
  if (!input || !output) {
    return { sameToken: false };
  }

  const pairKind = swapService.getSwapKind(network, input, output);

  return {
    pairKind,
    unsupportedPairMessage: swapService.unsupportedPairMessage(network, input, output),
    sameToken: input.id === output.id || (pairKind === SwapKind.ROUTE && input.swapPath === output.swapPath),
  };
};

// A 1:1 wrap or unwrap has no price, slippage, router fee or route to show.
const wrapRow = (kind: SwapKind, paid: SwapToken, received: SwapToken): SwapReviewRow => ({
  label: kind === SwapKind.WRAP ? 'Wrap' : 'Unwrap',
  value: `1 ${paid.symbol} = 1 ${received.symbol}, no fee or slippage`,
});

const capitalize = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

const wrapReview = (
  prepared: PreparedSwap,
  fiatOf: (raw: string, token?: SwapToken) => string | undefined,
  networkFeeRow: SwapReviewRow,
): SwapReviewView => {
  const { input: paid, output: received, quote } = prepared;
  const amountLabel = (token: SwapToken): string => `${formatTokenAmount(quote.amountIn, token.decimals)} ${token.symbol}`;
  const verb = swapVerbOf(quote.kind);

  return {
    title: `You’re ${verb}ping`,
    confirmLabel: capitalize(verb),
    submittingLabel: `Submitting ${verb}…`,
    pay: { caption: 'You pay', amountLabel: amountLabel(paid), fiatLabel: fiatOf(quote.amountIn, paid) },
    receive: { caption: 'You receive', amountLabel: amountLabel(received), fiatLabel: fiatOf(quote.amountOut, received) },
    rows: [wrapRow(quote.kind, paid, received), ...storageDepositRows(prepared), networkFeeRow],
  };
};

// Cards show the quote; the limit, rate, slippage and fees sit under Show more, the network fee always.
const routeReview = (
  prepared: PreparedSwap,
  fiatOf: (raw: string, token?: SwapToken) => string | undefined,
  networkFeeRow: SwapReviewRow,
): SwapReviewView => {
  const { input: paid, output: received, quote: signed } = prepared;
  const exactOut = signed.exactType === SwapType.EXACT_OUT;
  // The exact side and the limits at full precision; only the estimated side is compact.
  const outRaw = exactOut ? exactOutTarget(signed) : signed.amountOut;
  const outLabel = `${exactOut ? formatTokenAmount(outRaw, received.decimals) : formatSwapAmount(displayAmount(outRaw, received.decimals))} ${received.symbol}`;
  const inLabel = `${exactOut ? formatSwapAmount(displayAmount(signed.amountIn, paid.decimals)) : formatTokenAmount(signed.amountIn, paid.decimals)} ${paid.symbol}`;
  const minLabel = `${formatTokenAmount(prepared.minAmountOut, received.decimals)} ${received.symbol}`;
  const maxLabel = `${formatTokenAmount(prepared.maxAmountIn, paid.decimals)} ${paid.symbol}`;
  const routerFee = formatRouterFee(signed, received);
  const rows: (SwapReviewRow | undefined)[] = [
    { label: 'Rate', value: formatSwapRate(signed, paid, received) ?? '—', stacked: true },
    { label: 'Max slippage', value: formatPercent(prepared.slippageBps / 100) },
    exactOut ? { label: 'Max. sent', value: maxLabel } : { label: 'Min. received', value: minLabel },
    routerFee ? { label: `Fee (${formatPercent(signed.routerFeeBps / 100)})`, value: routerFee } : undefined,
    // Listed only when high, next to the warning that names it.
    isHighPriceImpact(signed.priceImpactPercent) ? { label: 'Price impact', value: formatPriceImpact(signed.priceImpactPercent) } : undefined,
    ...storageDepositRows(prepared),
    networkFeeRow,
  ];

  return {
    title: 'You’re swapping',
    providerLabel: 'GnoSwap',
    confirmLabel: 'Swap',
    submittingLabel: 'Submitting swap…',
    pay: { caption: exactOut ? 'You pay (estimated)' : 'You pay', amountLabel: inLabel, fiatLabel: fiatOf(signed.amountIn, paid) },
    receive: { caption: exactOut ? 'You receive' : 'You receive (estimated)', amountLabel: outLabel, fiatLabel: fiatOf(outRaw, received) },
    rows: rows.filter((row): row is SwapReviewRow => row !== undefined),
    warning: reviewWarning(prepared, maxLabel, minLabel),
  };
};

// Raw share of the balance, capped at the spendable maximum (the native coin's balance minus fee and deposit).
export const percentOfBalance = (balance: string, percent: number, cap?: string): string => {
  const share = (BigInt(balance) * BigInt(percent)) / 100n;
  const limit = cap === undefined ? share : BigInt(cap);

  return (share < limit ? share : limit > 0n ? limit : 0n).toString();
};

// The settings sheet previews the limit the draft slippage would give the current quote.
const draftLimitLabel = (quote: SwapQuote | undefined, input: SwapToken | undefined, output: SwapToken | undefined, slippage: number | null): string | undefined => {
  if (!quote || !input || !output || isWrapKind(quote.kind) || !isValidSlippage(slippage)) {
    return undefined;
  }

  const limits = swapLimits(quote, slippageToBps(slippage as number));

  return quote.exactType === SwapType.EXACT_OUT
    ? `Pay at most ${formatTokenAmount(limits.maxAmountIn, input.decimals)} ${input.symbol}`
    : `Receive at least ${formatTokenAmount(limits.minAmountOut, output.decimals)} ${output.symbol}`;
};

// A computed gas fee ("12345ugnot") in USD when the fee coin's price is known, else in the fee coin.
const networkFeeLabelOf = (gasFee: string, estimate: FeeEstimate, network: Network, priceUsd?: number): string =>
  formatNetworkFee(gasFee.replace(estimate.denom, ''), network.feeToken, priceUsd);

export const SwapScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'Swap'>): ReactElement => {
  const { swapService, preferenceService, aiSwapService, accountService, networkService } = useContainer();
  const { account, network } = useWalletSnapshot();
  const chatSwap = route.params?.chatSwap;
  const isChatSwapActive = (accountId: string | undefined, networkId: string): boolean =>
    !chatSwap || (accountId === chatSwap.accountId && networkId === chatSwap.networkId
      && aiSwapService.canSubmit(chatSwap.id, chatSwap.stage, accountId, networkId));
  const checkChatSwapActive = (): void => {
    if (chatSwap && !isChatSwapActive(accountService.getCurrentAccount()?.id, networkService.getCurrentNetwork().id)) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, CHAT_SWAP_UNAVAILABLE);
    }
  };
  const chatSwapActive = isChatSwapActive(account?.id, network.id);
  const queryClient = useQueryClient();
  const showToast = useToastStore(state => state.show);
  const playHaptic = useHaptics();
  const supported = swapService.isSupported(network);
  const swapConfig = swapService.getSwapConfig(network);

  const slippagePreference = usePreference('swapSlippage');
  // The deadline is no longer a setting; every swap signs the default.
  const settings: SwapSettings = useMemo(() => ({ slippage: slippagePreference, deadlineMinutes: DEFAULT_DEADLINE_MINUTES }), [slippagePreference]);

  const [selectedInputId, setInputId] = useState<string | undefined>(route.params?.inputTokenId ?? network.nativeToken.id);
  const [selectedOutputId, setOutputId] = useState<string | undefined>();
  // The typed amount belongs to `exactSide`: sell = EXACT_IN, buy = EXACT_OUT (Uniswap's independent field).
  const [typedAmount, setAmount] = useState('');
  const [typedSide, setExactSide] = useState<SwapSide>('sell');
  const inputId = chatSwap?.inputTokenId ?? selectedInputId;
  const outputId = chatSwap?.outputTokenId ?? selectedOutputId;
  const amount = chatSwap?.amount ?? typedAmount;
  const exactSide = chatSwap?.exactOut ? 'buy' : chatSwap ? 'sell' : typedSide;
  const [sheetSide, setSheetSide] = useState<SwapSide | null>(null);
  const [query, setQuery] = useState('');
  const [settingsVisible, setSettingsVisible] = useState(false);
  // replacesPending: reviewed while a previous unconfirmed tx could be replaced; sent pinned to its sequence.
  const [prepared, setPrepared] = useState<(PreparedSwap & { replacesPending?: boolean }) | null>(null);
  // Bound to this review: a biometric result for one that closed meanwhile does not send.
  const withTransactionAuth = useTransactionAuth(prepared);
  const preparedRef = useRef(prepared);

  useLayoutEffect(() => {
    preparedRef.current = prepared;

    return (): void => {
      preparedRef.current = null;
    };
  }, [prepared]);

  // Verb of a sent swap awaiting confirmation; shows the pending view until closed or confirmed.
  const [pendingVerb, setPendingVerb] = useState<string | null>(null);
  // Completion toasts of the swaps this screen sent and still waits for, by tx hash (a replacement shares the record).
  const pendingCompletionsRef = useRef(new Map<string, string>());
  // Estimated native max per pair, balance and draft settings; an edit bumps the epoch so a late estimate is dropped.
  const [maxCache, setMaxCache] = useState<{ key: string; result: SwapMaxResult } | null>(null);
  const [maxLoading, setMaxLoading] = useState(false);
  const [maxError, setMaxError] = useState<string>();
  const [maxApproximate, setMaxApproximate] = useState(false);
  const maxEpochRef = useRef(0);
  const sendingRef = useRef(false);
  const feeSelection = useFeeSelection(prepared?.estimate ?? null, prepared?.network ?? network);

  const tokensQuery = useQuery({
    queryKey: queryKeys.swapTokens(network.id),
    queryFn: () => swapService.getTokens(network),
    enabled: supported,
    staleTime: TOKENS_STALE_MS,
  });
  const tokens = useMemo(() => tokensQuery.data ?? [], [tokensQuery.data]);
  const tokenIds = useMemo(() => tokens.map(token => token.id), [tokens]);
  const balancesQuery = useQuery({
    queryKey: queryKeys.swapBalances(network.id, account?.id ?? NO_ID_KEY, tokenIds),
    queryFn: () => swapService.getBalances(account!, network, tokens),
    enabled: supported && Boolean(account) && tokens.length > 0,
  });
  const balances = balancesQuery.data;

  const input = tokens.find(token => token.id === inputId);
  const output = tokens.find(token => token.id === outputId);
  const exactType = exactTypeOfSide(exactSide);
  const exactToken = exactSide === 'sell' ? input : output;
  const amountRaw = useMemo(() => (exactToken && isPositiveAmount(amount) ? toBaseUnit(amount, exactToken.decimals) : '0'), [amount, exactToken]);
  const debouncedRaw = useDebouncedValue(amountRaw, QUOTE_DEBOUNCE_MS);
  const inputBalance = input ? balances?.[input.id] : undefined;
  const hasAmount = amountRaw !== '0';
  const tooLarge = BigInt(amountRaw) > MAX_INT64;
  const minDeposit = swapConfig?.wrappedNative.minDeposit;
  const { pairKind, unsupportedPairMessage, sameToken } = pairStateOf(swapService, network, input, output);
  const chatKind = chatSwap?.stage === 'unwrap' ? SwapKind.UNWRAP : SwapKind.ROUTE;
  const chatRequestMismatch = Boolean(chatSwap && tokensQuery.isSuccess
    && (!input || !output || !exactToken || !hasAmount || pairKind !== chatKind || !chatAmountMatches(chatSwap, amountRaw, exactToken.decimals)));
  const quoteEnabled = supported && chatSwapActive && !chatRequestMismatch && Boolean(input && output)
    && !sameToken && pairKind !== null && debouncedRaw !== '0' && debouncedRaw === amountRaw && !tooLarge
    && !(exactType === SwapType.EXACT_IN && input?.isNative && minDeposit && compareAmount(amountRaw, minDeposit) < 0);

  const baseQuoteKey = queryKeys.swapQuote(network.id, input?.id ?? NO_ID_KEY, output?.id ?? NO_ID_KEY, `${exactType}:${debouncedRaw}`);
  // Chat must not inherit an earlier Swap screen's cached quote.
  const quoteKey = chatSwap ? [...baseQuoteKey, 'chat', route.key, chatSwap.id, chatSwap.stage] : baseQuoteKey;
  const quoteQuery = useQuery({
    queryKey: quoteKey,
    queryFn: () => swapService.getQuote({ network, input: input!, output: output!, exactType, amount: debouncedRaw }),
    enabled: quoteEnabled && !prepared,
    staleTime: QUOTE_STALE_MS,
    refetchOnMount: chatSwap ? 'always' : undefined,
    refetchInterval: prepared ? false : QUOTE_REFRESH_MS,
    retry: false,
  });
  // A quote for another amount, side or pair is never shown or used.
  const currentQuote = isQuoteForRequest(quoteQuery.data, { exactType, amount: amountRaw, inputTokenId: input?.id, outputTokenId: output?.id })
    ? quoteQuery.data
    : undefined;
  const [expiredQuotedAt, setExpiredQuotedAt] = useState<number | null>(null);

  useEffect(() => {
    if (!currentQuote) {
      return undefined;
    }

    const timer = setTimeout(() => setExpiredQuotedAt(currentQuote.quotedAt), Math.max(0, currentQuote.quotedAt + SWAP_QUOTE_TTL_MS - Date.now()));

    return (): void => clearTimeout(timer);
  }, [currentQuote]);

  const quoteExpired = currentQuote !== undefined && expiredQuotedAt === currentQuote.quotedAt;
  // Neither is a failed refetch's leftover nor an expired quote offered for review.
  const quote = currentQuote && !quoteQuery.isError && !quoteExpired && (!chatSwap || (quoteEnabled && !quoteQuery.isFetching))
    ? currentQuote
    : undefined;
  const slippageBps = slippageToBps(effectiveSlippage(settings));
  const limits = quote ? swapLimits(quote, slippageBps) : undefined;
  const chatPriceError = chatSwap && quote && limits && !chatLimitsMet(chatSwap, quote, limits.minAmountOut)
    ? chatPriceMovedMessage(chatSwap)
    : undefined;
  // What may leave the wallet: the typed input, or EXACT_OUT's amountInMax once quoted.
  const spendRaw = exactType === SwapType.EXACT_IN ? (hasAmount ? amountRaw : undefined) : limits?.maxAmountIn;
  const insufficient = inputBalance !== undefined && spendRaw !== undefined && compareAmount(spendRaw, inputBalance) > 0;
  const belowMinimum = Boolean(input?.isNative && spendRaw && minDeposit && compareAmount(spendRaw, minDeposit) < 0);
  const quoteStatus = ((): SwapQuoteStatus => {
    if (quote) {
      return SwapQuoteStatus.READY;
    }

    if ((quoteQuery.isError || quoteExpired) && quoteEnabled && !quoteQuery.isFetching) {
      return isAppError(quoteQuery.error, AppErrorCode.SWAP_NO_ROUTE) ? SwapQuoteStatus.NO_ROUTE : SwapQuoteStatus.ERROR;
    }

    return quoteQuery.isFetching || amountRaw !== debouncedRaw ? SwapQuoteStatus.LOADING : SwapQuoteStatus.IDLE;
  })();

  const fiatOf = useCallback((raw: string, token?: SwapToken): string | undefined => {
    if (!token?.priceUsd || raw === '0') {
      return undefined;
    }

    return `≈ ${formatUSD(Number(displayAmount(raw, token.decimals)) * token.priceUsd)}`;
  }, []);

  const toView = useCallback((token: SwapToken): SwapTokenView => {
    const balance = balances?.[token.id];

    return {
      id: token.id,
      symbol: token.symbol,
      name: token.name,
      localIcon: token.localIcon,
      imageUrl: token.imageUrl,
      pathLabel: token.isNative ? undefined : formatPackagePath(token.id),
      balanceLabel: balance !== undefined && compareAmount(balance, '0') > 0 ? formatTokenAmount(balance, token.decimals, 6) : undefined,
      fiatLabel: balance !== undefined ? fiatOf(balance, token) : undefined,
      verified: token.verified,
    };
  }, [balances, fiatOf]);

  const announceConfirmed = useCallback((message: string): void => {
    queryClient.invalidateQueries({ queryKey: queryKeys.balances() });
    queryClient.invalidateQueries({ queryKey: [...queryKeys.all, 'activities'] });
    playHaptic(HapticKind.SUCCESS);
    showToast(message, 'success', { placement: 'top' });
  }, [playHaptic, queryClient, showToast]);

  // Announce immediately, then return to Wallet or Chat once the navigation action can safely run.
  const whenOnTop = useWhenOnTop(navigation, route.key, { relative: Boolean(chatSwap) });
  const finishSwap = useCallback((message: string): void => {
    announceConfirmed(message);
    whenOnTop(chatSwap ? navigation.goBack : () => navigation.popTo('Main', { screen: 'Wallet' }));
  }, [announceConfirmed, chatSwap, navigation, whenOnTop]);

  // Confirmed while the pending view is up: finish like a direct confirmation. Confirmed later, after the pending
  // view was closed: keep what is being typed; a replacement review mid-confirm stays so its error shows.
  // A hash this screen did not send is the tx its replacement replaced: no swap landed, so nothing finishes.
  const handlePolledCommit = useCallback((hash: string): void => {
    const message = pendingCompletionsRef.current.get(hash);

    pendingCompletionsRef.current.clear();
    setPendingVerb(null);

    if (message !== undefined && pendingVerb !== null && !sendingRef.current) {
      finishSwap(message);
      return;
    }

    announceConfirmed(message ?? PREVIOUS_CONFIRMED_MESSAGE);

    if (!sendingRef.current) {
      setPrepared(current => (current?.replacesPending ? null : current));
    }
  }, [announceConfirmed, finishSwap, pendingVerb]);

  const handlePendingSettled = useCallback((): void => {
    pendingCompletionsRef.current.clear();
    setPendingVerb(null);
  }, []);

  const pendingBroadcast = usePendingBroadcast(account ?? null, network, handlePolledCommit, handlePendingSettled);

  // Edits detach the in-flight estimate through reset(), like the send flow.
  const prepare = useMutation({
    mutationFn: async (): Promise<PreparedSwap> => {
      if (!account || !input || !output || !quote) {
        throw new Error('Select tokens and an amount');
      }

      checkChatSwapActive();

      if (chatPriceError) {
        throw new AppError(AppErrorCode.INVALID_REQUEST, chatPriceError);
      }

      return swapService.prepare({ account, network, input, output, quote, settings });
    },
  });

  // Advisory fee at the default tier for the line under the cards: never signs, follows the amount rather than
  // each quote refresh, and waits while the review runs its own signed estimate.
  const pairId = `${network.id}|${account?.id ?? ''}|${input?.id ?? ''}>${output?.id ?? ''}`;
  const feeQuery = useQuery({
    queryKey: [...quoteKey, 'fee', account?.id ?? NO_ID_KEY, settings.slippage],
    queryFn: async (): Promise<{ pairId: string; estimate: FeeEstimate }> => {
      const result = await swapService.prepare({ account: account!, network, input: input!, output: output!, quote: quote!, settings }, { signing: false });

      return { pairId, estimate: result.estimate };
    },
    enabled: Boolean(account && input && output && quote) && !chatPriceError && !insufficient && !prepared && !prepare.isPending,
    staleTime: QUOTE_STALE_MS,
    retry: false,
    // A new amount for the same pair, account and network keeps the last fee instead of blanking the line.
    placeholderData: previous => (previous?.pairId === pairId ? previous : undefined),
  });
  const nativePriceUsd = tokens.find(token => token.isNative)?.priceUsd;
  const quotedFeeLabel = quote && !insufficient && feeQuery.data
    ? networkFeeLabelOf(computeFee(feeQuery.data.estimate, DEFAULT_FEE_SELECTION).gasFee, feeQuery.data.estimate, network, nativePriceUsd)
    : undefined;

  // A switched network or account drops the review; one being sent is left to the check before signing.
  const selection = useSelectionGuard(network, account, () => {
    preparedRef.current = null;
    resetQuoteState();
  });

  const submit = useMutation({
    mutationFn: async () => {
      if (!prepared || !feeSelection.fee) {
        throw new Error('Nothing to swap');
      }

      const assertCanSign = (): void => {
        selection.assertCurrent(prepared);

        if (chatSwap && (preparedRef.current !== prepared || !isChatSwapActive(prepared.account.id, prepared.network.id))) {
          throw new AppError(AppErrorCode.INVALID_REQUEST, CHAT_SWAP_UNAVAILABLE);
        }
      };

      assertCanSign();

      if (chatSwap) {
        const { input: paid, output: received, quote: signed } = prepared;

        if (paid.id !== chatSwap.inputTokenId || received.id !== chatSwap.outputTokenId
          || signed.kind !== chatKind || signed.exactType !== (chatSwap.exactOut ? SwapType.EXACT_OUT : SwapType.EXACT_IN)
          || !chatAmountMatches(chatSwap, signed.requestedAmount, chatSwap.exactOut ? received.decimals : paid.decimals)
          || (!chatSwap.exactOut && signed.requestedAmount !== prepared.maxAmountIn)) {
          throw new AppError(AppErrorCode.INVALID_REQUEST, CHAT_SWAP_UNAVAILABLE);
        }

        if (!chatLimitsMet(chatSwap, signed, prepared.minAmountOut)) {
          throw new AppError(AppErrorCode.INVALID_REQUEST, chatPriceMovedMessage(chatSwap));
        }
      }

      let signedHash: string | undefined;

      try {
        return await swapService.submit(
          prepared,
          { gasWanted: feeSelection.fee.gasWanted, gasFee: feeSelection.fee.gasFee },
          {
            replacePending: prepared.replacesPending,
            // Selection or proposal eligibility can change during the final price and funds checks.
            beforeSign: assertCanSign,
            onSigned: (hash) => {
              if (chatSwap) {
                assertCanSign();
                aiSwapService.recordBroadcast(chatSwap.id, chatSwap.stage, hash);
                signedHash = hash;
              }

              pendingBroadcast.claim(hash, prepared.account, prepared.network);
            },
          },
        );
      }
      catch (error) {
        // A chain rejection is definite. A transport error or mempool acceptance remains pending.
        if (chatSwap && signedHash && isAppError(error, AppErrorCode.TRANSACTION_FAILED)) {
          aiSwapService.recordFailure(chatSwap.id, chatSwap.stage, signedHash);
        }

        throw error;
      }
    },
  });

  const chatError = !chatSwapActive
    ? CHAT_SWAP_UNAVAILABLE
    : chatRequestMismatch
      ? 'The pair or amount no longer matches the Chat proposal. Return to Chat for a new proposal.'
      : chatPriceError;
  const action = chatError
    ? { label: 'Back to Chat', action: SwapAction.NONE, disabled: false, loading: false }
    : swapActionState({
        supported,
        input,
        output,
        hasAmount,
        tooLarge,
        insufficient,
        belowMinimumLabel: belowMinimum && input && minDeposit ? `${toDisplayAmount(minDeposit, input.decimals)} ${input.symbol}` : undefined,
        sameToken,
        unsupportedPair: pairKind === null,
        kind: pairKind,
        quoteStatus,
        canSend: pendingBroadcast.canSend,
        preparing: prepare.isPending,
        estimatingMax: maxLoading,
      });

  // Any edit of what is quoted also drops a finished review (e.g. one queued behind an open sheet), unless it is being sent.
  const dropReview = (): void => {
    prepare.reset();

    if (!sendingRef.current) {
      submit.reset();
      setPrepared(null);
    }
  };

  const resetQuoteState = (): void => {
    dropReview();
    maxEpochRef.current += 1;
    setMaxLoading(false);
    setMaxError(undefined);
    setMaxApproximate(false);
  };

  // What a prepared review was built from; a prepare that lands after any of it changed is dropped.
  const reviewKey = `${network.id}|${account?.id ?? ''}|${input?.id ?? ''}>${output?.id ?? ''}|${exactType}:${amountRaw}|${settings.slippage}`;
  const reviewKeyRef = useRef(reviewKey);

  reviewKeyRef.current = reviewKey;

  const maxKey = input ? `${network.id}|${account?.id ?? ''}|${input.id}|${output?.id ?? ''}|${inputBalance ?? ''}|${settings.slippage}` : '';

  const handleKeyPress = (key: KeypadKey): void => {
    if (!exactToken) {
      return;
    }

    resetQuoteState();
    setAmount(current => applyKeypadKey(current, key, exactToken.decimals));
  };

  // Focusing the other card makes it the exact side, keeping its shown estimate as the typed value.
  const focusSide = (side: SwapSide): void => {
    if (side === exactSide) {
      return;
    }

    const token = side === 'sell' ? input : output;

    if (!token) {
      setSheetSide(side);
      return;
    }

    resetQuoteState();
    playHaptic(HapticKind.SELECTION);
    const estimate = carriedAmountOnFocus(quote, side);

    setAmount(estimate ? toDisplayAmount(estimate, token.decimals) : '');
    setExactSide(side);
  };

  const handleMax = (): void => {
    if (!input || inputBalance === undefined) {
      return;
    }

    resetQuoteState();

    const apply = (result?: SwapMaxResult): void => {
      const raw = percentOfBalance(inputBalance, 100, result?.amount);

      dropReview();
      setMaxApproximate(Boolean(result?.approximate) && raw === result?.amount);
      setExactSide('sell');
      setAmount(raw === '0' ? '' : toDisplayAmount(raw, input.decimals));
    };

    if (!input.isNative) {
      apply();
      return;
    }

    if (maxCache?.key === maxKey) {
      apply(maxCache.result);
      return;
    }

    if (!account) {
      return;
    }

    const epoch = maxEpochRef.current;
    const key = maxKey;

    setMaxLoading(true);
    swapService.maxInputAmount({ account, network, input, output, balance: inputBalance, settings })
      .then((result) => {
        if (epoch !== maxEpochRef.current) {
          return;
        }

        // An approximate fallback is not kept, so the next Max tap estimates again.
        setMaxCache(result.approximate ? null : { key, result });
        apply(result);
      })
      .catch((failure: unknown) => {
        if (epoch !== maxEpochRef.current) {
          return;
        }

        dropReview();
        setAmount('');
        setMaxError(toErrorMessage(failure));
      })
      .finally(() => {
        if (epoch === maxEpochRef.current) {
          setMaxLoading(false);
        }
      });
  };

  const handleFlip = (): void => {
    resetQuoteState();
    playHaptic(HapticKind.SELECTION);
    // Like Uniswap, the typed amount stays with its token, so the exact side flips with it.
    setExactSide(side => (side === 'sell' ? 'buy' : 'sell'));
    setInputId(outputId);
    setOutputId(inputId);
  };

  const selectToken = (side: SwapSide, tokenId: string): void => {
    resetQuoteState();

    const otherId = side === 'sell' ? outputId : inputId;
    const currentId = side === 'sell' ? inputId : outputId;

    if (tokenId === otherId) {
      // Picking the other side's token swaps the pair, like the flip button.
      setExactSide(current => (current === 'sell' ? 'buy' : 'sell'));
      setInputId(outputId);
      setOutputId(inputId);
    }
    else {
      // A new token on the typed side invalidates the typed amount's decimals.
      if (tokenId !== currentId && side === exactSide) {
        setAmount('');
      }

      (side === 'sell' ? setInputId : setOutputId)(tokenId);
    }

    setSheetSide(null);
    setQuery('');
  };

  const handleAction = (): void => {
    if (chatError) {
      navigation.goBack();
      return;
    }

    if (action.action === SwapAction.RETRY) {
      void quoteQuery.refetch();
      return;
    }

    if (action.action !== SwapAction.REVIEW || !pendingBroadcast.canSend || maxLoading) {
      return;
    }

    const requestedKey = reviewKey;

    prepare.mutate(undefined, {
      onSuccess: (result) => {
        if (requestedKey !== reviewKeyRef.current || !selection.isCurrent(result)
          || !isChatSwapActive(result.account.id, result.network.id)) {
          prepare.reset();
          return;
        }

        feeSelection.reset();
        setPrepared({ ...result, replacesPending: pendingBroadcast.replacesPending });
      },
      onError: (error) => {
        // An expired or moved quote is fetched again; its error must not outlive the new quote.
        if (isAppError(error, AppErrorCode.SWAP_PRICE_MOVED)) {
          prepare.reset();
          showToast(toErrorMessage(error), 'info');
          void quoteQuery.refetch();
        }
      },
    });
  };

  // isPending reaches the button a tick after mutate(); the ref blocks a second tap in between.
  const handleConfirm = (): void => {
    if (sendingRef.current || !prepared || !chatSwapActive) {
      return;
    }

    const { account: sender, network: sentNetwork } = prepared;
    const completion = completionOf(prepared);

    sendingRef.current = true;
    withTransactionAuth(() => submit.mutateAsync())
      .then((result) => {
        if (result.committed) {
          resetQuoteState();
          submit.reset();
          setPrepared(null);
          setAmount('');
          setExactSide('sell');
          finishSwap(completion);
          return;
        }

        // Only accepted into the mempool: wait for it like an unknown outcome, as the send flow does.
        pendingCompletionsRef.current.set(result.hash, completion);
        pendingBroadcast.trackSubmitted(result, sender, sentNetwork);
        setPendingVerb(swapVerbOf(prepared.quote.kind));
        submit.reset();
        setPrepared(null);
      }, (error) => {
        // Unknown outcome: close the review so the same swap cannot be confirmed again.
        if (pendingBroadcast.track(error, sender, sentNetwork)) {
          pendingCompletionsRef.current.set((error as TransactionPendingError).hash, completion);
          setPendingVerb(swapVerbOf(prepared.quote.kind));
          submit.reset();
          setPrepared(null);
        }
        // Reviewed on a network or account that is no longer selected: nothing was signed.
        else if (error instanceof SelectionChangedError || !selection.isCurrent(prepared)) {
          submit.reset();
          setPrepared(null);
        }
        // Moved or expired: drop the stale quote and close the review so a fresh quote is fetched.
        else if (isAppError(error, AppErrorCode.SWAP_PRICE_MOVED)) {
          submit.reset();
          setPrepared(null);
          showToast(toErrorMessage(error), 'info');
          void queryClient.resetQueries({ queryKey: quoteKey, exact: true });
        }
      })
      .finally(() => {
        sendingRef.current = false;
      });
  };

  // A swipe-down would close the modal mid-broadcast.
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !submit.isPending });
  }, [navigation, submit.isPending]);

  const handleCloseReview = (): void => {
    preparedRef.current = null;
    submit.reset();
    setPrepared(null);
  };

  const slippageDraft = useSlippageDraft(settings.slippage, (next) => {
    if (next !== settings.slippage) {
      resetQuoteState();
      preferenceService.update({ swapSlippage: next });
    }
  });

  const openSettings = (): void => {
    slippageDraft.load();
    setSettingsVisible(true);
  };

  const review: SwapReviewView | undefined = useMemo(() => {
    if (!prepared || !feeSelection.fee) {
      return undefined;
    }

    // The fee coin's price comes from the current network's list, so a review of another network shows the coin.
    const networkFeeRow: SwapReviewRow = {
      label: 'Network fee',
      value: networkFeeLabelOf(feeSelection.fee.gasFee, prepared.estimate, prepared.network, prepared.network.id === network.id ? nativePriceUsd : undefined),
      pinned: true,
    };
    const build = isWrapKind(prepared.quote.kind) ? wrapReview : routeReview;

    return { ...build(prepared, fiatOf, networkFeeRow), feeTooLow: feeSelection.selectorProps.tooLow };
  }, [feeSelection.fee, feeSelection.selectorProps.tooLow, fiatOf, nativePriceUsd, network.id, prepared]);

  const sortedTokens = useMemo(() => sortSwapTokens(tokens, balances), [balances, tokens]);
  const popular = (swapConfig?.popularTokens ?? []).map(id => tokens.find(token => token.id === id)).filter((token): token is SwapToken => Boolean(token));

  const error = chatError ?? (tokensQuery.isError
    ? 'Couldn’t load the token list. Try again later.'
    : unsupportedPairMessage ?? maxError ?? (prepare.error
      ? toErrorMessage(prepare.error)
      : quoteStatus === SwapQuoteStatus.ERROR ? (quoteQuery.isError ? toErrorMessage(quoteQuery.error) : 'The quote expired. Fetch a new one.') : undefined));
  const approximateNotice = maxApproximate && input && swapConfig
    ? `Couldn’t estimate the network fee, so ${toDisplayAmount(swapConfig.nativeFeeReserve, input.decimals)} ${input.symbol} is kept back. The amount is approximate.`
    : undefined;

  return (
    <SwapPage
      readOnly={Boolean(chatSwap)}
      onClose={navigation.goBack}
      onOpenSettings={openSettings}
      providerLabel={input && output ? networkLabelOf(network) : undefined}
      unavailable={supported
        ? undefined
        : { title: 'Swap isn’t available here', description: `GnoSwap isn’t available on ${network.networkName}. Switch to a Gno.land network with GnoSwap to swap tokens.` }}
      sell={{
        token: input && toView(input),
        amount: exactSide === 'sell' ? amount : quote && input ? formatSwapAmount(displayAmount(quote.amountIn, input.decimals)) : '',
        fiatLabel: fiatOf(exactSide === 'sell' ? amountRaw : quote?.amountIn ?? '0', input),
        balanceLabel: input && inputBalance !== undefined ? formatTokenAmount(inputBalance, input.decimals, 6) : undefined,
        insufficient,
        focused: exactSide === 'sell',
        loading: exactSide === 'buy' && quoteStatus === SwapQuoteStatus.LOADING,
      }}
      buy={{
        token: output && toView(output),
        amount: exactSide === 'buy' ? amount : quote && output ? formatSwapAmount(displayAmount(quote.amountOut, output.decimals)) : '',
        fiatLabel: fiatOf(exactSide === 'buy' ? amountRaw : quote?.amountOut ?? '0', output),
        balanceLabel: output && balances?.[output.id] !== undefined ? formatTokenAmount(balances[output.id], output.decimals, 6) : undefined,
        focused: exactSide === 'buy',
        loading: exactSide === 'sell' && quoteStatus === SwapQuoteStatus.LOADING,
      }}
      onFocusSell={() => focusSide('sell')}
      onFocusBuy={() => focusSide('buy')}
      onSelectSellToken={() => setSheetSide('sell')}
      onSelectBuyToken={() => setSheetSide('buy')}
      onFlip={handleFlip}
      networkFeeLabel={quotedFeeLabel}
      onMax={handleMax}
      maxLoading={maxLoading}
      onKeyPress={handleKeyPress}
      action={action}
      onAction={handleAction}
      error={error}
      notice={pendingBroadcast.notice ?? approximateNotice}
      tokenSheet={{
        visible: sheetSide !== null,
        title: 'Select token',
        query,
        onChangeQuery: setQuery,
        networkLabel: networkLabelOf(network),
        quickTokens: popular.map(toView),
        tokens: searchSwapTokens(sortedTokens, query).map(toView),
        loading: tokensQuery.isPending && supported,
        error: tokensQuery.isError ? 'Couldn’t load tokens.' : undefined,
        onSelect: tokenId => selectToken(sheetSide ?? 'sell', tokenId),
        onClose: () => {
          setSheetSide(null);
          setQuery('');
        },
      }}
      settingsSheet={{
        visible: settingsVisible,
        autoSlippage: slippageDraft.auto,
        autoSlippageLabel: formatPercent(AUTO_SLIPPAGE_PERCENT),
        slippageValueLabel: formatSlippageSetting(slippageDraft.shown),
        slippageText: slippageDraft.text,
        slippagePlaceholder: (slippageDraft.shown ?? AUTO_SLIPPAGE_PERCENT).toFixed(2),
        slippageError: slippageDraft.error,
        slippageWarning: slippageDraft.warning,
        receiveAtLeastLabel: draftLimitLabel(quote, input, output, slippageDraft.shown ?? AUTO_SLIPPAGE_PERCENT),
        onSelectAuto: slippageDraft.selectAuto,
        onSelectCustom: slippageDraft.selectCustom,
        onChangeSlippage: slippageDraft.setText,
        onCommitSlippage: slippageDraft.commit,
        onClose: () => {
          slippageDraft.commit();
          setSettingsVisible(false);
        },
      }}
      review={review}
      confirming={submit.isPending}
      confirmDisabled={!chatSwapActive}
      reviewError={submit.error ? toErrorMessage(submit.error) : !chatSwapActive ? CHAT_SWAP_UNAVAILABLE : undefined}
      onConfirm={handleConfirm}
      onCloseReview={handleCloseReview}
      pending={pendingVerb ? { title: `${capitalize(pendingVerb)} pending`, description: `We’ll notify you when your ${pendingVerb} is complete.` } : undefined}
      onClosePending={chatSwap ? navigation.goBack : () => setPendingVerb(null)}
    />
  );
};
