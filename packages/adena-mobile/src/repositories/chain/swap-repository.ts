import { Network } from '../../domain/network';
import { SwapApproveRoute, SwapKind, SwapQuoteSource, SwapRoute, SwapToken, SwapType } from '../../domain/swap';
import { Token } from '../../domain/token';
import { DexApiConfig } from '../../resources';

export interface SwapRouteCandidate {
  routes: SwapRoute[];
  source: SwapQuoteSource;
}

export interface SwapRouteCandidates {
  candidates: SwapRouteCandidate[];
  // False when the search could not cover the whole market, so finding nothing is not "no liquidity".
  exhaustive: boolean;
}

export interface SwapRouteRequest {
  inputPath: string;
  outputPath: string;
  exactType: SwapType;
  // Raw amount of the exact side (input for EXACT_IN, output for EXACT_OUT).
  amount: string;
}

export interface DrySwapRequest extends SwapRouteRequest {
  routeArr: string;
  quoteArr: string;
}

export interface SwapMessagesRequest {
  network: Network;
  config: DexApiConfig;
  // ROUTE trades through the router; WRAP and UNWRAP only use amountIn (1:1) and ignore the route fields.
  kind: SwapKind;
  caller: string;
  input: Token;
  output: Token;
  inputPath: string;
  outputPath: string;
  exactType: SwapType;
  // EXACT_IN: exact input. EXACT_OUT: amountInMax.
  amountIn: string;
  // EXACT_OUT: exact output.
  amountOut?: string;
  minAmountOut: string;
  routeArr: string;
  quoteArr: string;
  deadline: number;
  // Resolved once by getApproveRoute so prepare and submit sign the same approve form.
  approveRoute: SwapApproveRoute | null;
}

// Whose liquidity position it is and which pool it is in, as the node reports it. Token keys are in the pool's order.
export interface LiquidityPosition {
  owner: string;
  token0: string;
  token1: string;
  // The pool's fee tier, a uint32.
  fee: number;
}

// DEX access for one chain family: token list, route candidates, read-only router quotes and swap messages.
export interface SwapRepository<TMessage = unknown> {
  // Includes the unregistered tokens of the configured wrapped pairs, which only wrap and unwrap.
  getTokens(network: Network, config: DexApiConfig): Promise<SwapToken[]>;
  // Raw balances of tokens the GRC20 registry does not know (the wrapped pairs' underlying tokens).
  getUnregisteredBalances(network: Network, address: string, tokens: Token[]): Promise<Record<string, string>>;
  // Candidates in preference order: the route API first, pool-derived paths as a fallback.
  findRouteCandidates(network: Network, config: DexApiConfig, request: SwapRouteRequest): Promise<SwapRouteCandidates>;
  // Executes DrySwapRoute on the router; rejects with the router's message when the route fails.
  drySwap(network: Network, config: DexApiConfig, request: DrySwapRequest): Promise<{ amountIn: string; amountOut: string }>;
  getRouterFeeBps(network: Network, config: DexApiConfig): Promise<number>;
  // Null when the input has no curated approve route or the curated list is unavailable.
  getApproveRoute(network: Network, input: Token): Promise<SwapApproveRoute | null>;
  // Read from the node for an unstaked position; rejects on a failed read and on any answer that is not exactly that.
  getLiquidityPosition(network: Network, positionId: string): Promise<LiquidityPosition>;
  buildSwapMessages(request: SwapMessagesRequest): Promise<TMessage[]>;
  // One entry per message naming what it executes, ignoring the deadline.
  messageTargets(messages: TMessage[]): string[];
}
