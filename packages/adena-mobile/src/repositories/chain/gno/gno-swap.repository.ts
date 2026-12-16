import { TM2Error } from '@gnolang/tm2-js-client';

import { AppError, AppErrorCode } from '../../../core/errors';
import { ChainFamily, Network } from '../../../domain/network';
import { isWrapKind, MAX_INT64, SwapApproveRoute, SwapKind, SwapQuoteSource, SwapToken, SwapType } from '../../../domain/swap';
import { Token, TokenType } from '../../../domain/token';
import { GnoswapApiClient } from '../../../infrastructure/http/gnoswap-api.client';
import { DexApiConfig, DexSwapConfig, getGrc20CallLayout, getGrc20RegistryConfig } from '../../../resources';
import { DrySwapRequest, LiquidityPosition, SwapMessagesRequest, SwapRepository, SwapRouteCandidates, SwapRouteRequest } from '../swap-repository';
import { GnoMessage } from './gno-messages';
import { GnoProviderFactory } from './gno-provider';
import { gnoLiteral, parseQEvalResult } from './gno-qeval';
import { buildSwapMessages, buildWrapMessages, swapMessageTargets } from './gno-swap-messages';
import { buildPoolCandidates, parseDrySwapResult, parseLiquidityPosition, parsePools, parseRouteResponse, parseSwapFee, parseSwapPrices, parseSwapTokens, SwapDataError, SwapPool } from './gno-swap-parsers';
import { parseRegistryKey } from './gno-token-key';
import { GnoTokenResourceRepository } from './gno-token-resource.repository';

const TOKENS_TTL_MS = 5 * 60_000;
const FEE_TTL_MS = 10 * 60_000;

// The realm that owns the liquidity positions.
const GNOSWAP_POSITION_REALM = 'gno.land/r/gnoswap/position';

export const POOL_PAGE_SIZE = 100;
export const MAX_POOL_PAGES = 10;

// The underlying token of each listed wrapped pair, priced 1:1 with the wrapped token it backs.
const withUnderlyingTokens = (tokens: SwapToken[], network: Network, swap: DexSwapConfig): SwapToken[] => {
  const underlying = swap.wrappedTokens.flatMap(({ tokenPath, underlying: item }) => {
    const wrapped = tokens.find(token => token.id === tokenPath);
    const key = parseRegistryKey(item.tokenPath);

    if (!wrapped || !key || tokens.some(token => token.id === item.tokenPath)) {
      return [];
    }

    return [{
      id: item.tokenPath,
      networkId: network.id,
      family: ChainFamily.GNO,
      type: TokenType.GRC20,
      name: item.name,
      symbol: item.symbol,
      decimals: item.decimals,
      pkgPath: key.pkgPath,
      imageUrl: wrapped.imageUrl,
      isNative: false,
      swapPath: item.tokenPath,
      verified: wrapped.verified,
      priceUsd: wrapped.priceUsd,
    } satisfies SwapToken];
  });

  return [...tokens, ...underlying];
};

const swapConfigOf = (config: DexApiConfig): DexSwapConfig => {
  if (!config.swap) {
    throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'Swap is not available on this network');
  }

  return config.swap;
};

// GnoSwap on Gno chains: REST API for discovery, the router realm (vm/qeval) for every amount that gets signed.
export class GnoSwapRepository implements SwapRepository<GnoMessage> {
  private readonly tokens = new Map<string, { at: number; value: Promise<SwapToken[]> }>();
  private readonly fees = new Map<string, { at: number; value: Promise<number> }>();

  constructor(
    private readonly providerFactory: GnoProviderFactory,
    private readonly api: GnoswapApiClient,
    private readonly tokenResources: GnoTokenResourceRepository,
    private readonly now: () => number = Date.now,
  ) {}

