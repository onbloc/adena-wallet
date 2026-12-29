import { TransactionHistoryItem } from '@repositories/transaction/response/transaction-history-response';
import { AddressBookItem } from '@repositories/wallet';
import { StateType } from '@types';
import { Account, Wallet } from 'adena-module';
import { atom } from 'jotai';
import { atomWithReset } from 'jotai/utils';

interface TransactionHistoryState {
  address: string | null;
  currentPage: number;
  init: boolean;
  isFinish: boolean;
  items: Array<TransactionHistoryItem>;
}

export const wallet = atom<Wallet | null>(null);

export const state = atom<StateType>('NONE');

/** A wallet reset in this page. Kept in memory only. */
export const resetStatus = atom<'NONE' | 'PENDING' | 'FAILED'>('NONE');

/**
 * The wallet the last reset set out to remove, known by its KDF salt from a later one.
 * Null when the storage could not be read then.
 */
export const resetTarget = atom<{ salt: string | null } | null>(null);

/** The account whose removal asked for the last reset. Null when the reset is unconditional. */
export const resetOnlyAccountId = atom<string | null>(null);

/** Whether only a reset started over can remove the wallet the failed one left. */
export const resetMustRestart = atom(false);

export const currentAccount = atomWithReset<Account | null>(null);

export const accountNames = atom<{ [key in string]: string }>({});

export const transactionHistory = atomWithReset<TransactionHistoryState>({
  init: false,
  address: null,
  currentPage: -1,
  isFinish: false,
  items: [],
});

export const addressBook = atomWithReset<{
  init: boolean;
  loading: boolean;
  items: AddressBookItem[];
}>({
  init: false,
  loading: false,
  items: [],
});
