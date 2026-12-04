// A stand-in wallet for the agent's own tests. It owns no data model (no token list, no balances):
// it records what the tools ask of it and answers like a wallet that resolved the arguments.
import { TransactionType } from '../wallet/constants';
import { GNO_MAINNET_CHAIN } from '../../harness/mcp';
import type { Allowance, Contact, RealmCallParams, SimulationResult, WalletSdk } from '../wallet/port';

export const CHAIN = GNO_MAINNET_CHAIN;

export const ACCOUNT = 'g1axehvc90taqzngkg8amdfw7q6lfyjekfkc4n7v';
export const RECIPIENT = 'g1l7aum6echk45nj3s0wdvt2fg8x9yrzpqcg7v29';
export const FRIEND: Contact = { alias: 'carol', address: 'g1tvdw0s3jn54khce6mua7lqpzry9x8gf2u50rw9' };

export type FakeWalletOptions = {
  /** What `transfer`, `approve` and `callRealm` throw, e.g. a WalletError. */
  failWith?: Error;
  /** Offer `approve`. Defaults to true. */
  approve?: boolean;
  /** Offer `getAllowances`, answering these. */
  allowances?: Allowance[];
  /** Offer `getContacts`, answering these. */
  contacts?: Contact[];
  /** Offer `callRealm`. Defaults to false. */
  callRealm?: boolean;
  /** Offer `simulate`, answering with this (or throwing it, when it is an Error). */
  simulate?: SimulationResult | Error;
  /** The chain its drafts name. Defaults to the agent's default chain. */
  chainId?: string;
};

/** The calls the wallet got, oldest first. */
export type FakeWalletCall = { method: 'transfer' | 'approve'; params: Record<string, string> };

export function fakeWallet({ failWith, approve = true, allowances, contacts, callRealm = false, simulate, chainId = CHAIN }: FakeWalletOptions = {}) {
  const calls: FakeWalletCall[] = [];
  const realmCalls: RealmCallParams[] = [];
  const simulated = { count: 0 };
  // As a wallet would: lowercase addresses, upper-case symbol.
  const resolved = (params: Record<string, string>) => ({
    chainId,
    from: params.from.toLowerCase(),
    amount: params.amount,
    token: params.token.trim().toUpperCase(),
  });
  const wallet: WalletSdk & { calls: FakeWalletCall[]; realmCalls: RealmCallParams[]; simulated: { count: number } } = {
    calls,
    realmCalls,
    simulated,
    async transfer(params) {
      calls.push({ method: 'transfer', params });
      if (failWith) throw failWith;
      return {
        summary: { type: TransactionType.Transfer, ...resolved(params), to: params.to.toLowerCase() },
        tx: { fake: 'transfer' },
      };
    },
    ...(approve && {
      async approve(params: Parameters<NonNullable<WalletSdk['approve']>>[0]) {
        calls.push({ method: 'approve', params });
        if (failWith) throw failWith;
        return {
          summary: { type: TransactionType.Allowance, ...resolved(params), spender: params.spender.toLowerCase() },
          tx: { fake: 'approve' },
        };
      },
    }),
    ...(allowances && { getAllowances: async () => allowances }),
    ...(callRealm && {
      async callRealm(params: RealmCallParams) {
        realmCalls.push(params);
        if (failWith) throw failWith;
        return {
          summary: { type: TransactionType.RealmCall, chainId, ...params, from: params.from.toLowerCase() },
          tx: { fake: 'call' },
        };
      },
    }),
    ...(contacts && { getContacts: async () => contacts }),
    ...(simulate && {
      async simulate() {
        simulated.count++;
        if (simulate instanceof Error) throw simulate;
        return simulate;
      },
    }),
  };
  return wallet;
}
