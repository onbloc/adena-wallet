import { asRecord, hasExactKeys } from '../guards';

export interface BankSendMessage {
  type: '/bank.MsgSend';
  value: { from_address: string; to_address: string; amount: string };
}

export interface RealmCallMessage {
  type: '/vm.m_call';
  value: {
    caller: string;
    pkg_path: string;
    func: string;
    args: string[] | null;
    send: string;
    max_deposit: string;
  };
}

export type TransactionMessage = BankSendMessage | RealmCallMessage;

/** An unsigned transaction the AI proposed, bound to one account, chain and deadline. */
export interface TransactionRequest {
  proposalId: string;
  chainId: string;
  owner: string;
  /** Unix time in milliseconds. */
  expiresAt: number;
  messages: TransactionMessage[];
  /** The service's estimate, shown only. The wallet simulates the real deposit itself. */
  storageDeposit?: { grossUgnot: string };
}

export type InvalidRequestReason
  = | 'malformed'
    | 'unsupported_message'
    | 'chain_mismatch'
    | 'account_mismatch'
    | 'expired';

export class InvalidRequestError extends Error {
  public readonly reason: InvalidRequestReason;

  constructor(reason: InvalidRequestReason, message: string) {
    super(message);
    this.name = 'InvalidRequestError';
    this.reason = reason;
  }
}

const ADDRESS = /^g1[02-9ac-hj-np-z]{38}$/;
const COIN = /^([1-9]\d{0,18})([a-z/][a-z0-9_.:/-]{2,273})$/;
const MAX_COIN_AMOUNT = BigInt('9223372036854775807');
const REALM_PATH = /^gno\.land\/r(?:\/[a-z0-9_-]+)+$/;
const FUNCTION_NAME = /^[A-Z][A-Za-z0-9_]*$/;
const DECIMAL = /^(?:0|[1-9]\d{0,18})$/;
const PROPOSAL_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const isAddress = (value: unknown): value is string =>
  typeof value === 'string' && ADDRESS.test(value);

const isCoins = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const denoms = new Set<string>();
  return value.split(',').every((coin) => {
    const match = COIN.exec(coin);
    if (!match || denoms.has(match[2]) || BigInt(match[1]) > MAX_COIN_AMOUNT) return false;
    denoms.add(match[2]);
    return true;
  });
};

const isOptionalCoins = (value: unknown): value is string => value === '' || isCoins(value);

const malformed = (field: string): InvalidRequestError =>
  new InvalidRequestError('malformed', `Invalid transaction request: ${field}`);

const parseMessage = (input: unknown, owner: string): TransactionMessage => {
  const message = asRecord(input);
  if (!message || !hasExactKeys(message, ['type', 'value'])) throw malformed('message');
  const value = asRecord(message.value);
  if (message.type !== '/bank.MsgSend' && message.type !== '/vm.m_call') {
    throw new InvalidRequestError('unsupported_message', 'Unsupported message type');
  }
  if (!value) throw malformed('message value');

  if (message.type === '/bank.MsgSend') {
    if (!hasExactKeys(value, ['from_address', 'to_address', 'amount'])) throw malformed('send');
    const { from_address, to_address, amount } = value;
    if (!isAddress(to_address) || !isCoins(amount)) throw malformed('send');
    if (from_address !== owner) {
      throw new InvalidRequestError('account_mismatch', 'The sender is not this account');
    }
    return { type: message.type, value: { from_address: owner, to_address, amount } };
  }

  if (!hasExactKeys(value, ['caller', 'pkg_path', 'func', 'args', 'send', 'max_deposit'])) {
    throw malformed('call');
  }
  const { caller, pkg_path, func, args, send, max_deposit } = value;
  if (
    typeof pkg_path !== 'string' || !REALM_PATH.test(pkg_path)
    || typeof func !== 'string' || !FUNCTION_NAME.test(func)
    || !(args === null || (Array.isArray(args) && args.every(arg => typeof arg === 'string')))
    || !isOptionalCoins(send) || !isOptionalCoins(max_deposit)
  ) {
    throw malformed('call');
  }
  if (caller !== owner) {
    throw new InvalidRequestError('account_mismatch', 'The caller is not this account');
  }
  return {
    type: message.type,
    value: { caller: owner, pkg_path, func, args: args === null ? null : [...args], send, max_deposit },
  };
};

/** Throws like `parseTransactionRequest`, for messages that come without a request. */
export const parseTransactionMessages = (input: unknown, owner: string): TransactionMessage[] => {
  if (!Array.isArray(input) || input.length === 0) throw malformed('messages');
  return input.map(message => parseMessage(message, owner));
};

const REQUEST_KEYS = ['proposalId', 'chainId', 'owner', 'expiresAt', 'messages'];

const parseStorageDeposit = (input: unknown): { grossUgnot: string } => {
  const deposit = asRecord(input);
  if (
    !deposit || !hasExactKeys(deposit, ['grossUgnot'])
    || typeof deposit.grossUgnot !== 'string' || !DECIMAL.test(deposit.grossUgnot)
  ) {
    throw malformed('storageDeposit');
  }
  return { grossUgnot: deposit.grossUgnot };
};

/** Copies only known, valid fields. Anything else throws, so unknown fields never pass through. */
export const parseTransactionRequest = (input: unknown): TransactionRequest => {
  const request = asRecord(input);
  const hasDeposit = request !== null && 'storageDeposit' in request;
  if (!request || !hasExactKeys(request, hasDeposit ? [...REQUEST_KEYS, 'storageDeposit'] : REQUEST_KEYS)) {
    throw malformed('fields');
  }
  const { proposalId, chainId, owner, expiresAt, messages } = request;
  if (typeof proposalId !== 'string' || !PROPOSAL_ID.test(proposalId)) throw malformed('proposalId');
  if (typeof chainId !== 'string' || !chainId) throw malformed('chainId');
  if (!isAddress(owner)) throw malformed('owner');
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) throw malformed('expiresAt');
  return {
    proposalId,
    chainId,
    owner,
    expiresAt,
    messages: parseTransactionMessages(messages, owner),
    ...(hasDeposit ? { storageDeposit: parseStorageDeposit(request.storageDeposit) } : {}),
  };
};

/** Call this again right before each step that acts on the request. */
export const assertTransactionRequestUsable = (
  request: TransactionRequest,
  identity: { chainId: string; owner: string },
  now: number,
): void => {
  if (request.chainId !== identity.chainId) {
    throw new InvalidRequestError('chain_mismatch', 'The request is for another network');
  }
  if (request.owner !== identity.owner) {
    throw new InvalidRequestError('account_mismatch', 'The request is for another account');
  }
  if (now >= request.expiresAt) {
    throw new InvalidRequestError('expired', 'The request has expired');
  }
};
