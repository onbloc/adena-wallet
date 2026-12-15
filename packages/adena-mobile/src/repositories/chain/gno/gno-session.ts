import { Secp256k1 } from '@cosmjs/crypto';
import { fromBase64 } from '@cosmjs/encoding';
import { PUB_KEY_SECP256K1_TYPE_URL } from '@gnolang/gno-js-client';

import { AppError, AppErrorCode } from '../../../core/errors';
import { TransactionFee } from '../../../domain/transaction';
import { parseCoin } from '../../../utils/amount';

const MAX_ALLOW_PATHS = 8;
const MAX_INT64 = 9_223_372_036_854_775_807n;
const MAX_UINT64 = 18_446_744_073_709_551_615n;
// tm2 std.MaxSessionDuration; Onyx can impose a shorter lifetime.
const MAX_SESSION_SECONDS = 4 * 365 * 24 * 60 * 60;
const REALM_ROUTE = /^vm\/exec:(?:[a-z0-9-]+\.)+[a-z]{2,63}\/r\/[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*(?:\/[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*)+(?![\s\S])/;

interface GnoSessionDraftInput {
  masterAddress: string;
  publicKey: Uint8Array;
  fee: TransactionFee;
}

export interface GnoSessionIssueInput extends GnoSessionDraftInput {
  allowPaths: readonly string[];
  spendLimit: string;
  // Unix seconds.
  expiresAt: number;
}

export interface GnoSessionRevokeInput extends GnoSessionDraftInput {
  sessionAddress: string;
}

export interface GnoSessionAccount {
  readonly masterAddress: string;
  readonly sessionAddress: string;
  readonly publicKey: Uint8Array;
  readonly accountNumber: string;
  readonly sequence: string;
  // Unix seconds (0 means no expiry on chain).
  readonly expiresAt: number;
  readonly allowPaths: readonly string[];
  readonly spendLimit: string;
  readonly spendUsed: string;
  // Seconds, as an Amino integer string: '0' means a lifetime cap.
  readonly spendPeriod: string;
}

export const invalidSessionRequest = (message: string): never => {
  throw new AppError(AppErrorCode.INVALID_REQUEST, message);
};

export const isSessionLive = (expiresAt: number): boolean => Number.isSafeInteger(expiresAt) && expiresAt > Math.floor(Date.now() / 1000);

export const isSessionRealmRoute = (path: string): boolean =>
  REALM_ROUTE.test(path) && !path.endsWith('_test') && !/\/internal(?:\/|$)/.test(path);

export const isPositiveSessionCoin = (value: string, denom: string): boolean => {
  const coin = parseCoin(value);

  if (!coin || coin.denom !== denom || coin.amount.length > 19) {
    return false;
  }

  const amount = BigInt(coin.amount);

  return amount > 0n && amount <= MAX_INT64 && value === `${amount}${denom}`;
};

const assertCompressedKey = (publicKey: Uint8Array): void => {
  if (publicKey.length !== 33) {
    throw new Error('Expected a compressed secp256k1 public key');
  }

  // compressPubkey is a no-op for 33 bytes; decompression checks the curve point.
  Secp256k1.uncompressPubkey(publicKey);
};

export const validateSessionPublicKey = (publicKey: Uint8Array): void => {
  try {
    assertCompressedKey(publicKey);
  }
  catch {
    invalidSessionRequest('Expected a valid compressed secp256k1 session key');
  }
};

export const validateSessionIssue = (input: GnoSessionIssueInput, denom: string): void => {
  if (input.allowPaths.length === 0 || input.allowPaths.length > MAX_ALLOW_PATHS
    || !input.allowPaths.every(isSessionRealmRoute) || new Set(input.allowPaths).size !== input.allowPaths.length) {
    invalidSessionRequest('Session scope must list one to eight distinct vm/exec realm routes');
  }

  const now = Math.floor(Date.now() / 1000);

  if (!Number.isSafeInteger(input.expiresAt) || input.expiresAt <= now || input.expiresAt > now + MAX_SESSION_SECONDS) {
    invalidSessionRequest('Invalid session expiry');
  }

  if (!isPositiveSessionCoin(input.spendLimit, denom)) {
    invalidSessionRequest(`Session spending limit must be one positive ${denom} amount`);
  }
};

type RecordValue = Record<string, unknown>;

const invalidResponse = (): never => {
  throw new Error('Invalid Gno session account response');
};

const record = (value: unknown): RecordValue =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as RecordValue : invalidResponse();

const text = (value: unknown): string => typeof value === 'string' ? value : invalidResponse();

const uint = (value: unknown, max: bigint): string => {
  const raw = text(value);

  return raw.length <= 20 && /^(?:0|[1-9][0-9]*)(?![\s\S])/.test(raw) && BigInt(raw) <= max ? raw : invalidResponse();
};

const paths = (value: unknown): string[] => {
  if (value === undefined) {
    return [];
  }

  return Array.isArray(value) ? value.map(text) : invalidResponse();
};

// Parse the canonical amino JSON without the SDK normalizer's number/string coercions.
export const decodeGnoSessionAccount = (raw: unknown): GnoSessionAccount => {
  const wire = record(raw);
  const baseSession = record(wire.BaseSessionAccount);
  const baseAccount = record(baseSession.BaseAccount);
  const key = record(baseAccount.public_key);
  const expiresAt = Number(uint(baseSession.expires_at, MAX_INT64));

  if (key['@type'] !== PUB_KEY_SECP256K1_TYPE_URL || !Number.isSafeInteger(expiresAt)) {
    return invalidResponse();
  }

  const publicKey = fromBase64(text(key.value));

  assertCompressedKey(publicKey);

  return {
    masterAddress: text(baseSession.master_address),
    sessionAddress: text(baseAccount.address),
    publicKey,
    accountNumber: uint(baseAccount.account_number, MAX_UINT64),
    sequence: uint(baseAccount.sequence, MAX_UINT64),
    expiresAt,
    allowPaths: paths(wire.allow_paths),
    spendLimit: text(baseSession.spend_limit === undefined ? '' : baseSession.spend_limit),
    spendUsed: text(baseSession.spend_used === undefined ? '' : baseSession.spend_used),
    spendPeriod: uint(baseSession.spend_period === undefined ? '0' : baseSession.spend_period, MAX_INT64),
  };
};
