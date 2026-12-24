import { TransactionInfo } from '@types';

/** Successful transactions in which the account itself called a realm that matches. */
export const countRealmCalls = (
  transactions: readonly TransactionInfo[],
  matches: (path: string) => boolean,
): number =>
  transactions.filter(({ status, calledRealms }) => status === 'SUCCESS' && calledRealms?.some(matches)).length;
