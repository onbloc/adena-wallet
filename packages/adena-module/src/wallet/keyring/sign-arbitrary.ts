import {
  encodeCharacterSet,
  sortedJsonStringify,
  stringToUTF8,
  TxSignPayload,
} from '@gnolang/tm2-js-client';

import { publicKeyToAddress } from '../../utils/address';
import { HdPathLike } from './hd-path';
import { Keyring } from './keyring';

const GNO_ADDRESS_PREFIX = 'g';

// The ADR-036 message type for off-chain data, deliberately unregistered in
// tm2: amino resolves a message by registered name, and nothing registers
// `sign`. A node cannot decode a transaction carrying it, which is what keeps
// a signed document from being broadcast. The chain id plays no part in that.
export const ARBITRARY_MSG_TYPE = 'sign/MsgSignData';

// Fixed at zero so the payload stays a pure function of the message content and
// a verifier can rebuild it from those values alone.
const ARBITRARY_ACCOUNT_NUMBER = '0';
const ARBITRARY_SEQUENCE = '0';
const ARBITRARY_GAS = '0';

// The chain id's bound is tm2's MaxChainIDLen.
const MAX_ARBITRARY_CHAIN_ID_BYTES = 50;
const MAX_ARBITRARY_ORIGIN_BYTES = 256;
const MAX_ARBITRARY_PURPOSE_BYTES = 64;

export interface ArbitraryMessage {
  type: typeof ARBITRARY_MSG_TYPE;
  value: {
    signer: string;
    data: string;
    origin: string;
    purpose: string;
  };
}

export interface ArbitraryMessageContent {
  chainId: string;
  signer: string;
  data: string;
  origin: string;
  purpose: string;
}

export interface SignArbitraryParams {
  keyring: Keyring;
  // Passed in rather than resolved here: importing keyring-util would create
  // `session-keyring -> sign-arbitrary -> keyring-util -> session-keyring`.
  // signGnoDocument works around the same cycle with a local resolver.
  publicKey: Uint8Array;
  chainId: string;
  signer: string;
  data: string;
  // The requester's origin as the wallet established it, never as requested.
  origin: string;
  purpose: string;
  hdPath?: HdPathLike;
}

// C0, DEL and C1 controls except the line feed, U+2028/U+2029 (which Go and
// JavaScript encode differently), U+FFFD (what Go decodes a lone surrogate or a
// malformed byte to), and unpaired surrogates.
const INVALID_DATA_CHARACTER
  // eslint-disable-next-line no-control-regex
  = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029\uFFFD]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

// ASCII only, so the length in characters is the length in bytes.
const NAME_PATTERN = /^[A-Za-z0-9._/-]+$/;

