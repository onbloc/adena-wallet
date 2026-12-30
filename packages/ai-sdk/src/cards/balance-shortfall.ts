import { isUnsignedAmount } from '../guards';
import { DisplayToken, readDisplayToken } from '../proposal/display-token';
import { isAddress } from '../proposal/transaction';
import { CardParser } from './parser';

/** Why no transaction was prepared. Amounts are in base units of `asset`; the fee is in none. */
export interface BalanceShortfallCard {
  kind: 'balance_shortfall';
  /** Only for a single transfer. */
  recipient: string | null;
  asset: DisplayToken;
  required: string;
  available: string;
  shortfall: string;
  /** `fee`: the amount is covered, but nothing is left for the network fee. */
  reason: 'amount' | 'fee';
}

export const parseBalanceShortfall: CardParser<BalanceShortfallCard> = (artifact, { owner }) => {
  const { account, recipient, asset: input, required, available, shortfall, reason } = artifact;
  const asset = readDisplayToken(input);
  if (account !== owner || !asset) return null;
  if (!isUnsignedAmount(required) || !isUnsignedAmount(available) || !isUnsignedAmount(shortfall)) return null;
  const missing = BigInt(required) - BigInt(available);
  const covered = missing <= BigInt(0);
  if (reason !== 'amount' && reason !== 'fee') return null;
  if (reason === 'amount' ? covered || missing !== BigInt(shortfall) : !covered || shortfall !== '0') return null;
  return {
    kind: 'balance_shortfall',
    recipient: isAddress(recipient) ? recipient : null,
    asset,
    required,
    available,
    shortfall,
    reason,
  };
};
