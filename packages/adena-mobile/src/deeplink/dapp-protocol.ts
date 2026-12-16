import { APP_CONFIG } from '../config/app';
import { AppError, AppErrorCode } from '../core/errors';
import { DappMethod, DappRequest, DappResponse } from '../domain/dapp';
import { decodeBase64Url, encodeBase64Url } from './base64url';

/**
 * Deep link protocol v1
 *
 * Request:  adena://request?payload=<base64url(JSON RequestPayload)>
 * Response: <callback>?response=<base64url(JSON DappResponse)>
 *
 * callback may be left out of sign-and-broadcast only. dapp.url (https) is then required and stands in as
 * the origin; the wallet answers nobody and opens the transaction in the app instead.
 *
 * expiresAt (ms since epoch) is optional for connect. Transaction requests must set it, at most
 * APP_CONFIG.dappRequestTtlMs (24 h) after the wallet receives them; otherwise INVALID_REQUEST.
 * This keeps every transaction request expired before its processed mark is forgotten.
 *
 * sign-arbitrary takes params { signer, data, purpose } and needs an https callback: its origin is bound
 * into the signed document.
 *
 * Any installed app can register an app scheme, so on Android an app-scheme answer goes to the package that launched
 * the request (the one that connected) when that package opens it. https answers stay bound to their origin: on
 * Android they go only to the domain's verified app or a browser, but a user may let an unverified app open the link.
 * Otherwise (an app scheme on iOS, QR, an Android launcher that does not open the link or that Adena cannot see, and
 * any https callback on Android) a sign-transaction or sign-arbitrary answer, which holds a signature, is warned about
 * before approval and then opened by any handler.
 */
export const PROTOCOL_VERSION = 1;
export const REQUEST_HOST = 'request';

const METHODS: DappMethod[] = Object.values(DappMethod);

// Schemes that load content, launch components, install apps or start calls/messages.
// Mirrored by AdenaInjectSheetModule.BLOCKED_SCHEMES (a test keeps both lists equal).
export const BLOCKED_CALLBACK_SCHEMES: ReadonlySet<string> = new Set([
  'http', 'javascript', 'vbscript', 'data', 'file', 'about', 'blob', 'filesystem', 'content',
  'intent', 'android-app', 'market', 'itms', 'itms-apps', 'itms-appss', 'itms-services',
  'tel', 'telprompt', 'sms', 'smsto', 'mms', 'mmsto', 'mailto', 'facetime', 'facetime-audio',
  APP_CONFIG.deepLinkScheme,
]);

interface RequestPayload {
  version: number;
  id: string;
  method: DappMethod;
  callback?: string;
  dapp: { name: string; url?: string; icon?: string };
  chainId?: string;
  expiresAt?: number;
  params?: { messages?: unknown[]; memo?: string; gasWanted?: string; gasFee?: string; signer?: string; data?: string; purpose?: string };
}

const invalid = (message: string): never => {
  throw new AppError(AppErrorCode.INVALID_REQUEST, message);
};

const optionalString = (value: unknown, field: string, maxLength = 512): string | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value !== 'string' || value.length > maxLength) {
    return invalid(`${field} must be a string up to ${maxLength} characters`);
  }

  return value;
};

// Longest request id a dApp may use; an answer repeats it.
export const MAX_REQUEST_ID_LENGTH = 128;

const requiredString = (value: unknown, field: string, maxLength?: number): string =>
  optionalString(value, field, maxLength) || invalid(`${field} is required`);

const parseScheme = (url: string): string | null => /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1].toLowerCase() ?? null;

