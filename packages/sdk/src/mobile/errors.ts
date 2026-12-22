import type { WalletResponse } from '@adena-wallet/protocol/connect';

/** Codes this SDK raises itself; every other code comes from the wallet (`WalletErrorCode`). */
export const AdenaMobileErrorCode = {
  /** Bad options or parameters; nothing was sent. */
  INVALID_ARGUMENT: 'INVALID_ARGUMENT',
  /** No session, or it ended while the request waited. */
  NOT_CONNECTED: 'NOT_CONNECTED',
  /** The relay could not be reached or refused the message. A request that ends with it did not reach the wallet. */
  RELAY_ERROR: 'RELAY_ERROR',
  /** No answer in time. A `signAndBroadcast` the user approved at the last moment may still be on chain. */
  REQUEST_EXPIRED: 'REQUEST_EXPIRED',
  /** `connect` was canceled by the page, or replaced by a later `connect`. */
  CANCELED: 'CANCELED',
  /** `disconnect` ended the session here, but the relay has not taken the message for the wallet yet. It is sent again. */
  DISCONNECT_PENDING: 'DISCONNECT_PENDING',
} as const;

export type AdenaMobileErrorCode = (typeof AdenaMobileErrorCode)[keyof typeof AdenaMobileErrorCode];

export class AdenaMobileError extends Error {
  /**
   * @param code One of `AdenaMobileErrorCode` or a code sent by the wallet
   * @param data What the wallet sent along, e.g. `{ hash }` with `TRANSACTION_PENDING`
   */
  constructor(readonly code: string, message: string, readonly data?: Record<string, unknown>) {
    super(message);
    this.name = 'AdenaMobileError';
  }
}

export const errorOf = ({ error, data }: WalletResponse): AdenaMobileError =>
  new AdenaMobileError(error?.code || 'UNEXPECTED_ERROR', error?.message || 'The request failed in Adena', data);
