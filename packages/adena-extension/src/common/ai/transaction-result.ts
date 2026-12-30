import { makeRpcHashParam } from '@common/event-store/utility';
import type { Grc20TokenPackage } from '@common/utils/grc20reg-config';
import { toHexHash } from '@common/utils/hash-utils';
import { Tx } from '@gnolang/tm2-js-client';
import { fromBase64 } from 'adena-module';
import BigNumber from 'bignumber.js';

/** What one account gained (positive) or paid (negative) of an asset, in base units. */
export interface AssetChange {
  /** `ugnot`, another denom or a token key such as `gno.land/r/demo/foo.FOO`. */
  asset: string;
  amount: string;
}

/** Read from the block, never from what the AI or an estimate said. */
export interface AiTransactionResult {
  success: boolean;
  height: number;
  time: string | null;
  gasUsed: string;
  gasWanted: string;
  /** Coins, such as `1000ugnot`. */
  fee: string | null;
  /** Locked storage deposit minus what was returned, in ugnot. */
  storageUgnot: string;
  changes: AssetChange[];
  failure: string | null;
}

interface RpcEvent {
  '@type'?: string;
  type?: string;
  pkg_path?: string;
  attrs?: { key?: string; value?: string }[] | null;
  from?: string;
  to?: string;
  coins?: string;
  fee_delta?: string;
  fee_refund?: string;
  refund_withheld?: boolean;
}

export interface RpcTransaction {
  hash?: string;
  height?: string | number;
  tx?: string;
  tx_result?: {
    ResponseBase?: { Error?: { '@type'?: string; value?: unknown } | null; Log?: string | null; Events?: RpcEvent[] | null };
    GasWanted?: string | number;
    GasUsed?: string | number;
  };
}

const TIMEOUT_MS = 10_000;
const MAX_REASON_LENGTH = 300;
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;

const readCoins = (coins: unknown): { amount: string; denom: string }[] =>
  typeof coins !== 'string'
    ? []
    : coins.split(',').flatMap((coin) => {
        const [, amount, denom] = /^(\d+)([a-zA-Z/][^\s,]*)$/.exec(coin.trim()) ?? [];
        return amount ? [{ amount, denom }] : [];
      });

const ugnotOf = (coins: unknown): BigNumber =>
  readCoins(coins).reduce((sum, { amount, denom }) => (denom === 'ugnot' ? sum.plus(amount) : sum), BigNumber(0));

/** Events name a token `path.SYMBOL.0000000`; the wallet knows it without the number. */
const toTokenKey = (token: string): string => token.replace(/(\/[^/.]+\.[^/]+)\.\d+$/, '$1');

/** Net per asset, so what only passes through the account on the way does not count. */
const readChanges = (events: RpcEvent[], owner: string, tokenPackages: readonly Grc20TokenPackage[]): AssetChange[] => {
  const net = new Map<string, BigNumber>();
  const move = (from: unknown, to: unknown, asset: string, amount: string): void => {
    if (from === to) return;
    if (from === owner) net.set(asset, (net.get(asset) ?? BigNumber(0)).minus(amount));
    if (to === owner) net.set(asset, (net.get(asset) ?? BigNumber(0)).plus(amount));
  };
  for (const event of events) {
    if (event['@type'] === '/bank.TransferEvent') {
      readCoins(event.coins).forEach(({ amount, denom }) => move(event.from, event.to, denom, amount));
      continue;
    }
    // Any realm can emit an event called Transfer; only the token packages are believed.
    const schema = event['@type'] === '/tm.Event'
      ? tokenPackages.find(({ path }) => path === event.pkg_path)?.transferEvent
      : undefined;
    if (!schema || event.type !== schema.type) continue;
    const attribute = (key: string): string | undefined => event.attrs?.find(attr => attr.key === key)?.value;
    const token = attribute(schema.tokenAttr);
    const value = attribute(schema.valueAttr);
    if (!token || !value || !/^\d+$/.test(value)) continue;
    move(attribute(schema.fromAttr), attribute(schema.toAttr), token, value);
  }
  return [...net]
    .filter(([, amount]) => !amount.isZero())
    .sort(([, a], [, b]) => Number(a.isPositive()) - Number(b.isPositive()))
    .map(([asset, amount]) => ({ asset: toTokenKey(asset), amount: amount.toFixed() }));
};

export const OUT_OF_GAS = 'It ran out of gas.';

