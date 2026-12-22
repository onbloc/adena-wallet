import { parseCoin } from '../utils/amount';
import { BigNumber } from '../utils/big-number';
import { TransactionFee } from './transaction';

export const FeeTier = {
  SLOW: 'SLOW',
  AVERAGE: 'AVERAGE',
  FAST: 'FAST',
  CUSTOM: 'CUSTOM',
} as const;

export type FeeTier = (typeof FeeTier)[keyof typeof FeeTier];

export const FeeRateTarget = {
  GAS: 'gas',
  PRICE: 'price',
} as const;

export type FeeRateTarget = (typeof FeeRateTarget)[keyof typeof FeeRateTarget];

// Single simulation result; every tier is derived from it without re-simulating.
export interface FeePolicy {
  // Multiplier applied to gasUsed before tiers (Cosmos 1.3, Gno 1).
  gasMargin: number;
  tierRates: Record<Exclude<FeeTier, typeof FeeTier.CUSTOM>, number>;
  // Gno scales the gas budget per tier; Cosmos scales the gas price.
  rateTarget: FeeRateTarget;
}

export interface FeeEstimate {
  gasUsed: string;
  // Net storage deposit (locked minus released) in the fee token's smallest unit; Gno only.
  storageDeposit?: string;
  // Set when the deposit could not be measured (no simulation was allowed); `storageDeposit` is then absent, not zero.
  storageDepositUnknown?: boolean;
  // Largest gas budget a single tx may carry (Gno Block.MaxGas); absent when unbounded or unreadable.
  maxGasWanted?: string;
  // Price per gas unit in the smallest unit of `denom`, as a decimal string.
  gasPrice: string;
  denom: string;
  policy: FeePolicy;
}

export interface FeeSelection {
  tier: FeeTier;
  // Extra multiplier applied on top of the tier rate (the extension's "gas adjustment").
  adjustment: number;
}

// Extension parity: Gno tiers scale gas (1.0 / 1.1 / 1.2), Cosmos tiers scale price (1.0 / 1.2 / 1.5) after a 1.3 gas margin.
export const GNO_FEE_POLICY: FeePolicy = { gasMargin: 1, tierRates: { SLOW: 1, AVERAGE: 1.1, FAST: 1.2 }, rateTarget: FeeRateTarget.GAS };
export const COSMOS_FEE_POLICY: FeePolicy = { gasMargin: 1.3, tierRates: { SLOW: 1, AVERAGE: 1.2, FAST: 1.5 }, rateTarget: FeeRateTarget.PRICE };

// How a storage deposit travels from an estimate to the review and the funds check (dApp approvals included).
export type StorageDepositEstimate = Pick<FeeEstimate, 'storageDeposit' | 'storageDepositUnknown'>;

// The deposit to reserve in balance checks: null when it was not measured, so it is never taken as a confirmed zero.
export const storageDepositOf = (estimate: StorageDepositEstimate): string | null =>
  estimate.storageDepositUnknown ? null : estimate.storageDeposit ?? '0';

export const DEFAULT_FEE_SELECTION: FeeSelection = { tier: FeeTier.AVERAGE, adjustment: 1 };

export const INVALID_GAS_MULTIPLIER_MESSAGE = 'Enter a multiplier greater than 0';

const isMultiplier = (value: number): boolean => Number.isFinite(value) && value > 0;

// The typed custom multiplier, or null when it is not a positive number. Comma-decimal locales type "1,5".
export const parseGasMultiplier = (text: string): number | null => {
  const normalized = text.trim().replace(',', '.');
  const value = /^(\d+(\.\d*)?|\.\d+)$/.test(normalized) ? Number(normalized) : NaN;

  return isMultiplier(value) ? value : null;
};

export interface ComputedFee extends TransactionFee {
  // True when the budget is below the simulated usage and the tx would run out of gas.
  tooLow: boolean;
}

export const OVERSIZED_GAS_MULTIPLIER_MESSAGE = 'Multiplier is too large';

// tm2 carries gas_wanted and coin amounts as int64.
const MAX_INT64 = '9223372036854775807';

export const fitsTransaction = ({ gasWanted, gasFee }: TransactionFee): boolean =>
  [gasWanted, parseCoin(gasFee)?.amount].every(value => value !== undefined && new BigNumber(value).isLessThanOrEqualTo(MAX_INT64));

export const computeFee = (estimate: FeeEstimate, selection: FeeSelection): ComputedFee => {
  const { policy } = estimate;
  const tierRate = selection.tier === FeeTier.CUSTOM ? 1 : policy.tierRates[selection.tier];

  if (!isMultiplier(selection.adjustment)) {
    throw new Error(INVALID_GAS_MULTIPLIER_MESSAGE);
  }

  const rate = tierRate * selection.adjustment;
  const baseGas = new BigNumber(estimate.gasUsed).multipliedBy(policy.gasMargin);
  const budget = policy.rateTarget === FeeRateTarget.GAS
    ? baseGas.multipliedBy(rate).integerValue(BigNumber.ROUND_DOWN)
    : baseGas.integerValue(BigNumber.ROUND_CEIL);
  // The node rejects any tx whose gas_wanted exceeds the block limit.
  const gasWanted = estimate.maxGasWanted ? BigNumber.min(budget, estimate.maxGasWanted) : budget;
  const price = new BigNumber(estimate.gasPrice).multipliedBy(policy.rateTarget === FeeRateTarget.PRICE ? rate : 1);
  const fee = gasWanted.multipliedBy(price).integerValue(BigNumber.ROUND_UP);

  return {
    gasWanted: gasWanted.toFixed(0),
    gasFee: `${fee.toFixed(0)}${estimate.denom}`,
    tooLow: gasWanted.isLessThan(estimate.gasUsed),
  };
};

// The tier the static review fee uses: Average, or Slow when only Slow is affordable and the policy keeps the gas
// margin on Slow (Cosmos scales the price). Gno's Slow has no gas margin, so Gno always stays on Average.
export const pickFeeTier = async (estimate: FeeEstimate, canAfford: (fee: ComputedFee) => Promise<boolean>): Promise<FeeTier> => {
  const fallback = DEFAULT_FEE_SELECTION.tier;

  if (estimate.policy.rateTarget !== FeeRateTarget.PRICE || await canAfford(computeFee(estimate, DEFAULT_FEE_SELECTION))) {
    return fallback;
  }

  return await canAfford(computeFee(estimate, { tier: FeeTier.SLOW, adjustment: 1 })) ? FeeTier.SLOW : fallback;
};
