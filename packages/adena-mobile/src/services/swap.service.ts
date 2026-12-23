import { FEATURES } from '../config/features';
import { AppError, AppErrorCode } from '../core/errors';
import { Account } from '../domain/account';
import { FeeEstimate, storageDepositOf } from '../domain/fee';
import { Network } from '../domain/network';
import {
  effectiveSlippage,
  encodeRoutes,
  estimatePriceImpact,
  exactOutMinimum,
  exactOutTarget,
  hopCount,
  isRawAmount,
  isWrapKind,
  slippageToBps,
  SWAP_MAX_ROUTES,
  SwapApproveRoute,
  swapDeadline,
  SwapKind,
  swapLimits,
  SwapQuote,
  SwapQuoteSource,
  SwapRoute,
  SwapSettings,
  SwapToken,
  SwapType,
  validateRoutes,
} from '../domain/swap';
import { Token, TokenType } from '../domain/token';
import { BroadcastResult, TransactionDraft, TransactionFee } from '../domain/transaction';
import { ChainRegistry } from '../repositories/chain/chain-registry';
import { verifyChainToken } from '../repositories/chain/gno/gno-chain-token';
import { SwapDataError } from '../repositories/chain/gno/gno-swap-parsers';
import { SwapRepository, SwapRouteCandidate, SwapRouteRequest } from '../repositories/chain/swap-repository';
import { DEX_API_CONFIG, DexApiConfig, DexApiConfigMap, DexSwapConfig, isTokenPath } from '../resources';
import { AccountService } from './account.service';
import { EstimateFeeOptions, maxFeeReserve, SignAndBroadcastOptions, TransactionService } from './transaction.service';

// A quote older than this is fetched again before it can be reviewed.
export const SWAP_QUOTE_TTL_MS = 60_000;
// An open review can be confirmed this long after prepare; the fresh dry run at submit guards the price.
export const SWAP_REVIEW_TTL_MS = 120_000;

export interface SwapQuoteRequest {
  network: Network;
  input: SwapToken;
  output: SwapToken;
  exactType: SwapType;
  // Raw amount of the exact side.
  amount: string;
}

export interface PrepareSwapInput {
  account: Account;
  network: Network;
  input: SwapToken;
  output: SwapToken;
  quote: SwapQuote;
  settings: SwapSettings;
}

// Everything the review shows and the confirm signs; amounts come from the router dry run, never from the API.
export interface PreparedSwap {
  account: Account;
  network: Network;
  input: SwapToken;
  output: SwapToken;
  quote: SwapQuote;
  slippageBps: number;
  // Wrapped, approved and checked against the balance (EXACT_OUT: amountInMax).
  maxAmountIn: string;
  minAmountOut: string;
  deadlineMinutes: number;
  // Pinned at prepare so the confirm signs the approve form the fee was estimated for.
  approveRoute: SwapApproveRoute | null;
  draft: TransactionDraft;
  estimate: FeeEstimate;
  preparedAt: number;
}

export interface SwapMaxInput {
  account: Account;
  network: Network;
  input: SwapToken;
  // Without an output token no swap tx can be simulated, so the bundled reserve is used.
  output?: SwapToken;
  // Raw balance of `input`.
  balance: string;
  settings: SwapSettings;
}

export interface SwapMaxResult {
  amount: string;
  // True when the fee could not be estimated and the bundled reserve was kept back instead.
  approximate: boolean;
}

type SupportedConfig = DexApiConfig & { swap: DexSwapConfig };

// A candidate the router dry run filled, with the exact encoding that was checked.
interface CheckedRoute {
  candidate: SwapRouteCandidate;
  encoded: ReturnType<typeof encodeRoutes>;
  dry: { amountIn: string; amountOut: string };
}

const isWrappedNative = (config: DexSwapConfig, token: Token): boolean => token.type === TokenType.NATIVE && token.denom === config.wrappedNative.denom;

// The wrapped pair whose unregistered side `token` is; the router cannot trade such a token.
const wrappedPairOf = (config: DexSwapConfig, token: Token): DexSwapConfig['wrappedTokens'][number] | undefined =>
  config.wrappedTokens.find(pair => pair.underlying.tokenPath === token.id);

