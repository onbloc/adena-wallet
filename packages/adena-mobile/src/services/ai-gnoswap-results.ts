import { AiLookupCard } from '../domain/ai';
import { AiOrder, AiOrderFill, AiOrderKind, AiPool, AiPoolToken, AiPosition, AiPositionReward, AiRewardUsd } from '../domain/ai-lookups';
import { decimal, integer, isRecord, Json, list, text, units } from './ai-json';

// GnoSwap's order and liquidity lookups. Their tokens are paths only, so nothing here formats an amount; a result that
// does not fit these shapes is not drawn.
const MAX_ORDERS = 50;
const MAX_FILLS = 50;
const MAX_POSITIONS = 100;
const MAX_POOLS = 100;
const MAX_REWARDS = 500;

const ID = /^\d{1,128}$/;
const STATUS = /^[A-Z_]{1,32}$/;

const flag = (value: unknown): boolean | undefined => (typeof value === 'boolean' ? value : undefined);

const addressOf = (value: unknown, fallback: string): string => text(value, 64) || fallback;

const totalOf = (data: Json, shown: number): number => {
  const total = isRecord(data.page_info) ? integer(data.page_info.total_items) : undefined;

  return Math.max(total ?? shown, shown);
};

const toOrder = (item: unknown): AiOrder | undefined => {
  if (!isRecord(item)) {
    return undefined;
  }

  const orderId = text(item.order_id, 128);
  const packagePath = text(item.package_path);
  const status = text(item.status, 32);

  if (!orderId || !ID.test(orderId) || !packagePath || !status || !STATUS.test(status)) {
    return undefined;
  }

  const base = { orderId, packagePath, status, createdAt: integer(item.created_at) };

  if (item.kind === 'limit') {
    const [tokenIn, tokenOut] = [text(item.token_in), text(item.token_out)];
    const [makingAmount, takingAmount, filledInput, remainingInput] = [units(item.making_amount), units(item.taking_amount), units(item.filled_input), units(item.remaining_input)];

    return tokenIn && tokenOut && makingAmount !== undefined && takingAmount !== undefined && filledInput !== undefined && remainingInput !== undefined
      ? { kind: 'limit', ...base, tokenIn, tokenOut, makingAmount, takingAmount, filledInput, remainingInput, userOutput: units(item.user_output), expiresAt: integer(item.expires_at) }
      : undefined;
  }

  if (item.kind === 'dca') {
    const [tokenIn, tokenOut] = [text(item.input_token), text(item.output_token)];
    const [interval, executionCount, executedCount] = [integer(item.interval), integer(item.execution_count), integer(item.executed_count)];
    const [amountPerExecution, soldAmount, purchasedAmount, claimableAmount] = [units(item.amount_per_execution), units(item.sold_amount), units(item.purchased_amount), units(item.claimable_amount)];

    return tokenIn && tokenOut && interval !== undefined && executionCount !== undefined && executedCount !== undefined
      && amountPerExecution !== undefined && soldAmount !== undefined && purchasedAmount !== undefined && claimableAmount !== undefined
      ? {
          kind: 'dca',
          ...base,
          tokenIn,
          tokenOut,
          interval,
          amountPerExecution,
          executionCount,
          executedCount,
          soldAmount,
          purchasedAmount,
          claimableAmount,
          nextExecutionAt: integer(item.next_execution_at),
          returnRate: decimal(item.return_rate),
        }
      : undefined;
  }

  return undefined;
};

const toOrders = (data: Json, account: string): AiLookupCard | null => {
  const orders = list(data.items, MAX_ORDERS).map(toOrder).filter((order): order is AiOrder => order !== undefined);
  const kind: AiOrderKind | undefined = data.kind === 'limit' || data.kind === 'dca' ? data.kind : undefined;

  return kind && (data.status === 'active' || data.status === 'past') && orders.length > 0 && orders.every(order => order.kind === kind)
    ? { type: 'orders', address: addressOf(data.address, account), orderKind: kind, status: data.status, orders, total: totalOf(data, orders.length) }
    : null;
};

