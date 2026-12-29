import type { ScheduleAction, TransactionMessage } from '@adena-wallet/ai-sdk';
import type { GnoProvider } from '@common/provider/gno/gno-provider';
import BigNumber from 'bignumber.js';

import { fetchPrices, findPrice, PRICED_CHAIN_ID } from './schedule-price';

export type SwapAction = Extract<ScheduleAction, { kind: 'swap' }>;
type Reader = Pick<GnoProvider, 'evaluateFunction'>;

// Known to the wallet, never taken from a draft.
export const ROUTER_PATH = 'gno.land/r/gnoswap/router';
/** Derived by the chain from the path above. */
export const ROUTER_ADDRESS = 'g1vc883gshu5z7ytk5cdynhc8c2dh67pdp4cszkp';
export const WRAPPED_GNOT = 'gno.land/r/gnoland/wugnot.wugnot';
const DEADLINE_SECONDS = 300;
const BPS = BigInt(10_000);
/** A quote further below the market than this looks like an empty or manipulated pool. */
export const MAX_RATE_LOSS_PERCENT = 5;

export const tokenPath = (key: string): string => key.slice(0, key.lastIndexOf('.'));
/** Only GnoSwap deploys under it. */
export const GNOSWAP_NAMESPACE = 'gno.land/r/gnoswap/';
/** The whole key unless GnoSwap or Gno.land own its path, as anyone can choose a symbol. */
export const tokenSymbol = (key: string): string =>
  key === WRAPPED_GNOT || key.startsWith(GNOSWAP_NAMESPACE) ? key.slice(key.lastIndexOf('.') + 1) : key;

const readInteger = async (reader: Reader, path: string, name: string, args: string[]): Promise<bigint> => {
  const result = await reader.evaluateFunction(path, name, args);
  if (!result || !/^\d+$/.test(result.value)) throw new Error(`${name} of ${path} gave no answer`);
  return BigInt(result.value);
};

export const readTokenBalance = (reader: Reader, path: string, owner: string): Promise<bigint> =>
  readInteger(reader, path, 'BalanceOf', [owner]);

export const readBalance = (reader: Reader, key: string, owner: string): Promise<bigint> =>
  readTokenBalance(reader, tokenPath(key), owner);

export const readAllowance = (reader: Reader, key: string, owner: string): Promise<bigint> =>
  readInteger(reader, tokenPath(key), 'Allowance', [owner, ROUTER_ADDRESS]);

/** The wrapper has no such function; it counts like GNOT itself. */
export const readDecimals = async (reader: Reader, key: string): Promise<number> =>
  key === WRAPPED_GNOT ? 6 : Number(await readInteger(reader, tokenPath(key), 'Decimals', []));

/** What the approved route gives now, or null when it gives nothing. */
export const quoteSwap = async (
  reader: Reader,
  { inputToken, outputToken, route, shares }: SwapAction,
  amount: bigint,
): Promise<bigint | null> => {
  const result = await reader.evaluateFunction(ROUTER_PATH, 'DrySwapRoute', [
    inputToken, outputToken, amount.toString(), 'EXACT_IN', route, shares, '0',
  ]);
  if (!result) throw new Error('The router gave no answer');
  // The amount in, the amount out and no error.
  const output = /^\s*\("([1-9]\d*)" string\)\s*\(undefined\)\s*$/.exec(result.rest)?.[1];
  return result.value === amount.toString() && output ? BigInt(output) : null;
};

const priceSource = (key: string): [string, string] => key === WRAPPED_GNOT ? ['gno-land', 'CMC'] : [key, 'gnoswap'];

/** The least a swap may give at market prices, or null without them. Only mainnet pools have a market. */
export const marketFloor = async (
  reader: Reader,
  chainId: string,
  { inputToken, outputToken }: SwapAction,
  amount: bigint,
  now: number,
): Promise<bigint | null> => {
  if (chainId !== PRICED_CHAIN_ID) return BigInt(1);
  const [items, inputDecimals, outputDecimals] = await Promise.all([
    fetchPrices(), readDecimals(reader, inputToken), readDecimals(reader, outputToken),
  ]);
  const inputPrice = findPrice(items, ...priceSource(inputToken), now);
  const outputPrice = findPrice(items, ...priceSource(outputToken), now);
  if (!inputPrice || !outputPrice) return null;
  const paid = BigNumber(amount.toString()).shiftedBy(-inputDecimals).multipliedBy(inputPrice);
  const least = paid.multipliedBy(100 - MAX_RATE_LOSS_PERCENT).dividedBy(100).dividedBy(outputPrice);
  return BigInt(least.shiftedBy(outputDecimals).toFixed(0, BigNumber.ROUND_UP));
};

/** Lets the router take this much of the token, and no other address. */
export const approveMessage = (owner: string, key: string, amount: bigint): TransactionMessage => ({
  type: '/vm.m_call',
  value: {
    caller: owner,
    pkg_path: tokenPath(key),
    func: 'Approve',
    args: [ROUTER_ADDRESS, amount.toString()],
    send: '',
    max_deposit: '',
  },
});

export const swapMessage = (
  owner: string,
  { inputToken, outputToken, route, shares, slippageBps }: SwapAction,
  amount: bigint,
  quoted: bigint,
  floor: bigint,
  now: number,
): TransactionMessage => {
  const tolerated = (quoted * (BPS - BigInt(slippageBps)) + BPS - BigInt(1)) / BPS;
  const minimum = tolerated > floor ? tolerated : floor;
  return {
    type: '/vm.m_call',
    value: {
      caller: owner,
      pkg_path: ROUTER_PATH,
      func: 'ExactInSwapRoute',
      args: [
        inputToken, outputToken, amount.toString(), route, shares,
        minimum.toString(),
        String(Math.floor(now / 1000) + DEADLINE_SECONDS),
        '',
      ],
      send: '',
      max_deposit: '',
    },
  };
};
