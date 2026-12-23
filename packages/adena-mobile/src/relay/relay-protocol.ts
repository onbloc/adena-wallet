import { fromBase64 } from '@cosmjs/encoding';

import { APP_CONFIG } from '../config/app';
import { AppError, AppErrorCode } from '../core/errors';
import { decodeBase64Url } from '../deeplink/base64url';
import { getCallbackOrigin, getFragmentParam, getQueryParam, isAdenaLink } from '../deeplink/dapp-protocol';
import { DappMetadata, DappRequest, DappResponse } from '../domain/dapp';
import { isUsableRelayPublicKey, RELAY_KEY_BYTES, relayTopicOf } from './relay-crypto';

// Relay protocol v1; the message table lives in adena-push-service docs/relay.md.
export const RELAY_PROTOCOL_VERSION = 1;
export const PAIR_HOST = 'pair';
// Internal callback for answers that go back over the relay; never opened as a link.
export const RELAY_CALLBACK_HOST = 'relay';

// A pairing QR is valid for at most this long after it was made.
export const PAIRING_MAX_AGE_MS = 5 * 60 * 1000;
// How far apart the dApp's and the phone's clocks may be.
export const RELAY_CLOCK_SKEW_MS = 5 * 60 * 1000;
export const RELAY_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Seconds the relay keeps each message for a peer that is offline, as in WalletConnect Sign v2.
export const RelayTtl = {
  PAIR_RESPONSE: 5 * 60,
  RESPONSE: 5 * 60,
} as const;

// Seconds until a deadline has passed on the peer's clock too, which may run behind; the relay keeps at most 7 days.
const ttlThrough = (expiresAt: number, now: number): number =>
  Math.ceil(Math.min(RELAY_SESSION_TTL_MS, expiresAt - now + RELAY_CLOCK_SKEW_MS) / 1000);

// session_delete lives as long as the session it ends.
export const sessionDeleteTtl = ttlThrough;

// An answer lives as long as the request it answers: a dApp that missed it could send the same transaction again.
export const responseTtl = (expiresAt: number | undefined, now: number): number =>
  expiresAt === undefined ? RelayTtl.RESPONSE : Math.max(RelayTtl.RESPONSE, ttlThrough(expiresAt, now));

export const RelayMessageType = {
  PAIR_PROPOSAL: 'pair_proposal',
  PAIR_RESPONSE: 'pair_response',
  REQUEST: 'request',
  RESPONSE: 'response',
  SESSION_DELETE: 'session_delete',
} as const;

export interface RelayPairing {
  key: Uint8Array;
  topic: string;
  // The dApp's X25519 key from the QR; a proposal with any other key is refused.
  peerPublicKey: Uint8Array;
  expiresAt: number;
}

export interface RelayProposal {
  id: string;
  publicKey: Uint8Array;
  dapp: DappMetadata & { url: string };
  // https origin of dapp.url, the identity the user approves.
  origin: string;
  chainId?: string;
  expiresAt: number;
}

const invalid = (message: string): never => {
  throw new AppError(AppErrorCode.INVALID_REQUEST, message);
};

const HEX_TOPIC = /^[0-9a-f]{64}$/;

export const isRelayTopic = (value: string): boolean => HEX_TOPIC.test(value);