  getTokens(network: Network, config: DexApiConfig): Promise<SwapToken[]> {
    const swap = swapConfigOf(config);
    const cached = this.tokens.get(network.id);

    if (cached && this.now() - cached.at < TOKENS_TTL_MS) {
      return cached.value;
    }

    const value = Promise.all([
      this.api.getTokenMetas(config.apiUrl),
      this.api.getTokenPriceList(config.apiUrl).catch(() => []),
    ]).then(([metas, prices]) => withUnderlyingTokens(parseSwapTokens(metas, parseSwapPrices(prices), network, swap), network, swap));

    value.catch(() => this.tokens.delete(network.id));
    this.tokens.set(network.id, { at: this.now(), value });
    return value;
  }

  async findRouteCandidates(_network: Network, config: DexApiConfig, request: SwapRouteRequest): Promise<SwapRouteCandidates> {
    const swap = swapConfigOf(config);
    const { inputPath, outputPath, exactType, amount } = request;
    const fromApi = await this.api.getRoute(config.apiUrl, { inputTokenPath: inputPath, outputTokenPath: outputPath, exactType, amount })
      .then(raw => parseRouteResponse(raw, inputPath, outputPath, swap.feeTiers))
      .catch(() => null);

    if (fromApi?.length) {
      return { candidates: [{ routes: fromApi, source: SwapQuoteSource.ROUTER_API }], exhaustive: true };
    }

    // The API's empty answer does not tell no liquidity from an unavailable quote, so the pools are searched too.
    const listed = await this.listPools(config.apiUrl, swap.feeTiers).catch(() => null);

    // Neither source answered, so this is an outage rather than a missing route.
    if (listed === null) {
      throw new AppError(AppErrorCode.SWAP_QUOTE_FAILED, 'Couldn’t get a quote. Check your connection and try again.');
    }

    return {
      candidates: buildPoolCandidates(listed.pools, inputPath, outputPath).map(route => ({ routes: [route], source: SwapQuoteSource.POOLS })),
      exhaustive: listed.complete,
    };
  }

  // Every page up to the bound. Only an empty page ends the list: a page that repeats known pools says nothing
  // about later pages, so the search goes on, and reaching the bound leaves it incomplete (a failed quote, not no route).
  private async listPools(apiUrl: string, feeTiers: number[]): Promise<{ pools: SwapPool[]; complete: boolean }> {
    const pools = new Map<string, SwapPool>();

    for (let page = 1; page <= MAX_POOL_PAGES; page += 1) {
      const raw = await this.api.getPools(apiUrl, page, POOL_PAGE_SIZE);
      // Parsed first, so a malformed payload fails the search instead of passing for the end of the list.
      const parsed = parsePools(raw, feeTiers);

      if (Array.isArray(raw) && raw.length === 0) {
        return { pools: [...pools.values()], complete: true };
      }

      parsed.forEach(pool => pools.set(`${pool.tokenA}:${pool.tokenB}:${pool.fee}`, pool));
    }

    return { pools: [...pools.values()], complete: false };
  }

  async getUnregisteredBalances(network: Network, address: string, tokens: Token[]): Promise<Record<string, string>> {
    const provider = await this.providerFactory(network.rpcUrl);
    const entries = await Promise.all(tokens.map(async (token) => {
      const pkgPath = token.pkgPath ?? parseRegistryKey(token.id)?.pkgPath;

      if (!pkgPath) {
        return [token.id, '0'] as const;
      }

      const raw = await provider.evaluateExpression(pkgPath, `BalanceOf(address(${gnoLiteral(address)}))`);
      const value = parseQEvalResult(raw)[0]?.value;

      return [token.id, value && /^\d+$/.test(value) ? value : '0'] as const;
    }));

    return Object.fromEntries(entries);
  }