const toOrderDetail = (data: Json): AiLookupCard | null => {
  const order = toOrder(data);

  return order ? { type: 'order', order } : null;
};

const toFills = (data: Json): AiLookupCard | null => {
  const orderId = text(data.order_id, 128);
  const packagePath = text(data.package_path);
  const fills = list(data.items, MAX_FILLS).flatMap((item): AiOrderFill[] => {
    const txHash = isRecord(item) ? text(item.tx_hash, 128) : undefined;
    const amountIn = isRecord(item) ? units(item.amount_in) : undefined;
    const userOutput = isRecord(item) ? units(item.user_output) : undefined;

    return isRecord(item) && txHash && amountIn !== undefined && userOutput !== undefined ? [{ txHash, amountIn, userOutput, blockTime: integer(item.block_time) }] : [];
  });

  return orderId && ID.test(orderId) && packagePath && fills.length > 0 ? { type: 'order-fills', orderId, packagePath, fills, total: totalOf(data, fills.length) } : null;
};

const toReferencePrice = (data: Json): AiLookupCard | null => {
  const [tokenIn, tokenOut] = [text(data.token_in), text(data.token_out)];
  const price = isRecord(data.price) ? data.price : undefined;
  const outputPerInput = price && typeof price.output_per_input === 'string' && /^\d{1,100}(\.\d{1,100})?$/.test(price.output_per_input) ? price.output_per_input : undefined;

  return tokenIn && tokenOut && price && outputPerInput && (data.kind === 'limit' || data.kind === 'dca')
    ? { type: 'reference-price', orderKind: data.kind, tokenIn, tokenOut, price: { outputPerInput, poolPath: text(price.pool_path), updatedAt: integer(price.updated_block_time) } }
    : null;
};

// "tokenA:tokenB:fee", the pool's tokens in canonical order.
const splitPool = (poolPath: string | undefined): { tokenA: string; tokenB: string; fee: number } | undefined => {
  const [tokenA, tokenB, fee, ...rest] = poolPath?.split(':') ?? [];

  return tokenA && tokenB && fee && rest.length === 0 && /^\d{1,9}$/.test(fee) ? { tokenA, tokenB, fee: Number(fee) } : undefined;
};

const toPosition = (item: unknown): AiPosition | undefined => {
  if (!isRecord(item)) {
    return undefined;
  }

  const id = text(item.lp_token_id, 128);
  const poolPath = text(item.pool_path, 1100);
  const pool = splitPool(poolPath);
  const [tickLower, tickUpper] = [integer(item.tick_lower, true), integer(item.tick_upper, true)];
  const [closed, staked] = [flag(item.closed), flag(item.staked)];

  if (!id || !ID.test(id) || !poolPath || !pool || tickLower === undefined || tickUpper === undefined || closed === undefined || staked === undefined) {
    return undefined;
  }

  return {
    id,
    poolPath,
    ...pool,
    balanceA: units(item.token_a_balance),
    balanceB: units(item.token_b_balance),
    usdValue: decimal(item.usd_value),
    stakedUsd: decimal(item.staked_usd),
    unclaimedFeeA: units(item.unclaimed_fee_a_amount),
    unclaimedFeeB: units(item.unclaimed_fee_b_amount),
    unclaimedFeeUsdA: decimal(item.unclaimed_fee_a_usd),
    unclaimedFeeUsdB: decimal(item.unclaimed_fee_b_usd),
    apr: decimal(item.apr),
    tickLower,
    tickUpper,
    closed,
    staked,
  };
};

const toPositions = (data: Json, account: string): AiLookupCard | null => {
  const positions = list(data.positions, MAX_POSITIONS).map(toPosition).filter((position): position is AiPosition => position !== undefined);
  const total = integer(data.total_count);

  return positions.length > 0 ? { type: 'positions', address: addressOf(data.address, account), positions, total: Math.max(total ?? 0, positions.length) } : null;
};