const readFailure = (error: { '@type'?: string; value?: unknown }, log: string): string => {
  const known: Record<string, string> = {
    '/std.OutOfGasError': OUT_OF_GAS,
    '/std.InsufficientFundsError': 'The account did not have enough balance.',
    '/std.InsufficientCoinsError': 'The account did not have enough balance.',
    '/std.InsufficientFeeError': 'The network fee was too low.',
    '/std.VestingLockedCoinsError': 'A part of the balance is still locked.',
  };
  const type = error['@type'] ?? '';
  if (known[type]) return known[type];
  // A trace starts with the place in the node's code; the reason follows it.
  const traced = [...log.matchAll(/^\s*\d+\s+\S+:\d+ - (.+)$/gm)].pop()?.[1];
  const reason = typeof error.value === 'string' && error.value ? error.value : traced ?? log.split('\n')[0];
  const characters = Array.from(reason.replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim());
  if (characters.length === 0) return 'The network gave no reason.';
  return characters.length > MAX_REASON_LENGTH ? `${characters.slice(0, MAX_REASON_LENGTH - 1).join('')}…` : characters.join('');
};

const readFee = (tx: string | undefined): string | null => {
  try {
    const fee = tx ? Tx.decode(fromBase64(tx)).fee?.gas_fee : undefined;
    return readCoins(fee).length > 0 ? fee ?? null : null;
  }
  catch {
    return null;
  }
};

/** Throws when it is not the final result of this transaction. */
export const readTransactionResult = (
  transaction: RpcTransaction,
  { hash, owner, tokenPackages }: { hash: string; owner: string; tokenPackages: readonly Grc20TokenPackage[] },
): AiTransactionResult => {
  const { ResponseBase: base, GasUsed, GasWanted } = transaction.tx_result ?? {};
  const height = Number(transaction.height);
  if (!base || !(height > 0) || toHexHash(transaction.hash ?? '') !== toHexHash(hash)) {
    throw new Error('The node gave no answer about the transaction');
  }
  const events = Array.isArray(base.Events) ? base.Events : [];
  const storage = events.reduce((sum, event) => {
    if (event['@type'] === '/tm.StorageDepositEvent') return sum.plus(ugnotOf(event.fee_delta));
    if (event['@type'] === '/tm.StorageUnlockEvent' && !event.refund_withheld) return sum.minus(ugnotOf(event.fee_refund));
    return sum;
  }, BigNumber(0));
  return {
    success: !base.Error,
    height,
    time: null,
    gasUsed: String(GasUsed ?? ''),
    gasWanted: String(GasWanted ?? ''),
    fee: readFee(transaction.tx),
    storageUgnot: storage.toFixed(),
    changes: base.Error ? [] : readChanges(events, owner, tokenPackages),
    failure: base.Error ? readFailure(base.Error, base.Log ?? '') : null,
  };
};

const readNode = async <Result>(rpcUrl: string, path: string): Promise<Result> => {
  const response = await fetch(`${rpcUrl.replace(/\/$/, '')}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = await response.json() as { result?: Result };
  if (!body.result) throw new Error('The node does not know the transaction yet');
  return body.result;
};

/** From the first node that has it. */
const readRpc = async <Result>(rpcUrls: readonly string[], path: string): Promise<Result> => {
  let failure: unknown;
  for (const rpcUrl of rpcUrls) {
    try {
      return await readNode<Result>(rpcUrl, path);
    }
    catch (error) {
      failure = error;
    }
  }
  throw failure;
};

const fetchBlockTime = async (rpcUrls: readonly string[], height: number): Promise<string | null> => {
  try {
    const { block_metas } = await readRpc<{ block_metas?: { header?: { time?: string } }[] }>(
      rpcUrls, `/blockchain?minHeight=${height}&maxHeight=${height}`,
    );
    const time = block_metas?.[0]?.header?.time;
    return time && !Number.isNaN(Date.parse(time)) ? time : null;
  }
  catch {
    return null;
  }
};

export const fetchTransactionResult = async (
  rpcUrls: readonly string[],
  options: { hash: string; owner: string; tokenPackages: readonly Grc20TokenPackage[] },
): Promise<AiTransactionResult> => {
  const transaction = await readRpc<RpcTransaction>(rpcUrls, `/tx?hash=${makeRpcHashParam(options.hash)}`);
  const result = readTransactionResult(transaction, options);
  return { ...result, time: await fetchBlockTime(rpcUrls, result.height) };
};