// Returns the identity shown to the user: https origin or custom scheme.
export const getCallbackOrigin = (callbackUrl: string): string => {
  const scheme = parseScheme(callbackUrl);

  if (!scheme || BLOCKED_CALLBACK_SCHEMES.has(scheme)) {
    return invalid('callback must use https or an app scheme');
  }

  if (scheme === 'https') {
    // Plain ASCII host only: browsers read `\`, `%` or unicode differently from what would be shown.
    const host = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?)(?:[/?#]|$)/i.exec(callbackUrl)?.[1];

    return host ? `https://${host.toLowerCase()}` : invalid('callback is not a valid https URL');
  }

  return `${scheme}:`;
};

export const getQueryParam = (url: string, name: string): string | null => {
  const query = url.split('#')[0].split('?')[1];

  if (!query) {
    return null;
  }

  for (const pair of query.split('&')) {
    const [key, ...rest] = pair.split('=');

    if (decodeURIComponent(key) === name) {
      return decodeURIComponent(rest.join('='));
    }
  }

  return null;
};

// Exact scheme and host: `adena://requests…` or `adena://request.evil` are not request links.
export const isAdenaLink = (url: string, host: string): boolean => {
  const prefix = `${APP_CONFIG.deepLinkScheme}://${host}`;

  return url.toLowerCase().startsWith(prefix) && (url.length === prefix.length || '/?#'.includes(url[prefix.length]));
};

export const isDappRequestUrl = (url: string): boolean => isAdenaLink(url, REQUEST_HOST);

export const parseDappRequestUrl = (url: string, now: number = Date.now()): DappRequest => {
  if (!isDappRequestUrl(url)) {
    invalid('Not an Adena request link');
  }

  const encoded = getQueryParam(url, 'payload') ?? invalid('payload is missing');

  if (encoded.length > APP_CONFIG.dappRequestMaxBytes) {
    invalid('payload is too large');
  }

  let payload: RequestPayload;

  try {
    payload = JSON.parse(decodeBase64Url(encoded));
  }
  catch {
    return invalid('payload is not valid base64url JSON');
  }

  return parseDappRequestPayload(payload, { now });
};

export interface DappPayloadOptions {
  now?: number;
  // Set by transports that know the requester another way (the relay session); the payload then carries no callback.
  origin?: string;
}

export const parseDappRequestPayload = (payload: RequestPayload, { now = Date.now(), origin: knownOrigin }: DappPayloadOptions = {}): DappRequest => {
  if (!payload || typeof payload !== 'object') {
    invalid('payload must be an object');
  }

  if (payload.version !== PROTOCOL_VERSION) {
    invalid(`Unsupported protocol version ${String(payload.version)}`);
  }

  if (!METHODS.includes(payload.method)) {
    invalid(`Unsupported method ${String(payload.method)}`);
  }

  const callbackUrl = knownOrigin ? undefined : optionalString(payload.callback, 'callback', 2048) || undefined;
  const dappUrl = optionalString(payload.dapp?.url, 'dapp.url', 512);

  if (!knownOrigin && !callbackUrl && payload.method !== DappMethod.SIGN_AND_BROADCAST) {
    invalid('callback is required');
  }

  const origin = knownOrigin
    ?? (callbackUrl
      ? getCallbackOrigin(callbackUrl)
      : dappUrl?.toLowerCase().startsWith('https:') ? getCallbackOrigin(dappUrl) : invalid('dapp.url must be an https URL when callback is omitted'));
  const expiresAt = typeof payload.expiresAt === 'number' ? payload.expiresAt : undefined;

  if (expiresAt !== undefined && expiresAt < now) {
    throw new AppError(AppErrorCode.REQUEST_EXPIRED, 'This request has expired');
  }

  if (payload.method !== DappMethod.CONNECT) {
    if (expiresAt === undefined) {
      invalid(payload.method === DappMethod.SIGN_ARBITRARY ? 'expiresAt is required for sign requests' : 'expiresAt is required for transaction requests');
    }
    else if (expiresAt > now + APP_CONFIG.dappRequestTtlMs) {
      invalid('expiresAt must be within 24 hours');
    }
  }

  const base = {
    requestId: requiredString(payload.id, 'id', MAX_REQUEST_ID_LENGTH),
    ...(callbackUrl ? { callbackUrl } : {}),
    callbackOrigin: origin,
    dapp: {
      name: requiredString(payload.dapp?.name, 'dapp.name', 64),
      url: dappUrl,
      icon: optionalString(payload.dapp?.icon, 'dapp.icon', 512),
    },
    chainId: optionalString(payload.chainId, 'chainId', 64),
    expiresAt,
    receivedAt: now,
  };

  if (payload.method === DappMethod.CONNECT) {
    return { ...base, method: DappMethod.CONNECT };
  }

  const params = payload.params ?? invalid('params are required');

  // Content rules (address, characters, purpose, size) are checked on review, so the dApp hears why.
  if (payload.method === DappMethod.SIGN_ARBITRARY) {
    const field = (value: unknown, name: string, maxLength: number): string => {
      if (typeof value !== 'string' || value.length > maxLength) {
        return invalid(`${name} must be a string up to ${maxLength} characters`);
      }

      return value;
    };

    return {
      ...base,
      method: DappMethod.SIGN_ARBITRARY,
      signer: field(params.signer, 'params.signer', 128),
      data: field(params.data, 'params.data', 16 * 1024),
      purpose: params.purpose === undefined
        ? invalid('purpose is required (e.g. "auth/SignIn"): SignArbitrary signs the gno sign-data format')
        : field(params.purpose, 'params.purpose', 256),
    };
  }

  return {
    ...base,
    method: payload.method,
    chainId: base.chainId ?? invalid('chainId is required'),
    messages: Array.isArray(params.messages) ? params.messages : invalid('params.messages must be an array'),
    memo: optionalString(params.memo, 'params.memo', 1024) ?? '',
    gasWanted: optionalString(params.gasWanted, 'params.gasWanted', 32),
    gasFee: optionalString(params.gasFee, 'params.gasFee', 64),
  };
};

export const buildCallbackUrl = (callbackUrl: string, response: DappResponse): string => {
  const [withoutHash, hash] = callbackUrl.split('#');
  const separator = withoutHash.includes('?') ? '&' : '?';
  const encoded = encodeURIComponent(encodeBase64Url(JSON.stringify(response)));

  return `${withoutHash}${separator}response=${encoded}${hash !== undefined ? `#${hash}` : ''}`;
};

// Test and SDK helper: builds a request link from a payload.
export const buildDappRequestUrl = (payload: RequestPayload): string =>
  `${APP_CONFIG.deepLinkScheme}://${REQUEST_HOST}?payload=${encodeURIComponent(encodeBase64Url(JSON.stringify(payload)))}`;

export type { RequestPayload as DappRequestPayload };
