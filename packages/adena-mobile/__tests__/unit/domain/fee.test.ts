import {
  computeFee,
  COSMOS_FEE_POLICY,
  DEFAULT_FEE_SELECTION,
  FeeEstimate,
  FeeRateTarget,
  FeeTier,
  GNO_FEE_POLICY,
  parseGasMultiplier,
  pickFeeTier,
} from '../../../src/domain/fee';

const gno = (overrides: Partial<FeeEstimate> = {}): FeeEstimate => ({ gasUsed: '100000', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY, ...overrides });
const cosmos = (overrides: Partial<FeeEstimate> = {}): FeeEstimate => ({ gasUsed: '100000', gasPrice: '0.025', denom: 'uphoton', policy: COSMOS_FEE_POLICY, ...overrides });

describe('policies', () => {
  it('match the extension', () => {
    expect(GNO_FEE_POLICY).toEqual({ gasMargin: 1, tierRates: { SLOW: 1, AVERAGE: 1.1, FAST: 1.2 }, rateTarget: FeeRateTarget.GAS });
    expect(COSMOS_FEE_POLICY).toEqual({ gasMargin: 1.3, tierRates: { SLOW: 1, AVERAGE: 1.2, FAST: 1.5 }, rateTarget: FeeRateTarget.PRICE });
    expect(DEFAULT_FEE_SELECTION).toEqual({ tier: FeeTier.AVERAGE, adjustment: 1 });
  });
});

describe('computeFee (gno, scales gas)', () => {
  it.each([
    [FeeTier.SLOW, '100000', '100ugnot'],
    [FeeTier.AVERAGE, '110000', '110ugnot'],
    [FeeTier.FAST, '120000', '120ugnot'],
    [FeeTier.CUSTOM, '100000', '100ugnot'],
  ])('%s tier', (tier, gasWanted, gasFee) => {
    expect(computeFee(gno(), { tier, adjustment: 1 })).toEqual({ gasWanted, gasFee, tooLow: false });
  });

  it('applies the adjustment and rounds gas down, fee up', () => {
    expect(computeFee(gno({ gasUsed: '3' }), { tier: FeeTier.CUSTOM, adjustment: 1.5 })).toEqual({ gasWanted: '4', gasFee: '1ugnot', tooLow: false });
  });

  it('flags budgets below the simulated usage', () => {
    expect(computeFee(gno(), { tier: FeeTier.CUSTOM, adjustment: 0.5 }).tooLow).toBe(true);
  });

  it.each([0, -1, NaN, Infinity])('refuses to price the invalid adjustment %p', (adjustment) => {
    expect(() => computeFee(gno(), { tier: FeeTier.CUSTOM, adjustment })).toThrow('Enter a multiplier greater than 0');
  });

  it('handles zero gas and huge values', () => {
    expect(computeFee(gno({ gasUsed: '0' }), DEFAULT_FEE_SELECTION)).toEqual({ gasWanted: '0', gasFee: '0ugnot', tooLow: false });
    expect(computeFee(gno({ gasUsed: '1000000000000000000000', gasPrice: '1' }), { tier: FeeTier.SLOW, adjustment: 1 }).gasFee).toBe('1000000000000000000000ugnot');
  });
});

// A gas_wanted above Block.MaxGas is rejected by the node, whatever the tier.
describe('computeFee (block gas limit)', () => {
  it.each([
    [FeeTier.SLOW, 1],
    [FeeTier.AVERAGE, 1],
    [FeeTier.FAST, 1],
    [FeeTier.CUSTOM, 3],
  ])('caps the %s budget at the limit', (tier, adjustment) => {
    expect(computeFee(gno({ gasUsed: '40000000', maxGasWanted: '40000000' }), { tier, adjustment })).toEqual({ gasWanted: '40000000', gasFee: '40000ugnot', tooLow: false });
  });

  it('leaves budgets under the limit alone', () => {
    expect(computeFee(gno({ maxGasWanted: '40000000' }), DEFAULT_FEE_SELECTION)).toEqual({ gasWanted: '110000', gasFee: '110ugnot', tooLow: false });
  });

  it('still flags a capped budget below the simulated usage', () => {
    expect(computeFee(gno({ gasUsed: '40000001', maxGasWanted: '40000000' }), DEFAULT_FEE_SELECTION)).toMatchObject({ gasWanted: '40000000', tooLow: true });
  });
});

describe('computeFee (cosmos, scales price)', () => {
  it('applies the gas margin and tier price rate', () => {
    expect(computeFee(cosmos(), { tier: FeeTier.SLOW, adjustment: 1 })).toEqual({ gasWanted: '130000', gasFee: '3250uphoton', tooLow: false });
    expect(computeFee(cosmos(), { tier: FeeTier.FAST, adjustment: 1 })).toEqual({ gasWanted: '130000', gasFee: '4875uphoton', tooLow: false });
  });

  it('rounds the gas budget up', () => {
    expect(computeFee(cosmos({ gasUsed: '1' }), { tier: FeeTier.CUSTOM, adjustment: 2 })).toEqual({ gasWanted: '2', gasFee: '1uphoton', tooLow: false });
  });
});

describe('pickFeeTier', () => {
  const affordableUpTo = (limit: number) => jest.fn(async (fee: { gasFee: string }) => parseInt(fee.gasFee, 10) <= limit);

  it('keeps Average when it is affordable', async () => {
    const canAfford = affordableUpTo(Number.MAX_SAFE_INTEGER);

    await expect(pickFeeTier(cosmos(), canAfford)).resolves.toBe(FeeTier.AVERAGE);
    expect(canAfford).toHaveBeenCalledTimes(1);
  });

  it('falls back to Slow on Cosmos when only Slow is affordable, since Slow keeps the gas margin', async () => {
    const slow = parseInt(computeFee(cosmos(), { tier: FeeTier.SLOW, adjustment: 1 }).gasFee, 10);

    expect(computeFee(cosmos(), { tier: FeeTier.SLOW, adjustment: 1 }).gasWanted).toBe(computeFee(cosmos(), DEFAULT_FEE_SELECTION).gasWanted);
    await expect(pickFeeTier(cosmos(), affordableUpTo(slow))).resolves.toBe(FeeTier.SLOW);
  });

  it('keeps Average when neither tier is affordable, so Confirm reports the shortfall', async () => {
    await expect(pickFeeTier(cosmos(), affordableUpTo(0))).resolves.toBe(FeeTier.AVERAGE);
  });

  it('never picks Slow on Gno, whose Slow tier has no gas margin', async () => {
    const canAfford = affordableUpTo(0);

    await expect(pickFeeTier(gno(), canAfford)).resolves.toBe(FeeTier.AVERAGE);
    expect(canAfford).not.toHaveBeenCalled();
  });
});

describe('parseGasMultiplier', () => {
  it.each([['1.5', 1.5], ['1,5', 1.5], [' 2 ', 2], ['1.', 1], ['1,', 1], ['.5', 0.5], [',5', 0.5], ['10', 10], ['1,000', 1]])('reads %p as %p', (text, value) => {
    expect(parseGasMultiplier(text)).toBe(value);
  });

  it.each(['', ' ', 'abc', '0', '0,0', '-1', '.', '1,2,3', '1.2.3', '1e3', 'Infinity', 'NaN', '9'.repeat(400)])('rejects %p', (text) => {
    expect(parseGasMultiplier(text)).toBeNull();
  });
});