// ROUTE, a 1:1 WRAP/UNWRAP, or null when one side is an unregistered token paired with anything but its wrapper.
export const resolveSwapKind = (config: DexSwapConfig, input: Token, output: Token): SwapKind | null => {
  const wrappedNative = config.wrappedNative.tokenPath;

  if (isWrappedNative(config, input) && output.id === wrappedNative) {
    return SwapKind.WRAP;
  }

  if (input.id === wrappedNative && isWrappedNative(config, output)) {
    return SwapKind.UNWRAP;
  }

  for (const pair of config.wrappedTokens) {
    if (input.id === pair.underlying.tokenPath && output.id === pair.tokenPath) {
      return SwapKind.WRAP;
    }

    if (input.id === pair.tokenPath && output.id === pair.underlying.tokenPath) {
      return SwapKind.UNWRAP;
    }
  }

  return wrappedPairOf(config, input) || wrappedPairOf(config, output) ? null : SwapKind.ROUTE;
};

// GnoSwap exact-in and exact-out swaps: route candidates -> router dry run -> wrap/approve/swap/unwrap transaction.
export class SwapService {
  constructor(
    private readonly chainRegistry: ChainRegistry,
    private readonly accountService: AccountService,
    private readonly transactionService: TransactionService,
    private readonly config: DexApiConfigMap = DEX_API_CONFIG,
    private readonly now: () => number = Date.now,
  ) {}

  // Custom networks never inherit a built-in id's contracts.
  private configFor(network: Network): SupportedConfig | undefined {
    const config = this.config[network.id];

    return config?.swap && !network.isCustom && this.chainRegistry.swap(network) ? (config as SupportedConfig) : undefined;
  }

