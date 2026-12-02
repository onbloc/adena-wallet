import {
  encodeCharacterSet,
  sortedJsonStringify,
  stringToUTF8,
  TxSignPayload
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

// C0, DEL and C1 controls except the line feed, plus U+2028/U+2029 (which Go
// and JavaScript encode differently), and unpaired surrogates.
const INVALID_DATA_CHARACTER
  // eslint-disable-next-line no-control-regex
  = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const PURPOSE_PATTERN = /^[A-Za-z0-9._/-]+$/;

export function validateArbitraryData(data: string): string | null {
  if (data.length === 0) {
    return 'Arbitrary message signing requires a non-empty message';
  }
  if (INVALID_DATA_CHARACTER.test(data)) {
    return 'Arbitrary message must hold no control character but the line feed';
  }
  return null;
}

export function validateArbitraryPurpose(purpose: string): string | null {
  if (purpose.length === 0) {
    return 'Arbitrary message signing requires a purpose';
  }
  if (purpose.length > MAX_ARBITRARY_PURPOSE_BYTES || !PURPOSE_PATTERN.test(purpose)) {
    return 'Arbitrary message purpose must be 1-64 ASCII letters, digits or . _ / -';
  }
  return null;
}

// Ports a browser leaves out of an origin.
const ORIGIN_DEFAULT_PORTS: Record<string, string> = { http: '80', https: '443', ws: '80', wss: '443' };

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
      && !label.endsWith('-')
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
    return 'Arbitrary message origin is too long';
  }

  const invalid = 'Arbitrary message origin must be scheme://host[:port]';
  const separator = origin.indexOf('://');
  if (separator < 0) {
    return invalid;
  }
  const scheme = origin.slice(0, separator);
  const hostport = origin.slice(separator + 3);
  if (!isOriginScheme(scheme)) {
    return invalid;
  }

  let host = hostport;
  let port: string | null = null;
  const colon = hostport.lastIndexOf(':');
  if (colon > hostport.lastIndexOf(']')) {
    host = hostport.slice(0, colon);
    port = hostport.slice(colon + 1);
  }

  if (!isOriginHost(host)) {
    return invalid;
  }

  if (port !== null) {
    if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) {
      return invalid;
    }
    if (port === ORIGIN_DEFAULT_PORTS[scheme]) {
      return invalid;
    }
  }

  return null;
}

export function validateArbitraryMessageContent(content: ArbitraryMessageContent): string | null {
  if (content.chainId.length === 0) {
    return 'Arbitrary message signing requires a chain id';
  }
  return (
    validateArbitraryData(content.data)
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
  purpose
}: ArbitraryMessageContent): TxSignPayload {
  const message: ArbitraryMessage = {
    type: ARBITRARY_MSG_TYPE,
    value: {
      signer,
      data,
      origin,
      purpose
    }
  };

  return {
    chain_id: chainId,
    account_number: ARBITRARY_ACCOUNT_NUMBER,
    sequence: ARBITRARY_SEQUENCE,
    fee: {
      amount: [],
      gas: ARBITRARY_GAS
    },
    msgs: [message],
    memo: ''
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
  params: SignArbitraryParams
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
