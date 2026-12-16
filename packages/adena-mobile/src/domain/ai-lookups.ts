// What the assistant's GnoSwap lookups returned, checked field by field. Amounts are raw integers in the smallest unit of
// the token at the given path; the lookups carry no symbols or decimals, so the wallet resolves those itself.
// USD, APR and rate figures stay the decimal text the server sent.
export type AiOrderKind = 'limit' | 'dca';

export type AiOrderListStatus = 'active' | 'past';

interface AiOrderBase {
  orderId: string;
  // With the order id, the identity of an order: ids restart per deployment.
  packagePath: string;
  // Upper-case status code as the server names it, e.g. 'PARTIALLY_FILLED'.
  status: string;
  tokenIn: string;
  tokenOut: string;
  // Unix seconds.
  createdAt?: number;
}

export interface AiLimitOrder extends AiOrderBase {
  kind: 'limit';
  // Input offered and the minimum output wanted.
  makingAmount: string;
  takingAmount: string;
  filledInput: string;
  remainingInput: string;
  userOutput?: string;
  expiresAt?: number;
}

export interface AiDcaOrder extends AiOrderBase {
  kind: 'dca';
  // Seconds between runs.
  interval: number;
  amountPerExecution: string;
  executionCount: number;
  executedCount: number;
  soldAmount: string;
  purchasedAmount: string;
  claimableAmount: string;
  nextExecutionAt?: number;
  returnRate?: string;
}

export type AiOrder = AiLimitOrder | AiDcaOrder;

export interface AiOrderFill {
  txHash: string;
  // Raw units of the order's input and output token.
  amountIn: string;
  userOutput: string;
  blockTime?: number;
}

export interface AiPosition {
  id: string;
  poolPath: string;
  tokenA: string;
  tokenB: string;
  // Fee tier in millionths, e.g. 3000 for 0.3%.
  fee: number;
  balanceA?: string;
  balanceB?: string;
  usdValue?: string;
  stakedUsd?: string;
  unclaimedFeeA?: string;
  unclaimedFeeB?: string;
  unclaimedFeeUsdA?: string;
  unclaimedFeeUsdB?: string;
  apr?: string;
  tickLower: number;
  tickUpper: number;
  closed: boolean;
  staked: boolean;
}

export interface AiPositionReward {
  tokenPath: string;
  claimable: string;
}

export interface AiRewardUsd {
  swapFee: string;
  internalReward: string;
  externalReward: string;
  total: string;
}

export interface AiRewardSummary {
  claimed: AiRewardUsd;
  claimable: AiRewardUsd;
  swapFeePositions: number;
  stakingPositions: number;
}

export interface AiPoolToken {
  path: string;
  symbol: string;
  decimals: number;
}

export interface AiPool {
  poolPath: string;
  tokenA: AiPoolToken;
  tokenB: AiPoolToken;
  // e.g. '0.3'.
  feePercent: string;
  tvl?: string;
  volume24h?: string;
  feeUsd24h?: string;
  totalApr?: string;
  stakingApr?: string;
  incentivized: boolean;
  currentTick?: number;
}

export interface AiReferencePrice {
  // Whole output tokens per whole input token, fee free.
  outputPerInput: string;
  poolPath?: string;
  // Unix seconds.
  updatedAt?: number;
}