  async drySwap(network: Network, config: DexApiConfig, request: DrySwapRequest): Promise<{ amountIn: string; amountOut: string }> {
    const swap = swapConfigOf(config);
    // The limit is checked by the router; quotes run unbounded (0 min out, int64 max in) and the app applies slippage.
    const limit = request.exactType === SwapType.EXACT_OUT ? MAX_INT64.toString() : '0';
    const args = [request.inputPath, request.outputPath, request.amount, request.exactType, request.routeArr, request.quoteArr, limit].map(gnoLiteral).join(', ');
    const provider = await this.providerFactory(network.rpcUrl);

    // A VM error (e.g. a panic) is the router refusing the route, unlike a transport failure.
    const raw = await provider.evaluateExpression(swap.routerPath, `DrySwapRoute(${args})`).catch((error: unknown) => {
      throw error instanceof TM2Error ? new SwapDataError(error.log || error.message) : error;
    });

    return parseDrySwapResult(raw);
  }

  getRouterFeeBps(network: Network, config: DexApiConfig): Promise<number> {
    const swap = swapConfigOf(config);
    const cached = this.fees.get(network.id);

    if (cached && this.now() - cached.at < FEE_TTL_MS) {
      return cached.value;
    }

    const value = this.providerFactory(network.rpcUrl)
      .then(provider => provider.evaluateExpression(swap.routerPath, 'GetSwapFee()'))
      .then(parseSwapFee);

    value.catch(() => this.fees.delete(network.id));
    this.fees.set(network.id, { at: this.now(), value });
    return value;
  }

  async getApproveRoute(network: Network, input: Token): Promise<SwapApproveRoute | null> {
    if (input.type !== TokenType.GRC20) {
      return null;
    }

    const list = await this.tokenResources.get(network).catch(() => null);

    return list?.routes[input.id]?.approve ?? null;
  }

  async getLiquidityPosition(network: Network, positionId: string): Promise<LiquidityPosition> {
    // Only digits reach the expression.
    if (!/^(?:0|[1-9]\d{0,19})$/.test(positionId) || BigInt(positionId) > 18_446_744_073_709_551_615n) {
      throw new SwapDataError('position id is malformed');
    }

    const provider = await this.providerFactory(network.rpcUrl);
    const [owner, poolKey] = await Promise.all([
      provider.evaluateExpression(GNOSWAP_POSITION_REALM, `GetPositionOwner(${positionId})`),
      provider.evaluateExpression(GNOSWAP_POSITION_REALM, `GetPositionPoolKey(${positionId})`),
    ]);

    return parseLiquidityPosition(owner, poolKey, network.addressPrefix);
  }

  async buildSwapMessages(request: SwapMessagesRequest): Promise<GnoMessage[]> {
    const swap = swapConfigOf(request.config);

    if (isWrapKind(request.kind)) {
      return buildWrapMessages({
        caller: request.caller,
        config: swap,
        kind: request.kind as typeof SwapKind.WRAP | typeof SwapKind.UNWRAP,
        input: { native: request.input.type === TokenType.NATIVE, swapPath: request.inputPath },
        output: { native: request.output.type === TokenType.NATIVE, swapPath: request.outputPath },
        amount: request.amountIn,
      });
    }

    return buildSwapMessages({
      caller: request.caller,
      config: swap,
      registry: getGrc20RegistryConfig(request.network.chainId),
      input: {
        native: request.input.type === TokenType.NATIVE,
        swapPath: request.inputPath,
        approveRoute: request.input.type === TokenType.GRC20 ? request.approveRoute ?? undefined : undefined,
        callLayout: getGrc20CallLayout(request.network.chainId, request.inputPath),
      },
      output: { native: request.output.type === TokenType.NATIVE, swapPath: request.outputPath },
      exactType: request.exactType,
      amountIn: request.amountIn,
      amountOut: request.amountOut,
      minAmountOut: request.minAmountOut,
      routeArr: request.routeArr,
      quoteArr: request.quoteArr,
      deadline: request.deadline,
    });
  }

  messageTargets(messages: GnoMessage[]): string[] {
    return swapMessageTargets(messages);
  }
}