export function validateArbitraryData(data: string): string | null {
  if (data.length === 0) {
    return 'Arbitrary message signing requires a non-empty message';
  }
  const invalid = INVALID_DATA_CHARACTER.exec(data);
  if (invalid) {
    const codePoint = invalid[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
    return `Arbitrary message holds U+${codePoint} at index ${invalid.index}: no control character but the line feed, no U+2028/U+2029/U+FFFD and no unpaired surrogate`;
  }
  return null;
}

export function validateArbitraryPurpose(purpose: string): string | null {
  if (purpose.length === 0) {
    return 'Arbitrary message signing requires a purpose (e.g. "auth/SignIn")';
  }
  if (purpose.length > MAX_ARBITRARY_PURPOSE_BYTES || !NAME_PATTERN.test(purpose)) {
    return `Arbitrary message purpose ${JSON.stringify(purpose.slice(0, MAX_ARBITRARY_PURPOSE_BYTES + 1))} must be 1-64 ASCII letters, digits or . _ / -`;
  }
  return null;
}

// Mirrors tm2's checkSignDataName for the chain id: the purpose's characters, at
// most 50 bytes.
export function validateArbitraryChainId(chainId: string): string | null {
  if (chainId.length === 0) {
    return 'Arbitrary message signing requires a chain id';
  }
  if (chainId.length > MAX_ARBITRARY_CHAIN_ID_BYTES || !NAME_PATTERN.test(chainId)) {
    return `Arbitrary message chain id ${JSON.stringify(chainId.slice(0, MAX_ARBITRARY_CHAIN_ID_BYTES + 1))} must be 1-50 ASCII letters, digits or . _ / -`;
  }
  return null;
}

// Ports a browser leaves out of an origin.
const ORIGIN_DEFAULT_PORTS: Record<string, string> = {
  ftp: '21',
  http: '80',
  https: '443',
  ws: '80',
  wss: '443',
};

const isOriginScheme = (scheme: string): boolean => /^[a-z][a-z0-9+.-]*$/.test(scheme);

const isIpv4 = (host: string): boolean => {
  const parts = host.split('.');
  return (
    parts.length === 4
    && parts.every(part => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255)
  );
};

// ::ffff:0:0/96, which tm2 refuses. Expects the shortest form.
const isIpv4MappedIpv6 = (address: string): boolean => {
  const [head, tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined
    ? left
    : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return groups.slice(0, 5).every(group => group === '0') && groups[5] === 'ffff';
};

// A bracketed IPv6 address in its shortest form, as `URL` serializes it.
const isIpv6 = (bracketed: string): boolean => {
  if (!bracketed.startsWith('[') || !bracketed.endsWith(']')) {
    return false;
  }
  const address = bracketed.slice(1, -1);
  if (!/^[0-9a-f:]+$/.test(address)) {
    return false;
  }
  try {
    return new URL(`http://${bracketed}`).hostname === bracketed && !isIpv4MappedIpv6(address);
  }
  catch {
    return false;
  }
};

const isOriginHost = (host: string): boolean => {
  if (host.startsWith('[')) {
    return isIpv6(host);
  }

  const labels = host.split('.');
  const validLabels = labels.every(
    label =>
      label.length > 0
      && label.length <= 63
      && /^[a-z0-9-]+$/.test(label)
      && !label.startsWith('-')
      && !label.endsWith('-'),
  );
  if (!validLabels) {
    return false;
  }

  // A browser reads a name whose last label is a number, in decimal or 0x hex,
  // as an IPv4 address; only its dotted-decimal form is accepted.
  return /^([0-9]+|0x[0-9a-f]*)$/.test(labels[labels.length - 1]) ? isIpv4(host) : true;
};

// Mirrors tm2's checkSignDataOrigin: scheme://host[:port] as a browser
// serializes `location.origin`.
export function validateArbitraryOrigin(origin: string): string | null {
  if (origin.length === 0) {
    return 'Arbitrary message signing requires an origin';
  }
  if (new TextEncoder().encode(origin).length > MAX_ARBITRARY_ORIGIN_BYTES) {
    return `Arbitrary message origin is over ${MAX_ARBITRARY_ORIGIN_BYTES} bytes`;
  }

  const invalid = (why: string): string =>
    `Arbitrary message origin ${JSON.stringify(origin)} is not scheme://host[:port]: ${why}`;
  const separator = origin.indexOf('://');
  if (separator < 0 || !isOriginScheme(origin.slice(0, separator))) {
    return invalid('it must start with a lowercase scheme and ://');
  }
  const scheme = origin.slice(0, separator);
  const hostport = origin.slice(separator + 3);

  let host = hostport;
  let port: string | null = null;
  const colon = hostport.lastIndexOf(':');
  if (colon > hostport.lastIndexOf(']')) {
    host = hostport.slice(0, colon);
    port = hostport.slice(colon + 1);
  }

  if (!isOriginHost(host)) {
    return invalid(
      'the host must be a lowercase ASCII name or an IP address, with no path, query or fragment after it',
    );
  }

  if (port !== null) {
    if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) {
      return invalid('the port must be a number from 1 to 65535, without leading zeros');
    }
    if (port === ORIGIN_DEFAULT_PORTS[scheme]) {
      return invalid('the scheme\'s default port is left out');
    }
  }

  return null;
}

export function validateArbitraryMessageContent(content: ArbitraryMessageContent): string | null {
  return (
    validateArbitraryChainId(content.chainId)
    ?? validateArbitraryData(content.data)
    ?? validateArbitraryOrigin(content.origin)
    ?? validateArbitraryPurpose(content.purpose)
  );
}

/**
 * Build the sign-data document signed by `SignArbitrary` (tm2 `std.SignDataPayload`).
 *
 * ADR-036 with deviations: `chain_id` carries the connected network, and the
 * message adds `origin` and `purpose`, so a proof binds one network, one
 * service and one use. `data` is the text itself, not base64.
 *
 * `fee.amount` MUST be an empty array and not a zero coin. The Ledger Cosmos
 * app displays every coin it is handed, so `{"denom":"","amount":"0"}` would
 * both misstate the document and risk rejection on the device.
 */
export function makeArbitraryMessageDoc({
  chainId,
  signer,
  data,
  origin,
  purpose,
}: ArbitraryMessageContent): TxSignPayload {
  const message: ArbitraryMessage = {
    type: ARBITRARY_MSG_TYPE,
    value: {
      signer,
      data,
      origin,
      purpose,
    },
  };

  return {
    chain_id: chainId,
    account_number: ARBITRARY_ACCOUNT_NUMBER,
    sequence: ARBITRARY_SEQUENCE,
    fee: {
      amount: [],
      gas: ARBITRARY_GAS,
    },
    msgs: [message],
    memo: '',
  };
}

// Same pipeline as signGnoDocument, so arbitrary-data and transaction
// signatures share one serialization contract.
export function getArbitraryMessageSignBytes(doc: TxSignPayload): Uint8Array {
  return stringToUTF8(encodeCharacterSet(sortedJsonStringify(doc)));
}

// The Ledger Cosmos app buffers at most 16 KiB of sign bytes (8 KiB on Nano S,
// which answers 0x6988) and refuses a JSON escape decoding below 0x20, which a
// line feed in `data` becomes.
export const LEDGER_MAX_ARBITRARY_SIGN_BYTES = 16384;

export function validateLedgerArbitraryMessage(content: ArbitraryMessageContent): string | null {
  // signArbitraryMessage would throw a plain Error, which the Ledger flow retries.
  const invalid = validateArbitraryMessageContent(content);
  if (invalid) {
    return invalid;
  }
  if (content.data.includes('\n')) {
    return 'Ledger cannot sign a message with line breaks';
  }
  const bytes = getArbitraryMessageSignBytes(makeArbitraryMessageDoc(content));
  if (bytes.length > LEDGER_MAX_ARBITRARY_SIGN_BYTES) {
    return 'Message is too large for Ledger to sign';
  }
  return null;
}

/**
 * Sign arbitrary data as proof that the holder of `signer` controls it.
 * Nothing produced here is broadcastable; see ARBITRARY_MSG_TYPE.
 */
export async function signArbitraryMessage(
  params: SignArbitraryParams,
): Promise<{ doc: TxSignPayload; signature: Uint8Array }> {
  const { keyring, publicKey, hdPath, ...content } = params;

  const invalid = validateArbitraryMessageContent(content);
  if (invalid) {
    throw new Error(invalid);
  }

  // Without this the document could name one address while being signed by the
  // key of another, which is the claim a verifier relies on.
  const derivedAddress = await publicKeyToAddress(publicKey, GNO_ADDRESS_PREFIX);
  if (derivedAddress !== content.signer) {
    throw new Error('Signer does not match the signing key');
  }

  const doc = makeArbitraryMessageDoc(content);
  const signature = await keyring.signRaw(getArbitraryMessageSignBytes(doc), { hdPath });

  return { doc, signature };
}
