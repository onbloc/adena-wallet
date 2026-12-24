import { CardParser } from './parser';

/** Asks the wallet to show its own address. The service's copy of it is only compared. */
export interface DepositAddressCard {
  kind: 'deposit_address';
}

export const parseDepositAddress: CardParser<DepositAddressCard> = ({ account }, { owner }) =>
  account === owner ? { kind: 'deposit_address' } : null;
