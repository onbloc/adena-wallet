/** Relay protocol version; the message table lives in adena-push-service `docs/relay.md`. */
export const RELAY_PROTOCOL_VERSION = 1;

export const ADENA_SCHEME = 'adena';
export const PAIR_HOST = 'pair';
/** Brings the wallet to the front, where it reads the requests waiting on the relay. */
export const OPEN_HOST = 'open';

/** Scheme of the origin a wallet signs into a `sign-arbitrary` proof asked for over the relay. */
export const RELAY_ORIGIN_SCHEME = 'adena-relay';

/** A pairing link is valid for at most this long after it was made. */
export const PAIRING_MAX_AGE_MS = 5 * 60 * 1000;
/** How far apart the clocks of the dApp and the wallet may be. */
export const RELAY_CLOCK_SKEW_MS = 5 * 60 * 1000;
export const RELAY_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Furthest ahead a request may expire. */
export const REQUEST_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Shortest time, in seconds, the relay keeps a message. */
export const RELAY_MIN_TTL_S = 10;
/** The relay's cap on one message, counted in base64 characters. */
export const RELAY_MAX_MESSAGE_CHARS = 96 * 1024;
/** The wallet's cap on the JSON of one request. */
export const REQUEST_MAX_CHARS = 64 * 1024;

export const RelayMessageType = {
  PAIR_PROPOSAL: 'pair_proposal',
  PAIR_RESPONSE: 'pair_response',
  REQUEST: 'request',
  RESPONSE: 'response',
  SESSION_DELETE: 'session_delete',
} as const;

export type RelayMessageType = (typeof RelayMessageType)[keyof typeof RelayMessageType];

export const RequestMethod = {
  SIGN_TRANSACTION: 'sign-transaction',
  SIGN_AND_BROADCAST: 'sign-and-broadcast',
  SIGN_ARBITRARY: 'sign-arbitrary',
} as const;

export type RequestMethod = (typeof RequestMethod)[keyof typeof RequestMethod];

/** Error codes of a wallet's answer that a dApp is expected to tell apart. The wallet may send others. */
export const WalletErrorCode = {
  USER_REJECTED: 'USER_REJECTED',
  NOT_CONNECTED: 'NOT_CONNECTED',
  INVALID_REQUEST: 'INVALID_REQUEST',
  REQUEST_EXPIRED: 'REQUEST_EXPIRED',
  REQUEST_IN_PROGRESS: 'REQUEST_IN_PROGRESS',
  DUPLICATE_REQUEST: 'DUPLICATE_REQUEST',
  ACCOUNT_MISMATCH: 'ACCOUNT_MISMATCH',
  NETWORK_MISMATCH: 'NETWORK_MISMATCH',
  UNSUPPORTED_NETWORK: 'UNSUPPORTED_NETWORK',
  INSUFFICIENT_BALANCE: 'INSUFFICIENT_BALANCE',
  /** The transaction failed on chain or in simulation. */
  TRANSACTION_FAILED: 'TRANSACTION_FAILED',
  /** Sent, but its outcome is unknown: `data.hash` names it. Never send it again blindly. */
  TRANSACTION_PENDING: 'TRANSACTION_PENDING',
  /** An earlier transaction of the account is still unconfirmed; nothing was sent. */
  PREVIOUS_TRANSACTION_PENDING: 'PREVIOUS_TRANSACTION_PENDING',
} as const;

export type WalletErrorCode = (typeof WalletErrorCode)[keyof typeof WalletErrorCode];
