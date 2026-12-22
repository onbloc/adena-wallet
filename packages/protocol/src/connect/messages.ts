import { RELAY_CLOCK_SKEW_MS, RELAY_MIN_TTL_S, RELAY_SESSION_TTL_MS, RelayMessageType, RequestMethod } from './constants';

export interface DappMetadata {
  name: string;
  /** https URL of the page; the wallet shows its origin as the site asking. */
  url: string;
  icon?: string;
}

export interface TransactionParams {
  /** Amino JSON messages, e.g. `{ type: '/vm.m_call', value: { … } }`. */
  messages: readonly unknown[];
  memo?: string;
  /** Estimated by the wallet when left out. */
  gasWanted?: string;
  /** Coin string such as `1000ugnot`; estimated by the wallet when left out. */
  gasFee?: string;
}

export interface SignArbitraryParams {
  /** Address the proof must be made by. */
  signer: string;
  data: string;
  /** Use of the proof, as the service names it (e.g. `auth/SignIn`). */
  purpose: string;
}

export interface PairProposal {
  type: typeof RelayMessageType.PAIR_PROPOSAL;
  id: string;
  /** base64url X25519 key, the same as in the pairing link. */
  publicKey: string;
  dapp: DappMetadata;
  chainId?: string;
  expiresAt: number;
}

export interface RelayRequest {
  type: typeof RelayMessageType.REQUEST;
  id: string;
  method: RequestMethod;
  chainId?: string;
  expiresAt: number;
  params: TransactionParams | SignArbitraryParams;
}

export interface WalletResponse {
  requestId: string;
  status: 'success' | 'failure';
  data?: Record<string, unknown>;
  error?: { code: string; message: string };
}

export type WalletMessage
  = | { type: typeof RelayMessageType.PAIR_RESPONSE; id: string; response: WalletResponse; publicKey?: string; expiresAt?: number }
    | { type: typeof RelayMessageType.RESPONSE; id: string; response: WalletResponse }
    | { type: typeof RelayMessageType.SESSION_DELETE; id: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const parseResponse = (value: unknown): WalletResponse | null => {
  if (!isRecord(value) || typeof value.requestId !== 'string' || (value.status !== 'success' && value.status !== 'failure')) {
    return null;
  }

  const { requestId, status, data, error } = value;

  return {
    requestId,
    status,
    ...(isRecord(data) ? { data } : {}),
    ...(isRecord(error) ? { error: { code: String(error.code ?? ''), message: String(error.message ?? '') } } : {}),
  };
};

/** Reads a decrypted message sent by the wallet; null for anything else. */
export const parseWalletMessage = (body: unknown): WalletMessage | null => {
  if (!isRecord(body)) {
    return null;
  }

  const id = typeof body.id === 'string' ? body.id : '';

  if (body.type === RelayMessageType.SESSION_DELETE) {
    return { type: body.type, id };
  }

  const response = parseResponse(body.response);

  // An answer names its request twice; one that disagrees with itself answers neither.
  if (!response || response.requestId !== id) {
    return null;
  }

  switch (body.type) {
    case RelayMessageType.RESPONSE:
      return { type: body.type, id, response };
    case RelayMessageType.PAIR_RESPONSE:
      return {
        type: body.type,
        id,
        response,
        ...(typeof body.publicKey === 'string' ? { publicKey: body.publicKey } : {}),
        ...(typeof body.expiresAt === 'number' ? { expiresAt: body.expiresAt } : {}),
      };
    default:
      return null;
  }
};

/** Seconds the relay keeps a message that is of no use after `expiresAt`. */
export const ttlUntil = (expiresAt: number, now: number): number =>
  Math.min(RELAY_SESSION_TTL_MS / 1000, Math.max(RELAY_MIN_TTL_S, Math.ceil((expiresAt - now) / 1000)));

/** `session_delete` is kept until the session has ended on the peer's clock too. */
export const sessionDeleteTtl = (expiresAt: number, now: number): number => ttlUntil(expiresAt + RELAY_CLOCK_SKEW_MS, now);
