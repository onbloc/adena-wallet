import { makeRpcHashParam } from '@common/event-store/utility';

import type { TransactionLookup } from './ai-transactions';

const TIMEOUT_MS = 10_000;

/** Looks a hash up on one node. Throws when the node gave no usable answer. */
export const lookupTransaction: TransactionLookup = async (rpcUrl, hash) => {
  const url = `${rpcUrl.replace(/\/$/, '')}/tx?hash=${makeRpcHashParam(hash)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = await response.json() as {
    error?: { message?: string; data?: string };
    result?: { height?: string | number; tx_result?: { ResponseBase?: { Error?: unknown } } };
  };
  if (Number(body.result?.height) > 0 && body.result?.tx_result) {
    return body.result.tx_result.ResponseBase?.Error ? 'failed' : 'confirmed';
  }
  if (/could not find tx result|not found/i.test(`${body.error?.message ?? ''} ${body.error?.data ?? ''}`)) return 'not_found';
  throw new Error('The node gave no answer about the transaction');
};
