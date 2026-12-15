import {
  changeTrend,
  formatBalanceChange,
  formatChangeRate,
  formatCompactUSD,
  formatTokenChange,
  formatTokenPriceUSD,
  formatUSD,
  Trend,
} from '../../../src/utils/price';

describe('formatUSD', () => {
  it('formats with two decimals rounded down', () => {
    expect(formatUSD(1234.567)).toBe('$1,234.56');
    expect(formatUSD(0)).toBe('$0.00');
    expect(formatUSD(0.01)).toBe('$0.01');
  });

  it('floors tiny positive values', () => {
    expect(formatUSD(0.0099)).toBe('<$0.01');
    expect(formatUSD(Number.MIN_VALUE)).toBe('<$0.01');
  });

  it('drops the sign of negative values', () => {
    expect(formatUSD(-5.678)).toBe('$5.67');
  });

  it('returns - for non-finite values', () => {
    expect(formatUSD(NaN)).toBe('-');
    expect(formatUSD(Infinity)).toBe('-');
  });

  it('handles huge values', () => {
    expect(formatUSD(1e15)).toBe('$1,000,000,000,000,000.00');
  });
});

describe('formatBalanceChange', () => {
  it('leads with a direction triangle and keeps the figures unsigned', () => {
    expect(formatBalanceChange(52.279, 2.6)).toBe('▲ $52.27 (2.60%)');
    expect(formatBalanceChange(-9.555, -2.429)).toBe('▼ $9.55 (2.42%)');
  });

  it('drops the triangle for a flat change and floors tiny amounts', () => {
    expect(formatBalanceChange(0, 0)).toBe('$0.00 (0.00%)');
    expect(formatBalanceChange(0.001, 0.004)).toBe('<$0.01 (0.00%)');
  });
});

describe('formatChangeRate', () => {
  it('formats signed percentages', () => {
    expect(formatChangeRate(3.999)).toBe('+3.99%');
    expect(formatChangeRate(-3.999)).toBe('-3.99%');
    expect(formatChangeRate(0.01)).toBe('+0.01%');
  });

  it('shows tiny rates as 0.00%', () => {
    expect(formatChangeRate(0)).toBe('0.00%');
    expect(formatChangeRate(-0.009)).toBe('0.00%');
  });

  it('returns - for non-finite rates', () => {
    expect(formatChangeRate(NaN)).toBe('-');
  });
});

describe('formatTokenChange', () => {
  it('leads with a direction triangle and an unsigned rate', () => {
    expect(formatTokenChange(0.839)).toBe('▲ 0.83%');
    expect(formatTokenChange(-1.931)).toBe('▼ 1.93%');
    expect(formatTokenChange(12)).toBe('▲ 12.00%');
  });

  it('shows flat and tiny rates as 0.00% without a triangle', () => {
    expect(formatTokenChange(0)).toBe('0.00%');
    expect(formatTokenChange(0.009)).toBe('0.00%');
    expect(formatTokenChange(-0.009)).toBe('0.00%');
  });

  it('returns - for non-finite rates', () => {
    expect(formatTokenChange(NaN)).toBe('-');
    expect(formatTokenChange(-Infinity)).toBe('-');
  });
});

describe('formatCompactUSD', () => {
  it('abbreviates thousands, millions, billions and trillions, rounded down', () => {
    expect(formatCompactUSD(1_024_999_999)).toBe('$1.02B');
    expect(formatCompactUSD(481_689_000)).toBe('$481.68M');
    expect(formatCompactUSD(12_345)).toBe('$12.34K');
    expect(formatCompactUSD(3.2e12)).toBe('$3.20T');
  });

  it('keeps plain dollars below a thousand', () => {
    expect(formatCompactUSD(950.129)).toBe('$950.12');
    expect(formatCompactUSD(0)).toBe('$0.00');
  });

  it('returns - for non-finite values', () => {
    expect(formatCompactUSD(NaN)).toBe('-');
  });
});

describe('changeTrend', () => {
  it('maps the rate to a trend', () => {
    expect(changeTrend(1)).toBe(Trend.POSITIVE);
    expect(changeTrend(-1)).toBe(Trend.NEGATIVE);
    expect(changeTrend(0.009)).toBe(Trend.NEUTRAL);
    expect(changeTrend(-0.009)).toBe(Trend.NEUTRAL);
    expect(changeTrend(null)).toBe(Trend.NEUTRAL);
    expect(changeTrend(undefined)).toBe(Trend.NEUTRAL);
  });

  it.todo('NaN rate should be NEUTRAL (currently NEGATIVE)');
});

describe('formatTokenPriceUSD', () => {
  it('uses two decimals at or above one dollar', () => {
    expect(formatTokenPriceUSD(1)).toBe('$1.00');
    expect(formatTokenPriceUSD(1234.567)).toBe('$1,234.56');
  });

  it('keeps four significant digits below one dollar', () => {
    expect(formatTokenPriceUSD(0.0508999)).toBe('$0.05089');
    expect(formatTokenPriceUSD(0.99999)).toBe('$0.9999');
    expect(formatTokenPriceUSD(0)).toBe('$0');
  });

  it('returns - for non-finite values', () => {
    expect(formatTokenPriceUSD(NaN)).toBe('-');
    expect(formatTokenPriceUSD(Infinity)).toBe('-');
  });
});
