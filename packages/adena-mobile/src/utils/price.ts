import { BigNumber } from './big-number';

const MIN_DISPLAYABLE_USD = 0.01;
const MIN_DISPLAYABLE_RATE = 0.01;

// USD formatting rules shared with the extension (2 decimals, rounded down, tiny values floored).
export const formatUSD = (value: number): string => {
  const parsed = new BigNumber(value);

  if (!parsed.isFinite()) {
    return '-';
  }

  if (parsed.isGreaterThan(0) && parsed.isLessThan(MIN_DISPLAYABLE_USD)) {
    return `<$${MIN_DISPLAYABLE_USD.toFixed(2)}`;
  }

  return `$${parsed.abs().toFormat(2, BigNumber.ROUND_DOWN)}`;
};

export const formatChangeRate = (rate: number): string => {
  const parsed = new BigNumber(rate);

  if (!parsed.isFinite()) {
    return '-';
  }

  if (parsed.abs().isLessThan(MIN_DISPLAYABLE_RATE)) {
    return '0.00%';
  }

  return `${parsed.isNegative() ? '-' : '+'}${parsed.abs().toFormat(2, BigNumber.ROUND_DOWN)}%`;
};

export const Trend = {
  POSITIVE: 'positive',
  NEGATIVE: 'negative',
  NEUTRAL: 'neutral',
} as const;

export type Trend = (typeof Trend)[keyof typeof Trend];

export const changeTrend = (rate: number | null | undefined): Trend =>
  rate === null || rate === undefined || Math.abs(rate) < MIN_DISPLAYABLE_RATE ? Trend.NEUTRAL : rate > 0 ? Trend.POSITIVE : Trend.NEGATIVE;

// "▲ $52.27 (2.60%)": the triangle carries the direction, so the figures stay unsigned; flat changes get no glyph.
export const formatBalanceChange = (amountUsd: number, rate: number): string => {
  const trend = changeTrend(rate);
  const glyph = trend === Trend.POSITIVE ? '▲ ' : trend === Trend.NEGATIVE ? '▼ ' : '';

  return `${glyph}${formatUSD(Math.abs(amountUsd))} (${new BigNumber(Math.abs(rate)).toFormat(2, BigNumber.ROUND_DOWN)}%)`;
};

// Keeps significant digits for sub-dollar prices (e.g. $0.05089).
export const formatTokenPriceUSD = (value: number): string => {
  if (!Number.isFinite(value)) {
    return '-';
  }

  if (value >= 1) {
    return `$${new BigNumber(value).toFormat(2, BigNumber.ROUND_DOWN)}`;
  }

  return `$${new BigNumber(value).precision(4, BigNumber.ROUND_DOWN).toFixed()}`;
};