  private require(network: Network): { config: SupportedConfig; repository: SwapRepository } {
    const config = this.configFor(network);
    const repository = this.chainRegistry.swap(network);

    if (!config || !repository) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'Swap is not available on this network');
    }

    return { config, repository };
  }

  // Quoting, preparing and submitting stop here while the feature is off, whatever screen asks; token data stays readable.
  private requireSwap(network: Network): { config: SupportedConfig; repository: SwapRepository } {
    if (!FEATURES.swap) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'Swap is not available on this device');
    }

    return this.require(network);
  }

  isSupported(network: Network): boolean {
    return this.configFor(network) !== undefined;
  }

  getSwapConfig(network: Network): DexSwapConfig | undefined {
    return this.configFor(network)?.swap;
  }

  async getTokens(network: Network): Promise<SwapToken[]> {
    const { config, repository } = this.require(network);

    return repository.getTokens(network, config);
  }

  // The confirm checks funds through this too, so it reads what the screen showed.
  async getBalances(account: Account, network: Network, tokens: Token[]): Promise<Record<string, string>> {
    const address = this.accountService.getAddress(account, network);
    const swap = this.configFor(network)?.swap;
    const unregistered = swap ? tokens.filter(token => wrappedPairOf(swap, token)) : [];
    const registered = tokens.filter(token => !unregistered.includes(token));
    const [balances, extra] = await Promise.all([
      this.chainRegistry.assets(network).getBalances(address, registered, network),
      unregistered.length > 0 ? this.require(network).repository.getUnregisteredBalances(network, address, unregistered) : {},
    ]);

    return { ...balances, ...extra };
  }

  // Null when the pair cannot be exchanged (an unregistered token with anything but its wrapped token).
  getSwapKind(network: Network, input: Token, output: Token): SwapKind | null {
    const swap = this.configFor(network)?.swap;

    return swap ? resolveSwapKind(swap, input, output) : null;
  }

  // Why a pair cannot be exchanged, for the screen to show.
  unsupportedPairMessage(network: Network, input: Token, output: Token): string | undefined {
    const swap = this.configFor(network)?.swap;

    if (!swap || resolveSwapKind(swap, input, output) !== null) {
      return undefined;
    }

    const plain = wrappedPairOf(swap, input) ? input : output;

    return `${plain.name} (${plain.symbol}) can only be wrapped. Swap it for its wrapped token first.`;
  }

  async getQuote({ network, input, output, exactType, amount }: SwapQuoteRequest): Promise<SwapQuote> {
    const { config, repository } = this.requireSwap(network);
    const kind = resolveSwapKind(config.swap, input, output);

    if (kind === null) {
      throw new AppError(AppErrorCode.SWAP_INVALID_TOKEN, this.unsupportedPairMessage(network, input, output) ?? 'This pair can’t be swapped');
    }

    if (input.id === output.id || (kind === SwapKind.ROUTE && input.swapPath === output.swapPath)) {
      throw new AppError(AppErrorCode.SWAP_INVALID_TOKEN, 'Choose two different tokens');
    }

    if (!isRawAmount(amount) || BigInt(amount) <= 0n) {
      throw new AppError(AppErrorCode.INVALID_AMOUNT, 'Enter an amount greater than zero');
    }

    if (exactType !== SwapType.EXACT_IN && exactType !== SwapType.EXACT_OUT) {
      throw new AppError(AppErrorCode.INVALID_AMOUNT, 'Unsupported swap type');
    }

    // Wrapping is 1:1 by the wrapper realm: nothing to route or dry-run.
    if (isWrapKind(kind)) {
      return {
        kind,
        exactType,
        requestedAmount: amount,
        networkId: network.id,
        inputTokenId: input.id,
        outputTokenId: output.id,
        inputPath: input.swapPath,
        outputPath: output.swapPath,
        amountIn: amount,
        amountOut: amount,
        routes: [],
        routeArr: '',
        quoteArr: '',
        routerFeeBps: 0,
        priceImpactPercent: 0,
        source: SwapQuoteSource.WRAPPER,
        quotedAt: this.now(),
      };
    }

    const request = { inputPath: input.swapPath, outputPath: output.swapPath, exactType, amount };
    const fee = repository.getRouterFeeBps(network, config).catch(() => null);
    const suggested = await repository.findSuggestedRoute(network, config, request);
    let checked = await this.checkCandidates(network, config, repository, request, suggested ? [suggested] : [], output.isNative);
    let exhaustive = true;

    // A route the router refused or only partly fills sends the search to the pools; an unanswered check
    // does not, so a timeout never trades the suggested route for a pool route.
    if (!checked.best && !checked.transportFailed) {
      const pools = await repository.findPoolCandidates(network, config, request);

      checked = await this.checkCandidates(network, config, repository, request, pools.candidates, output.isNative, checked.tried);
      // Candidates left past the dry-run budget leave the search incomplete, like an unlisted page does.
      exhaustive = pools.exhaustive && !checked.truncated;
    }

    const { best } = checked;

    if (!best) {
      // No liquidity only when every candidate of a full search was refused; any unanswered one leaves a retry.
      throw checked.transportFailed || !exhaustive
        ? new AppError(AppErrorCode.SWAP_QUOTE_FAILED, 'Couldn’t get a quote. Check your connection and try again.')
        : new AppError(AppErrorCode.SWAP_NO_ROUTE, 'Not enough liquidity for this swap');
    }

    const routerFeeBps = (await fee) ?? 0;

    return {
      kind,
      exactType,
      requestedAmount: amount,
      networkId: network.id,
      inputTokenId: input.id,
      outputTokenId: output.id,
      inputPath: request.inputPath,
      outputPath: request.outputPath,
      amountIn: best.dry.amountIn,
      amountOut: best.dry.amountOut,
      routes: best.candidate.routes,
      routeArr: best.encoded.routeArr,
      quoteArr: best.encoded.quoteArr,
      routerFeeBps,
      priceImpactPercent: estimatePriceImpact(best.candidate.routes, best.dry.amountIn, best.dry.amountOut, routerFeeBps, exactType),
      source: best.candidate.source,
      quotedAt: this.now(),
    };
  }

  // Dry-runs up to SWAP_MAX_ROUTES candidates not in `tried` at once (`truncated` when more were left) and keeps the best fill: EXACT_IN the largest output,
  // EXACT_OUT the smallest input.
  private async checkCandidates(
    network: Network,
    config: SupportedConfig,
    repository: SwapRepository,
    request: SwapRouteRequest,
    candidates: SwapRouteCandidate[],
    unwraps: boolean,
    tried: ReadonlySet<string> = new Set(),
  ): Promise<{ best: CheckedRoute | null; transportFailed: boolean; truncated: boolean; tried: Set<string> }> {
    const { exactType, amount } = request;
    const checking = new Set(tried);
    let transportFailed = false;
    let truncated = false;
    const fresh: { candidate: SwapRouteCandidate; encoded: ReturnType<typeof encodeRoutes> }[] = [];

    // Invalid and already-tried routes are dropped before the cap, so they never take a slot from an untried one.
    for (const candidate of candidates) {
      try {
        validateRoutes(candidate.routes, request.inputPath, request.outputPath, config.swap.feeTiers, isTokenPath);
        const encoded = encodeRoutes(candidate.routes);
        const key = `${encoded.routeArr}|${encoded.quoteArr}`;

        if (checking.has(key)) {
          continue;
        }

        if (fresh.length >= SWAP_MAX_ROUTES) {
          truncated = true;
          break;
        }

        checking.add(key);
        fresh.push({ candidate, encoded });
      }
      catch {
        // An invalid route is not checked.
      }
    }

    const results = await Promise.all(fresh.map(async ({ candidate, encoded }): Promise<CheckedRoute | null> => {
      try {
        const dry = await repository.drySwap(network, config, { ...request, ...encoded });

        return this.fills(exactType, amount, dry, candidate.routes, unwraps) ? { candidate, encoded, dry } : null;
      }
      catch (error) {
        // Only the router's own answer refuses the route; timeouts and transport failures say nothing about it.
        if (!(error instanceof SwapDataError)) {
          transportFailed = true;
        }

        return null;
      }
    }));
    const better = (next: CheckedRoute, current: CheckedRoute): boolean =>
      exactType === SwapType.EXACT_IN ? BigInt(next.dry.amountOut) > BigInt(current.dry.amountOut) : BigInt(next.dry.amountIn) < BigInt(current.dry.amountIn);
    const best = results.reduce<CheckedRoute | null>((current, next) => (next && (!current || better(next, current)) ? next : current), null);

    return { best, transportFailed, truncated, tried: checking };
  }

  // Exact-in must consume the whole input (a partial fill means no liquidity). Exact-out may land within the router's
  // one-unit-per-hop tolerance of the target; a native output is also refused below what its Withdraw unwraps.
  private fills(exactType: SwapType, amount: string, dry: { amountIn: string; amountOut: string }, routes: SwapRoute[], unwraps: boolean): boolean {
    if (BigInt(dry.amountIn) <= 0n || BigInt(dry.amountOut) <= 0n) {
      return false;
    }

    if (exactType === SwapType.EXACT_IN) {
      return dry.amountIn === amount;
    }

    const tolerance = BigInt(hopCount(routes));
    const floor = unwraps ? BigInt(exactOutMinimum(amount, routes)) : BigInt(amount) - tolerance;
    const delivered = BigInt(dry.amountOut);

    return delivered >= floor && delivered - BigInt(amount) <= tolerance;
  }

  // GRC20 decimals from the API must match the raw registry metadata (no curated overlay), whose symbol and
  // name the review then shows. GNOT keeps its listed metadata; wugnot keeps its labels but needs the native decimals.
  private async onChainTokens(network: Network, config: DexSwapConfig, tokens: SwapToken[]): Promise<SwapToken[]> {
    const assets = this.chainRegistry.assets(network);

    return Promise.all(tokens.map(async (token) => {
      // An unregistered underlying token has no registry entry.
      if (token.type !== TokenType.GRC20 || wrappedPairOf(config, token)) {
        return token;
      }

      const verified = await verifyChainToken(token, network, config.wrappedNative.tokenPath, () => assets.findChainToken(token.id, network));

      if (!verified) {
        throw new AppError(AppErrorCode.SWAP_INVALID_TOKEN, `${token.symbol} details don’t match the chain. Swap is blocked for this token.`);
      }

      return verified;
    }));
  }

  private async buildDraft(prepared: Omit<PreparedSwap, 'draft' | 'estimate' | 'preparedAt'>, fee: TransactionFee): Promise<TransactionDraft> {
    const { config, repository } = this.require(prepared.network);
    const { account, network, input, output, quote } = prepared;
    const messages = await repository.buildSwapMessages({
      network,
      config,
      kind: quote.kind,
      caller: this.accountService.getAddress(account, network),
      input,
      output,
      inputPath: quote.inputPath,
      outputPath: quote.outputPath,
      exactType: quote.exactType,
      amountIn: prepared.maxAmountIn,
      amountOut: quote.exactType === SwapType.EXACT_OUT ? exactOutTarget(quote) : undefined,
      minAmountOut: prepared.minAmountOut,
      routeArr: quote.routeArr,
      quoteArr: quote.quoteArr,
      deadline: swapDeadline(this.now(), prepared.deadlineMinutes),
      approveRoute: prepared.approveRoute,
    });

    return { networkId: network.id, chainId: network.chainId, messages, fee, memo: '' };
  }

  async prepare({ account, network, input: listedInput, output: listedOutput, quote, settings }: PrepareSwapInput, feeOptions?: EstimateFeeOptions): Promise<PreparedSwap> {
    const { config, repository } = this.requireSwap(network);

    if (quote.networkId !== network.id || quote.inputTokenId !== listedInput.id || quote.outputTokenId !== listedOutput.id
      || quote.inputPath !== listedInput.swapPath || quote.outputPath !== listedOutput.swapPath
      || quote.kind !== resolveSwapKind(config.swap, listedInput, listedOutput)) {
      throw new AppError(AppErrorCode.SWAP_PRICE_MOVED, 'The quote no longer matches the selected tokens');
    }

    if (this.now() - quote.quotedAt > SWAP_QUOTE_TTL_MS) {
      throw new AppError(AppErrorCode.SWAP_PRICE_MOVED, 'The quote expired. Fetch a new one.');
    }

    if (isWrapKind(quote.kind)) {
      if (quote.amountIn !== quote.requestedAmount || quote.amountOut !== quote.requestedAmount || quote.routes.length > 0) {
        throw new AppError(AppErrorCode.SWAP_PRICE_MOVED, 'The quote is inconsistent. Fetch a new one.');
      }
    }
    else {
      // Recomputed locally from the dry run; validateRoutes again so a tampered quote object cannot be signed.
      validateRoutes(quote.routes, quote.inputPath, quote.outputPath, config.swap.feeTiers, isTokenPath);

      if (encodeRoutes(quote.routes).routeArr !== quote.routeArr || encodeRoutes(quote.routes).quoteArr !== quote.quoteArr) {
        throw new AppError(AppErrorCode.SWAP_PRICE_MOVED, 'The quote is inconsistent. Fetch a new one.');
      }
    }

    const [input, output] = await this.onChainTokens(network, config.swap, [listedInput, listedOutput]);

    const slippageBps = slippageToBps(effectiveSlippage(settings));
    const limits = swapLimits(quote, slippageBps);

    if (input.type === TokenType.NATIVE && BigInt(limits.maxAmountIn) < BigInt(config.swap.wrappedNative.minDeposit)) {
      throw new AppError(AppErrorCode.INVALID_AMOUNT, 'The amount is below the minimum swap');
    }

    // A wrap signs no router approve.
    const approveRoute = isWrapKind(quote.kind) ? null : await repository.getApproveRoute(network, input);
    const base = { account, network, input, output, quote, slippageBps, ...limits, deadlineMinutes: settings.deadlineMinutes, approveRoute };
    const draft = await this.buildDraft(base, { gasWanted: '0', gasFee: '' });
    const estimate = await this.transactionService.estimateFee(draft, account, network, feeOptions);

    return { ...base, draft, estimate, preparedAt: this.now() };
  }

  // Native input keeps back the simulated fee (default tier x MAX margin) and storage deposit of the real
  // wrap/approve/swap[/unwrap] tx, probed at balance - reserve; the bundled reserve is only a fallback.
  async maxInputAmount({ account, network, input, output, balance, settings }: SwapMaxInput): Promise<SwapMaxResult> {
    if (input.type !== TokenType.NATIVE) {
      return { amount: balance, approximate: false };
    }

    const { config, repository } = this.requireSwap(network);
    const { minDeposit } = config.swap.wrappedNative;
    const balanceValue = BigInt(isRawAmount(balance) ? balance : '0');
    const fallbackReserve = BigInt(config.swap.nativeFeeReserve);
    const insufficient = (): AppError => new AppError(AppErrorCode.INSUFFICIENT_BALANCE, `Insufficient ${input.symbol} for the network fee`);
    const reserved = balanceValue - fallbackReserve;
    const probe = reserved >= BigInt(minDeposit) ? reserved : (balanceValue * 9n) / 10n;

    if (probe < BigInt(minDeposit)) {
      throw insufficient();
    }

    let max: bigint;
    let approximate = false;

    try {
      if (!output) {
        throw new Error('no output token to simulate');
      }

      const quote = await this.getQuote({ network, input, output, exactType: SwapType.EXACT_IN, amount: probe.toString() });
      const slippageBps = slippageToBps(effectiveSlippage(settings));
      const draft = await this.buildDraft({
        account,
        network,
        input,
        output,
        quote,
        slippageBps,
        ...swapLimits(quote, slippageBps),
        deadlineMinutes: settings.deadlineMinutes,
        approveRoute: isWrapKind(quote.kind) ? null : await repository.getApproveRoute(network, input),
      }, { gasWanted: '0', gasFee: '' });
      const estimate = await this.transactionService.estimateFee(draft, account, network);

      max = balanceValue - BigInt(maxFeeReserve(estimate));
    }
    catch {
      max = reserved;
      approximate = true;
    }

    if (max < BigInt(minDeposit)) {
      throw insufficient();
    }

    return { amount: max.toString(), approximate };
  }

  // Rejects an expired review, re-quotes the exact signed route, refreshes the deadline, then signs and broadcasts.
  async submit(prepared: PreparedSwap, fee: TransactionFee, options: SignAndBroadcastOptions = {}): Promise<BroadcastResult> {
    const { config, repository } = this.requireSwap(prepared.network);
    const { quote, network } = prepared;

    if (this.now() - prepared.preparedAt > SWAP_REVIEW_TTL_MS) {
      throw new AppError(AppErrorCode.SWAP_PRICE_MOVED, 'The review expired. Review a new quote.');
    }

    const exactOut = quote.exactType === SwapType.EXACT_OUT;

    // A wrap has no price to re-check; only the reviewed messages and the funds are.
    if (isWrapKind(quote.kind)) {
      return this.signReviewed(prepared, fee, options);
    }

    const dry = await repository.drySwap(network, config, {
      inputPath: quote.inputPath,
      outputPath: quote.outputPath,
      exactType: quote.exactType,
      amount: exactOut ? exactOutTarget(quote) : quote.amountIn,
      routeArr: quote.routeArr,
      quoteArr: quote.quoteArr,
    }).catch((error: unknown) => {
      throw new AppError(AppErrorCode.SWAP_PRICE_MOVED, 'The route can no longer fill this swap. Review a new quote.', { cause: error });
    });
    const moved = exactOut
      ? !this.fills(quote.exactType, exactOutTarget(quote), dry, quote.routes, prepared.output.isNative) || BigInt(dry.amountIn) > BigInt(prepared.maxAmountIn)
      : dry.amountIn !== quote.amountIn || BigInt(dry.amountOut) < BigInt(prepared.minAmountOut);

    if (moved) {
      throw new AppError(AppErrorCode.SWAP_PRICE_MOVED, 'The price moved beyond your slippage. Review a new quote.');
    }

    return this.signReviewed(prepared, fee, options);
  }

  private async signReviewed(prepared: PreparedSwap, fee: TransactionFee, options: SignAndBroadcastOptions): Promise<BroadcastResult> {
    const { repository } = this.requireSwap(prepared.network);
    const { account, network } = prepared;
    const draft = await this.buildDraft(prepared, fee);
    const reviewed = repository.messageTargets(prepared.draft.messages);
    const rebuilt = repository.messageTargets(draft.messages);

    if (rebuilt.length !== reviewed.length || rebuilt.some((target, index) => target !== reviewed[index])) {
      throw new AppError(AppErrorCode.SWAP_PRICE_MOVED, 'The swap transaction changed since the review. Review a new quote.');
    }

    await this.transactionService.assertSufficientFunds(
      draft,
      account,
      network,
      { token: prepared.input, amount: prepared.maxAmountIn },
      storageDepositOf(prepared.estimate),
      tokens => this.getBalances(account, network, tokens),
    );
    return this.transactionService.signAndBroadcast(draft, account, network, options);
  }
}
