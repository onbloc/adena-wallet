import { ChatAssetOwner, ChatLookupItemView, ChatLookupView } from '../components/view-models';
import { AiLookupCard } from '../domain/ai';
import { AiDcaOrder, AiLimitOrder, AiOrder, AiOrderFill, AiPool, AiPosition, AiPositionReward, AiRewardUsd } from '../domain/ai-lookups';
import { Token } from '../domain/token';
import { StatusTone } from '../theme';
import { BigNumber } from '../utils/big-number';
import { formatUSD } from '../utils/price';
import { findActivityToken, formatActivityAmount, formatShortDateTime } from './activity.presenter';
import { formatSwapAmount } from './swap.presenter';

// Cards stay compact: a long list shows its first entries and says how many more the lookup found.
const MAX_SHOWN = 10;
const MAX_SHOWN_REWARDS = 5;

export interface LookupContext {
  // The wallet's tokens, then the swap list's: what the lookups' token paths resolve against.
  tokens: Token[];
  owner: (address: string) => ChatAssetOwner;
  // Every order a lookup returned, so a fill list finds the tokens of its order.
  orders: AiOrder[];
}

const STATUSES: Readonly<Record<string, { label: string; tone: StatusTone }>> = {
  OPEN: { label: 'Open', tone: 'success' },
  ACTIVE: { label: 'Active', tone: 'success' },
  PARTIALLY_FILLED: { label: 'Partially filled', tone: 'info' },
  COMPLETED: { label: 'Completed', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  EXPIRED: { label: 'Expired', tone: 'warning' },
};

const shortPath = (path: string): string => path.split('/').pop() ?? path;

const tokenView = (path: string, tokens: Token[]): ChatLookupItemView['tokens'][number] => {
  const token = findActivityToken(path, tokens);

  return { key: path, symbol: token?.symbol ?? shortPath(path), localIcon: token?.localIcon, imageUrl: token?.imageUrl };
};

// A token the wallet cannot resolve keeps its raw amount, marked as raw.
const amount = (raw: string, path: string, tokens: Token[]): string => formatActivityAmount({ value: raw, denom: path }, tokens);

const isZero = (raw?: string): boolean => raw === undefined || raw.replace(/^0+/, '') === '';

const date = (seconds?: number): string | undefined => {
  if (seconds === undefined) {
    return undefined;
  }

  const timestamp = new Date(seconds * 1000);

  return Number.isNaN(timestamp.getTime()) ? undefined : formatShortDateTime(timestamp.toISOString());
};

const usd = (value?: string): string | undefined => (value === undefined ? undefined : formatUSD(Number(value)));

// GnoSwap does not document the scale of its APR and return figures, so they are shown as reported, never as a percent.
const reported = (value?: string): string | undefined => {
  const number = new BigNumber(value ?? '');

  if (!number.isFinite()) {
    return undefined;
  }

  const rounded = number.decimalPlaces(4, BigNumber.ROUND_DOWN);

  return rounded.isZero() && !number.isZero() ? (number.isNegative() ? '>-0.0001' : '<0.0001') : rounded.toFormat();
};

const INTERVAL_UNITS: [number, string][] = [[86_400, 'day'], [3600, 'hour'], [60, 'minute']];

const interval = (seconds: number): string => {
  const [size, name] = INTERVAL_UNITS.find(([unitSize]) => seconds > 0 && seconds % unitSize === 0) ?? [1, 'second'];
  const count = seconds / size;

  return count === 1 ? `Every ${name}` : `Every ${count} ${name}s`;
};

const ratio = (part: string, whole: string): number | undefined => {
  const value = new BigNumber(part).div(whole);

  return value.isFinite() ? Math.min(1, Math.max(0, Number(value.toFixed(4)))) : undefined;
};

const percent = (progress?: number): string | undefined => (progress === undefined ? undefined : `${Math.floor(progress * 100)}%`);

// Fee tier in millionths as a percent: 3000 is 0.3%.
const feeTier = (fee: number): string => `${new BigNumber(fee).div(10_000).toFixed()}%`;

const poolFee = (poolPath?: string): string | undefined => {
  const fee = Number(poolPath?.split(':')[2]);

  return Number.isFinite(fee) ? feeTier(fee) : undefined;
};

const rows = (...entries: [string, string | undefined][]): ChatLookupItemView['rows'] =>
  entries.flatMap(([label, value]) => (value === undefined ? [] : [{ label, value }]));

const limitOrderItem = (order: AiLimitOrder, { tokens }: LookupContext): ChatLookupItemView => {
  const [input, output] = [findActivityToken(order.tokenIn, tokens), findActivityToken(order.tokenOut, tokens)];
  const progress = ratio(order.filledInput, order.makingAmount);
  // Whole output per whole input needs both tokens' decimals; without them no price is guessed.
  const price = input && output && !isZero(order.makingAmount)
    ? `1 ${input.symbol} = ${formatSwapAmount(new BigNumber(order.takingAmount).shiftedBy(-output.decimals).div(new BigNumber(order.makingAmount).shiftedBy(-input.decimals)))} ${output.symbol}`
    : undefined;
  const [inView, outView] = [tokenView(order.tokenIn, tokens), tokenView(order.tokenOut, tokens)];

  return {
    key: `${order.packagePath}:${order.orderId}`,
    tokens: [inView, outView],
    title: `${inView.symbol} → ${outView.symbol}`,
    subtitle: `Limit order #${order.orderId}`,
    badge: STATUSES[order.status] ?? { label: order.status, tone: 'neutral' },
    rows: rows(
      ['Sell', amount(order.makingAmount, order.tokenIn, tokens)],
      ['Receive at least', amount(order.takingAmount, order.tokenOut, tokens)],
      ['Limit price', price],
      ['Filled', percent(progress) && `${percent(progress)} (${amount(order.filledInput, order.tokenIn, tokens)})`],
      ['Received', isZero(order.userOutput) ? undefined : amount(order.userOutput!, order.tokenOut, tokens)],
      ['Expires', date(order.expiresAt)],
    ),
    progress,
  };
};

const dcaOrderItem = (order: AiDcaOrder, { tokens }: LookupContext): ChatLookupItemView => {
  const progress = order.executionCount > 0 ? Math.min(1, order.executedCount / order.executionCount) : undefined;
  const [inView, outView] = [tokenView(order.tokenIn, tokens), tokenView(order.tokenOut, tokens)];

  return {
    key: `${order.packagePath}:${order.orderId}`,
    tokens: [inView, outView],
    title: `${inView.symbol} → ${outView.symbol}`,
    subtitle: `DCA order #${order.orderId}`,
    badge: STATUSES[order.status] ?? { label: order.status, tone: 'neutral' },
    rows: rows(
      ['Each run', amount(order.amountPerExecution, order.tokenIn, tokens)],
      ['Schedule', interval(order.interval)],
      ['Runs', `${order.executedCount} of ${order.executionCount}`],
      ['Sold', amount(order.soldAmount, order.tokenIn, tokens)],
      ['Bought', amount(order.purchasedAmount, order.tokenOut, tokens)],
      ['Claimable', isZero(order.claimableAmount) ? undefined : amount(order.claimableAmount, order.tokenOut, tokens)],
      ['Next run', order.status === 'ACTIVE' ? date(order.nextExecutionAt) : undefined],
      ['Return (reported)', reported(order.returnRate)],
    ),
    progress,
  };
};

const orderItem = (order: AiOrder, context: LookupContext): ChatLookupItemView => (order.kind === 'limit' ? limitOrderItem(order, context) : dcaOrderItem(order, context));

const orderKindName = (kind: AiOrder['kind']): string => (kind === 'limit' ? 'limit' : 'DCA');

const fillItem = (fill: AiOrderFill, order: AiOrder | undefined, tokens: Token[]): ChatLookupItemView => ({
  key: fill.txHash,
  tokens: order ? [tokenView(order.tokenIn, tokens), tokenView(order.tokenOut, tokens)] : [],
  title: date(fill.blockTime) ?? 'Fill',
  rows: rows(
    ['Sold', order ? amount(fill.amountIn, order.tokenIn, tokens) : `${fill.amountIn} (raw units)`],
    ['Received', order ? amount(fill.userOutput, order.tokenOut, tokens) : `${fill.userOutput} (raw units)`],
  ),
});

const positionItem = (position: AiPosition, tokens: Token[], rewards?: AiPositionReward[]): ChatLookupItemView => {
  const [a, b] = [tokenView(position.tokenA, tokens), tokenView(position.tokenB, tokens)];
  const fees = [
    position.unclaimedFeeA === undefined ? undefined : amount(position.unclaimedFeeA, position.tokenA, tokens),
    position.unclaimedFeeB === undefined ? undefined : amount(position.unclaimedFeeB, position.tokenB, tokens),
  ].filter((value): value is string => value !== undefined);
  const feesUsd = position.unclaimedFeeUsdA !== undefined && position.unclaimedFeeUsdB !== undefined
    ? usd(new BigNumber(position.unclaimedFeeUsdA).plus(position.unclaimedFeeUsdB).toFixed())
    : undefined;

  return {
    key: position.id,
    tokens: [a, b],
    title: `${a.symbol} / ${b.symbol}`,
    subtitle: `#${position.id} · ${feeTier(position.fee)} fee`,
    badge: position.closed ? { label: 'Closed', tone: 'neutral' } : position.staked ? { label: 'Staked', tone: 'success' } : { label: 'Open', tone: 'info' },
    rows: rows(
      ['Value', usd(position.usdValue)],
      ['Staked value', position.staked ? usd(position.stakedUsd) : undefined],
      ['Holds', position.balanceA !== undefined && position.balanceB !== undefined ? `${amount(position.balanceA, position.tokenA, tokens)} · ${amount(position.balanceB, position.tokenB, tokens)}` : undefined],
      ['Range', `Ticks ${position.tickLower} to ${position.tickUpper}`],
      ['Unclaimed fees', isZero(position.unclaimedFeeA) && isZero(position.unclaimedFeeB) ? undefined : [fees.join(' · '), feesUsd && `(${feesUsd})`].filter(Boolean).join(' ')],
      ['APR (reported)', reported(position.apr)],
      ...(rewards ?? []).filter(reward => !isZero(reward.claimable)).slice(0, MAX_SHOWN_REWARDS).map((reward): [string, string] => ['Claimable reward', amount(reward.claimable, reward.tokenPath, tokens)]),
    ),
  };
};

const poolItem = (pool: AiPool, tokens: Token[]): ChatLookupItemView => {
  const [a, b] = [pool.tokenA, pool.tokenB].map(({ path, symbol }) => ({ ...tokenView(path, tokens), symbol }));

  return {
    key: pool.poolPath,
    tokens: [a, b],
    title: `${a.symbol} / ${b.symbol}`,
    subtitle: `${new BigNumber(pool.feePercent).toFixed()}% fee`,
    badge: pool.incentivized ? { label: 'Incentivized', tone: 'success' } : undefined,
    rows: rows(
      ['TVL', usd(pool.tvl)],
      ['Volume (24h)', usd(pool.volume24h)],
      ['Fees (24h)', usd(pool.feeUsd24h)],
      ['APR (reported)', pool.totalApr === undefined ? undefined : [reported(pool.totalApr), pool.stakingApr === undefined ? undefined : `(staking ${reported(pool.stakingApr)})`].filter(Boolean).join(' ')],
      ['Current tick', pool.currentTick?.toString()],
    ),
  };
};

const rewardItem = (title: string, totals: AiRewardUsd, subtitle?: string): ChatLookupItemView => ({
  key: title,
  tokens: [],
  title,
  subtitle,
  rows: rows(['Total', usd(totals.total)], ['Swap fees', usd(totals.swapFee)], ['Staking (internal)', usd(totals.internalReward)], ['Staking (external)', usd(totals.externalReward)]),
});

const shown = <T>(entries: T[], total = entries.length): { entries: T[]; more: number } => ({ entries: entries.slice(0, MAX_SHOWN), more: Math.max(0, total - Math.min(entries.length, MAX_SHOWN)) });

export const toLookupView = (card: AiLookupCard, context: LookupContext): ChatLookupView => {
  const { tokens } = context;

  switch (card.type) {
    case 'orders': {
      const { entries, more } = shown(card.orders, card.total);

      return {
        title: `${card.status === 'active' ? 'Active' : 'Past'} ${orderKindName(card.orderKind)} orders`,
        owner: context.owner(card.address),
        items: entries.map(order => orderItem(order, context)),
        more,
      };
    }

    case 'order':
      return { title: `${card.order.kind === 'limit' ? 'Limit' : 'DCA'} order #${card.order.orderId}`, items: [{ ...orderItem(card.order, context), subtitle: undefined }], more: 0 };
    case 'order-fills': {
      const order = context.orders.find(known => known.orderId === card.orderId && known.packagePath === card.packagePath);
      const { entries, more } = shown(card.fills, card.total);

      return { title: `Fills of ${order ? orderKindName(order.kind) : 'limit'} order #${card.orderId}`, items: entries.map(fill => fillItem(fill, order, tokens)), more };
    }

    case 'reference-price': {
      const [input, output] = [tokenView(card.tokenIn, tokens), tokenView(card.tokenOut, tokens)];

      return {
        title: 'Reference price',
        items: [{
          key: `${card.tokenIn}:${card.tokenOut}`,
          tokens: [input, output],
          title: `${input.symbol} → ${output.symbol}`,
          subtitle: `For a ${orderKindName(card.orderKind)} order`,
          rows: rows(
            ['Price', `1 ${input.symbol} = ${formatSwapAmount(card.price.outputPerInput)} ${output.symbol}`],
            ['Pool fee', poolFee(card.price.poolPath)],
            ['Updated', date(card.price.updatedAt)],
          ),
        }],
        more: 0,
        notice: 'A market reference without fees, not a swap quote.',
      };
    }

    case 'positions': {
      const { entries, more } = shown(card.positions, card.total);

      return { title: 'Liquidity positions', owner: context.owner(card.address), items: entries.map(position => positionItem(position, tokens)), more };
    }

    case 'position':
      return { title: `Position #${card.position.id}`, owner: context.owner(card.address), items: [positionItem(card.position, tokens, card.rewards)], more: 0 };
    case 'reward-summary': {
      const { claimed, claimable, swapFeePositions, stakingPositions } = card.summary;

      return {
        title: card.positionId ? `Rewards of position #${card.positionId}` : card.poolPath ? 'Pool rewards' : 'Liquidity rewards',
        owner: context.owner(card.address),
        items: [
          rewardItem('Claimable', claimable, `${swapFeePositions} with swap fees · ${stakingPositions} with staking rewards`),
          rewardItem('Claimed', claimed),
        ],
        more: 0,
        notice: 'USD values are estimates. Claimable rewards may be incomplete.',
      };
    }

    case 'pools': {
      const { entries, more } = shown(card.pools);

      return { title: 'Pools', items: entries.map(pool => poolItem(pool, tokens)), more };
    }
  }
};

// Every order the lookups of a conversation returned, to resolve the tokens of a fill list.
export const lookupOrders = (cards: AiLookupCard[]): AiOrder[] => cards.flatMap(card => (card.type === 'orders' ? card.orders : card.type === 'order' ? [card.order] : []));

// The token paths a card is about; the ones the wallet cannot resolve are looked up elsewhere.
export const lookupTokenPaths = (card: AiLookupCard, orders: AiOrder[]): string[] => {
  switch (card.type) {
    case 'orders':
      return card.orders.flatMap(order => [order.tokenIn, order.tokenOut]);
    case 'order':
      return [card.order.tokenIn, card.order.tokenOut];
    case 'order-fills': {
      const order = orders.find(known => known.orderId === card.orderId && known.packagePath === card.packagePath);

      return order ? [order.tokenIn, order.tokenOut] : [];
    }

    case 'reference-price':
      return [card.tokenIn, card.tokenOut];
    case 'positions':
      return card.positions.flatMap(position => [position.tokenA, position.tokenB]);
    case 'position':
      return [card.position.tokenA, card.position.tokenB, ...(card.rewards ?? []).map(reward => reward.tokenPath)];
    case 'pools':
      return card.pools.flatMap(pool => [pool.tokenA.path, pool.tokenB.path]);
    case 'reward-summary':
      return [];
  }
};
