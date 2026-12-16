import { FeeEstimate } from '../domain/fee';
import { NativeToken } from '../domain/network';
import { compareAmount, formatTokenAmount } from '../utils/amount';

export const STORAGE_DEPOSIT_NOT_ESTIMATED = 'Not estimated';

// Storage deposit row value in the fee token: the amount when positive, a notice when it could not be estimated.
export const storageDepositLabel = (
  { storageDeposit, storageDepositUnknown }: Pick<FeeEstimate, 'storageDeposit' | 'storageDepositUnknown'>,
  feeToken: Pick<NativeToken, 'decimals' | 'symbol'>,
): string | undefined => {
  if (storageDepositUnknown) {
    return STORAGE_DEPOSIT_NOT_ESTIMATED;
  }

  return storageDeposit && compareAmount(storageDeposit, '0') > 0
    ? `${formatTokenAmount(storageDeposit, feeToken.decimals)} ${feeToken.symbol}`
    : undefined;
};
