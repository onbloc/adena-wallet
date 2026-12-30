import { isUnsignedAmount } from '../guards';
import { CardParser } from './parser';

/** Why no transaction was prepared. The network fee is not part of any amount. */
export interface InsufficientBalanceCard {
  kind: 'insufficient_balance';
  requiredUgnot: string;
  availableUgnot: string;
  shortfallUgnot: string;
}

export const parseInsufficientBalance: CardParser<InsufficientBalanceCard> = (artifact, { owner }) => {
  const { account, required_ugnot: required, available_ugnot: available, shortfall_ugnot: shortfall } = artifact;
  if (account !== owner || !isUnsignedAmount(required) || !isUnsignedAmount(available) || !isUnsignedAmount(shortfall)) {
    return null;
  }
  if (shortfall === '0' || BigInt(required) - BigInt(available) !== BigInt(shortfall)) return null;
  return {
    kind: 'insufficient_balance',
    requiredUgnot: required,
    availableUgnot: available,
    shortfallUgnot: shortfall,
  };
};