const toPositionDetail = (data: Json, account: string): AiLookupCard | null => {
  const position = toPosition(data.position);
  const rewards = Array.isArray(data.rewards)
    ? list(data.rewards, MAX_REWARDS).flatMap((item): AiPositionReward[] => {
        const tokenPath = isRecord(item) ? text(item.reward_token_path) : undefined;
        const claimable = isRecord(item) ? units(item.claimable_reward_token_amount) : undefined;

        return tokenPath && claimable !== undefined ? [{ tokenPath, claimable }] : [];
      })
    : undefined;

  return position ? { type: 'position', address: addressOf(data.address, account), position, rewards } : null;
};

const toRewardUsd = (value: unknown): AiRewardUsd | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }

  const [swapFee, internalReward, externalReward, total] = [decimal(value.swap_fee), decimal(value.internal_reward), decimal(value.external_reward), decimal(value.total)];

  return swapFee !== undefined && internalReward !== undefined && externalReward !== undefined && total !== undefined ? { swapFee, internalReward, externalReward, total } : undefined;
};

const toRewardSummary = (data: Json, account: string): AiLookupCard | null => {
  const totals = isRecord(data.total_usd) ? data.total_usd : undefined;
  const [claimed, claimable] = [toRewardUsd(totals?.claimed), toRewardUsd(totals?.claimable)];

  return claimed && claimable
    ? {
        type: 'reward-summary',
        address: addressOf(data.address, account),
        poolPath: text(data.pool_path, 1100),
        positionId: text(data.position_id, 128),
        summary: {
          claimed,
          claimable,
          swapFeePositions: list(data.positions_with_swap_fee, 10_000).length,
          stakingPositions: list(data.positions_with_staking_reward, 10_000).length,
        },
      }
    : null;
};

const toPoolToken = (value: unknown): AiPoolToken | undefined => {
  const path = isRecord(value) ? text(value.path) : undefined;
  const symbol = isRecord(value) ? text(value.symbol, 64) : undefined;
  const decimals = isRecord(value) ? integer(value.decimals) : undefined;

  return path && symbol && decimals !== undefined && decimals <= 255 ? { path, symbol, decimals } : undefined;
};

const toPool = (item: unknown): AiPool | undefined => {
  if (!isRecord(item)) {
    return undefined;
  }

  const [tokenA, tokenB] = [toPoolToken(item.token_a), toPoolToken(item.token_b)];
  const poolPath = text(item.pool_path, 1100);
  const feePercent = decimal(item.fee_percent);

  return tokenA && tokenB && poolPath && feePercent !== undefined
    ? {
        poolPath,
        tokenA,
        tokenB,
        feePercent,
        tvl: decimal(item.tvl),
        volume24h: decimal(item.volume_24h),
        feeUsd24h: decimal(item.fee_usd_24h),
        totalApr: decimal(item.total_apr),
        stakingApr: decimal(item.staking_apr),
        incentivized: item.incentivized === true,
        currentTick: integer(item.current_tick, true),
      }
    : undefined;
};

const toPools = (data: Json): AiLookupCard | null => {
  const pools = list(data.pools, MAX_POOLS).map(toPool).filter((pool): pool is AiPool => pool !== undefined);
  const [tokenA, tokenB] = [text(data.token_a), text(data.token_b)];

  return tokenA && tokenB && pools.length > 0 ? { type: 'pools', tokenA, tokenB, pools } : null;
};

export const GNOSWAP_DRAWERS: Readonly<Record<string, (data: Json, account: string) => AiLookupCard | null>> = {
  list_account_orders: toOrders,
  get_order: toOrderDetail,
  list_limit_order_fills: toFills,
  get_order_reference_price: toReferencePrice,
  list_account_positions: toPositions,
  get_position: toPositionDetail,
  get_account_position_reward_summary: toRewardSummary,
  list_pools: toPools,
};