const decodeKey = (value: string, field: string): Uint8Array => {
  let bytes: Uint8Array;

  try {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');

    bytes = fromBase64(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  }
  catch {
    return invalid(`${field} is not valid base64url`);
  }

  return bytes.length === RELAY_KEY_BYTES ? bytes : invalid(`${field} must be ${RELAY_KEY_BYTES} bytes`);
};

const decodePublicKey = (value: string, field: string): Uint8Array => {
  const key = decodeKey(value, field);

  return isUsableRelayPublicKey(key) ? key : invalid(`${field} is not a usable X25519 key`);
};

const text = (value: unknown, field: string, maxLength: number, required: boolean): string | undefined => {
  if (value === undefined || value === null || value === '') {
    return required ? invalid(`${field} is required`) : undefined;
  }

  return typeof value === 'string' && value.length <= maxLength ? value : invalid(`${field} must be a string up to ${maxLength} characters`);
};

export const isRelayPairingUrl = (url: string): boolean => isAdenaLink(url, PAIR_HOST);

export const parseRelayPairingUrl = (url: string, now: number = Date.now()): RelayPairing => {
  if (!isRelayPairingUrl(url)) {
    invalid('Not an Adena pairing link');
  }

  if (getQueryParam(url, 'v') !== String(RELAY_PROTOCOL_VERSION)) {
    invalid('Unsupported pairing version');
  }

  const key = decodeKey(getQueryParam(url, 'key') ?? invalid('key is missing'), 'key');
  const peerPublicKey = decodePublicKey(getQueryParam(url, 'pub') ?? invalid('pub is missing'), 'pub');
  const expiresAt = Number(getQueryParam(url, 'expiresAt') ?? Number.NaN);

  if (!Number.isSafeInteger(expiresAt) || expiresAt > now + PAIRING_MAX_AGE_MS + RELAY_CLOCK_SKEW_MS) {
    invalid('expiresAt must be within 5 minutes');
  }

  if (expiresAt < now) {
    throw new AppError(AppErrorCode.REQUEST_EXPIRED, 'This QR code has expired');
  }

  // A code from a clock running ahead is accepted, but never waited on longer than the pairing lifetime.
  return { key, topic: relayTopicOf(key), peerPublicKey, expiresAt: Math.min(expiresAt, now + PAIRING_MAX_AGE_MS) };
};

const asObject = (value: unknown): Record<string, unknown> =>
  (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid('message must be an object'));

export const relayMessageType = (body: unknown): unknown => (body && typeof body === 'object' ? (body as { type?: unknown }).type : undefined);

export const parseRelayProposal = (body: unknown, now: number = Date.now()): RelayProposal => {
  const message = asObject(body);

  if (message.type !== RelayMessageType.PAIR_PROPOSAL) {
    invalid('Not a pairing proposal');
  }

  const dapp = asObject(message.dapp);
  const url = text(dapp.url, 'dapp.url', 512, true) as string;

  if (!url.toLowerCase().startsWith('https:')) {
    invalid('dapp.url must be an https URL');
  }

  const expiresAt = typeof message.expiresAt === 'number' ? message.expiresAt : invalid('expiresAt is required');

  if (expiresAt < now) {
    throw new AppError(AppErrorCode.REQUEST_EXPIRED, 'This connection request has expired');
  }

  return {
    id: text(message.id, 'id', 128, true) as string,
    publicKey: decodePublicKey(text(message.publicKey, 'publicKey', 64, true) as string, 'publicKey'),
    dapp: {
      name: text(dapp.name, 'dapp.name', 64, true) as string,
      url,
      icon: text(dapp.icon, 'dapp.icon', 512, false),
    },
    origin: getCallbackOrigin(url),
    chainId: text(message.chainId, 'chainId', 64, false),
    expiresAt: Math.min(expiresAt, now + PAIRING_MAX_AGE_MS),
  };
};

export const relayCallbackUrl = (topic: string): string => `${APP_CONFIG.deepLinkScheme}://${RELAY_CALLBACK_HOST}/${topic}`;

// Scheme of the origin signed into a proof asked for over the relay.
export const RELAY_ORIGIN_SCHEME = 'adena-relay';

export const isRelayCallbackUrl = (url: string): boolean => isAdenaLink(url, RELAY_CALLBACK_HOST);

// The origin a sign-arbitrary proof is bound to. A relay session's origin is only what the app declared when it paired,
// so its proof gets a scheme of its own: a service refuses it until it accepts that origin.
export const signingOriginOf = ({ callbackOrigin, callbackUrl }: Pick<DappRequest, 'callbackOrigin' | 'callbackUrl'>): string =>
  (callbackUrl !== undefined && isRelayCallbackUrl(callbackUrl) ? callbackOrigin.replace(/^https:/i, `${RELAY_ORIGIN_SCHEME}:`) : callbackOrigin);

// The pairing or session topic a relay callback answers on; null for any other callback.
export const relayCallbackTopic = (url: string): string | null => {
  if (!isRelayCallbackUrl(url)) {
    return null;
  }

  const topic = url.slice(relayCallbackUrl('').length).split(/[?#]/)[0];

  return isRelayTopic(topic) ? topic : null;
};

// Reads back an answer built by buildCallbackUrl on a relayCallbackUrl.
export const parseRelayCallbackUrl = (url: string): { topic: string; response: DappResponse } | null => {
  const topic = relayCallbackTopic(url);
  const encoded = topic ? getFragmentParam(url, 'response') : null;

  if (!topic || !encoded) {
    return null;
  }

  try {
    return { topic, response: JSON.parse(decodeBase64Url(encoded)) as DappResponse };
  }
  catch {
    return null;
  }
};
