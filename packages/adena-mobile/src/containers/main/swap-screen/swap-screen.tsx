import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { applyKeypadKey, KeypadKey } from '../../../components/molecules';
import { SwapPage, SwapReviewView, SwapTokenView } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { AppError, AppErrorCode, isAppError } from '../../../core/errors';
import { useContainer } from '../../../di/container-provider';
import { computeFee, DEFAULT_FEE_SELECTION, FeeEstimate } from '../../../domain/fee';
import { HapticKind } from '../../../domain/haptics';
import { Network } from '../../../domain/network';
import {
  AUTO_SLIPPAGE_PERCENT,
  effectiveSlippage,
  exactOutTarget,
  HIGH_SLIPPAGE_PERCENT,
  isRawAmount,
  isValidDeadline,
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
import { usePendingBroadcast } from '../../../hooks/use-pending-broadcast';
import { usePreference } from '../../../hooks/use-preference';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import {
  buildRouteViews,
  displayAmount,
  formatNetworkFee,
  formatPercent,
  formatPriceImpact,
  formatSwapAmount,
  formatSwapRate,
  isHighPriceImpact,
  SwapAction,
  swapActionState,
  SwapQuoteStatus,
  swapVerbOf,
} from '../../../presenters/swap.presenter';
import { NO_ID_KEY, queryKeys } from '../../../queries/query-keys';
import { PreparedSwap, SWAP_QUOTE_TTL_MS, SwapMaxResult, SwapService } from '../../../services/swap.service';
import { useToastStore } from '../../../stores/toast.store';
import { formatPackagePath } from '../../../utils/address';
import { compareAmount, formatTokenAmount, isPositiveAmount, toBaseUnit, toDisplayAmount } from '../../../utils/amount';
import { formatUSD } from '../../../utils/price';

type Side = 'sell' | 'buy';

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
const storageDepositRows = ({ estimate, network }: PreparedSwap): { label: string; value: string; emphasis: true }[] => {
  const deposit = estimate.storageDeposit ?? '0';

  return compareAmount(deposit, '0') > 0
    ? [{ label: 'Storage deposit', value: `${formatTokenAmount(deposit, network.feeToken.decimals)} ${network.feeToken.symbol}`, emphasis: true }]
    : [];
};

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

// The settings sheet's draft: parsed values, field messages and whether it can be saved.
interface SettingsDraft {
  parsedSlippage: number | null;
  parsedDeadline: number | null;
  slippageError?: string;
  slippageWarning?: string;
  deadlineError?: string;
  draftSlippage: number | null;
  canSaveSettings: boolean;
}

const settingsDraftOf = (settings: SwapSettings, draftAuto: boolean, slippageText: string, deadlineText: string): SettingsDraft => {
  const parsedSlippage = parseSlippageText(slippageText);
  const parsedDeadline = parseDeadlineText(deadlineText);
  const draftSlippage = draftAuto ? null : parsedSlippage;
  const settingsChanged = draftSlippage !== settings.slippage || parsedDeadline !== settings.deadlineMinutes;

  return {
    parsedSlippage,
    parsedDeadline,
    slippageError: !draftAuto && slippageText.length > 0 && !isValidSlippage(parsedSlippage) ? 'Enter 0.01% to 50% with up to two decimals.' : undefined,
    slippageWarning: draftAuto ? undefined : slippageWarningOf(parsedSlippage),
    deadlineError: deadlineText.length > 0 && !isValidDeadline(parsedDeadline) ? 'Enter 1 to 180 minutes.' : undefined,
    draftSlippage,
    canSaveSettings: settingsChanged && isValidDeadline(parsedDeadline) && (draftAuto || isValidSlippage(parsedSlippage)),
  };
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
const wrapRow = (kind: SwapKind, paid: SwapToken, received: SwapToken): { label: string; value: string } => ({
  label: kind === SwapKind.WRAP ? 'Wrap' : 'Unwrap',
  value: `1 ${paid.symbol} = 1 ${received.symbol}, no fee or slippage`,
});

const capitalize = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

const wrapReview = (
  prepared: PreparedSwap,
  toView: (token: SwapToken) => SwapTokenView,
  fiatOf: (raw: string, token?: SwapToken) => string | undefined,
  fee: SwapReviewView['fee'],
): SwapReviewView => {
  const { input: paid, output: received, quote } = prepared;
  const amountLabel = (token: SwapToken): string => `${formatTokenAmount(quote.amountIn, token.decimals)} ${token.symbol}`;
  const verb = swapVerbOf(quote.kind);

  return {
    title: `You’re ${verb}ping`,
    confirmLabel: capitalize(verb),
    pay: { caption: 'You pay', token: toView(paid), amountLabel: amountLabel(paid), fiatLabel: fiatOf(quote.amountIn, paid) },
    receive: { caption: 'You receive', token: toView(received), amountLabel: amountLabel(received), fiatLabel: fiatOf(quote.amountOut, received) },
    rows: [wrapRow(quote.kind, paid, received), ...storageDepositRows(prepared), { label: 'Network', value: prepared.network.networkName }],
    fee,
  };
};

// Raw share of the balance, capped at the spendable maximum (the native coin's balance minus fee and deposit).
export const percentOfBalance = (balance: string, percent: number, cap?: string): string => {
  const share = (BigInt(balance) * BigInt(percent)) / 100n;
  const limit = cap === undefined ? share : BigInt(cap);

  return (share < limit ? share : limit > 0n ? limit : 0n).toString();
};

// Comma-decimal locales type "0,5" on the decimal pad.
const parseSlippageText = (text: string): number | null => {
  const normalized = text.trim().replace(',', '.');

  return /^\d{1,2}(\.\d{1,2})?$/.test(normalized) ? Number(normalized) : null;
};

const slippageWarningOf = (slippage: number | null): string | undefined => {
  if (slippage === null || !isValidSlippage(slippage)) {
    return undefined;
  }

  if (slippage > HIGH_SLIPPAGE_PERCENT) {
    return 'High slippage: your swap may be front-run and fill at a worse price.';
  }

  return slippage < 0.05 ? 'Very low slippage: the swap may fail.' : undefined;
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

const parseDeadlineText = (text: string): number | null => (/^\d{1,3}$/.test(text.trim()) ? Number(text) : null);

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
  const deadlinePreference = usePreference('swapDeadlineMinutes');
  const settings: SwapSettings = useMemo(
    () => ({ slippage: slippagePreference, deadlineMinutes: deadlinePreference }),
    [deadlinePreference, slippagePreference],
  );

  const [selectedInputId, setInputId] = useState<string | undefined>(route.params?.inputTokenId ?? network.nativeToken.id);
  const [selectedOutputId, setOutputId] = useState<string | undefined>();
  // The typed amount belongs to `exactSide`: sell = EXACT_IN, buy = EXACT_OUT (Uniswap's independent field).
  const [typedAmount, setAmount] = useState('');
  const [typedSide, setExactSide] = useState<Side>('sell');
  const inputId = chatSwap?.inputTokenId ?? selectedInputId;
  const outputId = chatSwap?.outputTokenId ?? selectedOutputId;
  const amount = chatSwap?.amount ?? typedAmount;
  const exactSide = chatSwap?.exactOut ? 'buy' : chatSwap ? 'sell' : typedSide;
  const [sheetSide, setSheetSide] = useState<Side | null>(null);
  const [query, setQuery] = useState('');
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [draftAuto, setDraftAuto] = useState(true);
  const [slippageText, setSlippageText] = useState('');
  const [deadlineText, setDeadlineText] = useState('');
  // replacesPending: reviewed while a previous unconfirmed tx could be replaced; sent pinned to its sequence.
  const [prepared, setPrepared] = useState<(PreparedSwap & { replacesPending?: boolean }) | null>(null);
  // Verb of a sent swap awaiting confirmation; shows the pending view until closed or confirmed.
  const [pendingVerb, setPendingVerb] = useState<string | null>(null);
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
  const exactType = exactSide === 'sell' ? SwapType.EXACT_IN : SwapType.EXACT_OUT;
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
  const currentQuote = quoteQuery.data && quoteQuery.data.exactType === exactType && quoteQuery.data.requestedAmount === amountRaw
    && quoteQuery.data.inputTokenId === input?.id && quoteQuery.data.outputTokenId === output?.id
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

  const announceConfirmed = useCallback((): void => {
    queryClient.invalidateQueries({ queryKey: queryKeys.balances() });
    queryClient.invalidateQueries({ queryKey: [...queryKeys.all, 'activities'] });
    playHaptic(HapticKind.SUCCESS);
    showToast('Swap confirmed', 'success');
  }, [playHaptic, queryClient, showToast]);

  // An earlier swap confirmed later: keep what is being typed; a replacement review mid-confirm stays so its error shows.
  const handlePolledCommit = useCallback((): void => {
    announceConfirmed();
    setPendingVerb(null);

    if (!sendingRef.current) {
      setPrepared(current => (current?.replacesPending ? null : current));
    }
  }, [announceConfirmed]);

  const pendingBroadcast = usePendingBroadcast(account ?? null, network, handlePolledCommit, () => setPendingVerb(null));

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
    queryKey: [...quoteKey, 'fee', account?.id ?? NO_ID_KEY, settings.slippage, settings.deadlineMinutes],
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

  const submit = useMutation({
    mutationFn: async () => {
      if (!prepared || !feeSelection.fee) {
        throw new Error('Nothing to swap');
      }

      checkChatSwapActive();

      if (chatSwap) {
        const { account: sender, network: signedNetwork, input: paid, output: received, quote: signed } = prepared;

        if (sender.id !== chatSwap.accountId || signedNetwork.id !== chatSwap.networkId
          || paid.id !== chatSwap.inputTokenId || received.id !== chatSwap.outputTokenId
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
            onSigned: chatSwap && ((hash) => {
              // The review may have been open during a context change or another attempt.
              checkChatSwapActive();
              aiSwapService.recordBroadcast(chatSwap.id, chatSwap.stage, hash);
              signedHash = hash;
            }),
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
      });

  const resetQuoteState = (): void => {
    prepare.reset();
    maxEpochRef.current += 1;
    setMaxLoading(false);
    setMaxError(undefined);
    setMaxApproximate(false);
  };

  const maxKey = input ? `${network.id}|${account?.id ?? ''}|${input.id}|${output?.id ?? ''}|${inputBalance ?? ''}|${settings.slippage}|${settings.deadlineMinutes}` : '';

  const handleKeyPress = (key: KeypadKey): void => {
    if (!exactToken) {
      return;
    }

    resetQuoteState();
    setAmount(current => applyKeypadKey(current, key, exactToken.decimals));
  };

  // Focusing the other card makes it the exact side, keeping its shown estimate as the typed value.
  const focusSide = (side: Side): void => {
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
    const estimate = quote ? (side === 'sell' ? quote.amountIn : quote.amountOut) : undefined;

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

  const selectToken = (side: Side, tokenId: string): void => {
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

    if (action.action !== SwapAction.REVIEW || !pendingBroadcast.canSend) {
      return;
    }

    prepare.mutate(undefined, {
      onSuccess: (result) => {
        if (chatSwap && !isChatSwapActive(accountService.getCurrentAccount()?.id, networkService.getCurrentNetwork().id)) {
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

    sendingRef.current = true;
    submit.mutateAsync()
      .then((result) => {
        if (result.committed) {
          announceConfirmed();
          resetQuoteState();
          submit.reset();
          setPrepared(null);
          setAmount('');
          setExactSide('sell');

          if (chatSwap) {
            navigation.goBack();
          }

          return;
        }

        // Only accepted into the mempool: wait for it like an unknown outcome, as the send flow does.
        pendingBroadcast.trackSubmitted(result, sender, sentNetwork);
        setPendingVerb(swapVerbOf(prepared.quote.kind));
        submit.reset();
        setPrepared(null);
      }, (error) => {
        // Unknown outcome: close the review so the same swap cannot be confirmed again.
        if (pendingBroadcast.track(error, sender, sentNetwork)) {
          setPendingVerb(swapVerbOf(prepared.quote.kind));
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
    submit.reset();
    setPrepared(null);
  };

  const openSettings = (): void => {
    setDraftAuto(settings.slippage === null);
    setSlippageText(settings.slippage === null ? '' : String(settings.slippage));
    setDeadlineText(String(settings.deadlineMinutes));
    setSettingsVisible(true);
  };

  const { parsedSlippage, parsedDeadline, slippageError, slippageWarning, deadlineError, draftSlippage, canSaveSettings } = settingsDraftOf(settings, draftAuto, slippageText, deadlineText);

  const saveSettings = (): void => {
    if (!canSaveSettings) {
      return;
    }

    resetQuoteState();
    preferenceService.update({ swapSlippage: draftSlippage, swapDeadlineMinutes: parsedDeadline as number });
    playHaptic(HapticKind.SUCCESS);
    setSettingsVisible(false);
  };

  const review: SwapReviewView | undefined = useMemo(() => {
    if (!prepared || !feeSelection.fee) {
      return undefined;
    }

    const { input: paid, output: received, quote: signed } = prepared;

    // The fee coin's price comes from the current network's list, so a review of another network shows the coin.
    const networkFeeLabel = networkFeeLabelOf(feeSelection.fee.gasFee, prepared.estimate, prepared.network, prepared.network.id === network.id ? nativePriceUsd : undefined);

    if (isWrapKind(signed.kind)) {
      return { ...wrapReview(prepared, toView, fiatOf, feeSelection.selectorProps), networkFeeLabel };
    }

    const exactOut = signed.exactType === SwapType.EXACT_OUT;
    // Signed amounts and limits at full precision; only the estimated output is compact.
    const outRaw = exactOut ? exactOutTarget(signed) : signed.amountOut;
    const outLabel = `${exactOut ? formatTokenAmount(outRaw, received.decimals) : formatSwapAmount(displayAmount(outRaw, received.decimals))} ${received.symbol}`;
    const minLabel = `${formatTokenAmount(prepared.minAmountOut, received.decimals)} ${received.symbol}`;
    const maxLabel = `${formatTokenAmount(prepared.maxAmountIn, paid.decimals)} ${paid.symbol}`;
    // The prepared tokens carry the on-chain symbols, so they win over the API list for the swapped pair.
    const routeLabel = buildRouteViews(signed, [paid, received, ...tokens])
      .map(view => `${view.share} ${view.steps.map(step => (step.fee ? `› ${step.symbol} (${step.fee})` : step.symbol)).join(' ')}`)
      .join('\n');

    return {
      pay: exactOut
        ? { caption: 'You pay (max)', token: toView(paid), amountLabel: maxLabel, fiatLabel: fiatOf(prepared.maxAmountIn, paid) }
        : { caption: 'You pay', token: toView(paid), amountLabel: `${formatTokenAmount(signed.amountIn, paid.decimals)} ${paid.symbol}`, fiatLabel: fiatOf(signed.amountIn, paid) },
      receive: { caption: exactOut ? 'You receive (exact)' : 'You receive (estimated)', token: toView(received), amountLabel: outLabel, fiatLabel: fiatOf(outRaw, received) },
      rows: [
        exactOut ? { label: 'Max. sent', value: maxLabel, emphasis: true } : { label: 'Min. received', value: minLabel, emphasis: true },
        { label: 'Rate', value: formatSwapRate(signed, paid, received) ?? '—' },
        { label: 'Price impact', value: formatPriceImpact(signed.priceImpactPercent) },
        { label: 'Max. slippage', value: formatPercent(prepared.slippageBps / 100) },
        { label: 'Route', value: routeLabel, multiline: true },
        { label: 'Router fee', value: formatPercent(signed.routerFeeBps / 100) },
        ...storageDepositRows(prepared),
        { label: 'Deadline', value: `${prepared.deadlineMinutes} min` },
        { label: 'Network', value: prepared.network.networkName },
      ],
      networkFeeLabel,
      warning: reviewWarning(prepared, maxLabel, minLabel),
      fee: feeSelection.selectorProps,
    };
  }, [feeSelection.fee, feeSelection.selectorProps, fiatOf, nativePriceUsd, network.id, prepared, toView, tokens]);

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
      providerLabel={quote && !isWrapKind(quote.kind) ? 'GnoSwap' : undefined}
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
        autoSlippage: draftAuto,
        autoSlippageLabel: formatPercent(AUTO_SLIPPAGE_PERCENT),
        slippageValueLabel: `${(draftAuto ? AUTO_SLIPPAGE_PERCENT : parsedSlippage ?? 0).toFixed(2)}%`,
        deadlineValueLabel: isValidDeadline(parsedDeadline) ? `${parsedDeadline} ${parsedDeadline === 1 ? 'minute' : 'minutes'}` : '—',
        slippageText,
        deadlineText,
        slippageError,
        slippageWarning,
        deadlineError,
        slippageValid: draftAuto || isValidSlippage(parsedSlippage),
        deadlineValid: isValidDeadline(parsedDeadline),
        receiveAtLeastLabel: draftLimitLabel(quote, input, output, draftAuto ? AUTO_SLIPPAGE_PERCENT : parsedSlippage),
        canSave: canSaveSettings,
        onSelectAuto: () => setDraftAuto(true),
        onSelectCustom: () => setDraftAuto(false),
        onChangeSlippage: setSlippageText,
        onChangeDeadline: setDeadlineText,
        onSave: saveSettings,
        onClose: () => setSettingsVisible(false),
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
