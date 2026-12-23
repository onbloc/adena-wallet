import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import { AppErrorCode } from '../core/errors';
import { DappMethod, DappRequest } from './dapp';

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }

  return value !== null && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical((value as Record<string, unknown>)[key])]))
    : value;
};

// What a session request asks to sign, whatever the key order; the fee is left out, so a retry with a new
// estimate is still the same transaction. Requests without a session have none.
export const contentDigest = (request: DappRequest): string | undefined => {
  if (request.accountId === undefined || request.method === DappMethod.CONNECT) {
    return undefined;
  }

  const content = request.method === DappMethod.SIGN_ARBITRARY
    ? [request.method, request.chainId, request.signer, request.data, request.purpose]
    : [request.method, request.chainId, request.messages, request.memo];

  return bytesToHex(sha256(utf8ToBytes(JSON.stringify(canonical(content)))));
};

export const REUSED_ID_ERROR = {
  code: AppErrorCode.INVALID_REQUEST,
  message: 'This request id was already used for another request. Send it with a new id.',
};
