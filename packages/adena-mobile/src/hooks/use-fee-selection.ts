import { useCallback, useMemo, useState } from 'react';

import { FeeOptionView, FeeSelectorProps } from '../components/molecules';
import {
  ComputedFee,
  computeFee,
  DEFAULT_FEE_SELECTION,
  FeeEstimate,
  FeeTier,
  fitsTransaction,
  INVALID_GAS_MULTIPLIER_MESSAGE,
  OVERSIZED_GAS_MULTIPLIER_MESSAGE,
  parseGasMultiplier,
} from '../domain/fee';
import { Network } from '../domain/network';
import { formatTokenAmount } from '../utils/amount';

const TIER_LABEL: Record<FeeTier, string> = { SLOW: 'Slow', AVERAGE: 'Average', FAST: 'Fast', CUSTOM: 'Custom' };
const TIERS: FeeTier[] = Object.values(FeeTier);

// Tier selection over one simulation; switching tiers never re-simulates.
export interface UseFeeSelectionReturn {
  // Null without an estimate, or while Custom holds an unusable multiplier.
  fee: ComputedFee | null;
  selectorProps: FeeSelectorProps;
  // Back to the default tier, or to `next` when given.
  reset: (next?: FeeTier) => void;
}

export const useFeeSelection = (estimate: FeeEstimate | null, network: Network): UseFeeSelectionReturn => {
  const [tier, setTier] = useState<FeeTier>(DEFAULT_FEE_SELECTION.tier);
  const [customAdjustment, setCustomAdjustment] = useState('1.5');

  const multiplier = parseGasMultiplier(customAdjustment);
  const native = network.feeToken;
  // Null when the tier cannot be priced: an unusable draft must not fall back to another multiplier.
  const feeFor = useCallback((value: FeeTier): ComputedFee | null => {
    const adjustment = value === FeeTier.CUSTOM ? multiplier : 1;

    const computed = estimate && adjustment !== null ? computeFee(estimate, { tier: value, adjustment }) : null;

    // Only a typed multiplier can push a fee past what a transaction carries.
    return computed && (value !== FeeTier.CUSTOM || fitsTransaction(computed)) ? computed : null;
  }, [estimate, multiplier]);

  const fee: ComputedFee | null = useMemo(() => feeFor(tier), [feeFor, tier]);

  const customError = (): string | undefined => {
    if (tier !== FeeTier.CUSTOM) {
      return undefined;
    }

    if (multiplier === null) {
      return INVALID_GAS_MULTIPLIER_MESSAGE;
    }

    return estimate && !fee ? OVERSIZED_GAS_MULTIPLIER_MESSAGE : undefined;
  };

  const options: FeeOptionView[] = estimate
    ? TIERS.map((value) => {
        const amount = feeFor(value)?.gasFee.replace(estimate.denom, '');
        const feeLabel = amount === undefined ? '—' : `${formatTokenAmount(amount, native.decimals)} ${native.symbol}`;

        return { tier: value, label: TIER_LABEL[value], feeLabel };
      })
    : [];

  const selectorProps: FeeSelectorProps = {
    options,
    selected: tier,
    onSelect: setTier,
    customAdjustment,
    onChangeCustomAdjustment: setCustomAdjustment,
    customError: customError(),
    tooLow: Boolean(fee?.tooLow),
  };

  return { fee, selectorProps, reset: (next: FeeTier = DEFAULT_FEE_SELECTION.tier): void => setTier(next) };
};
