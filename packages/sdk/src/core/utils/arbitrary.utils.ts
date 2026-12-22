import { encodeSecp256k1Pubkey, pubkeyToAddress } from '@cosmjs/amino';
import { fromBase64, fromBech32 } from '@cosmjs/encoding';
import {
  encodeCharacterSet,
  Secp256k1PubKeyType,
  sortedJsonStringify,
  stringToUTF8,
  TxSignPayload,
} from '@gnolang/tm2-js-client';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';

import { ARBITRARY_MSG_TYPE, ArbitraryMessage, SignedArbitraryData } from '../types/arbitrary.types';

// Half the Secp256k1 group order. tm2 and the Cosmos SDK both reject a
// signature whose `s` lies above it, so a proof keeps a single valid encoding.
const SECP256K1_HALF_ORDER = BigInt('0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0');

const SECP256K1_SIGNATURE_LENGTH = 64;
const SECP256K1_COMPRESSED_PUBKEY_LENGTH = 33;

// BIP-173 length limit. Passed explicitly: `fromBech32` defaults to `Infinity`,
// which the bundled `@scure/base` rejects as a non-integer.
const BECH32_MAX_LENGTH = 90;

const GNO_ADDRESS_PREFIX = 'g';

export interface ArbitrarySignDocContent {
  chainId: string;
  signer: string;
  data: string;
  /** Service the proof is for, as `scheme://host[:port]` */
  origin: string;
  /** Use of the proof, as the service names it (e.g. `auth/SignIn`) */
  purpose: string;
}

export interface VerifyArbitrarySignatureOptions {
  /** Address the proof must be issued by */
  signer?: string;
  /** Network the proof must be bound to */
  chainId?: string;
  /** Exact message, typically including a server-issued nonce, that must have been signed */
  data?: string;
  /**
   * Origin of the service verifying the proof, or every origin it accepts. A proof made in Adena Mobile over the relay
   * carries `relayOriginOf(<your https origin>)`.
   */
  origin?: string | readonly string[];
  /** Use the proof must have been made for */
  purpose?: string;
}

// The chain id's bound is tm2's MaxChainIDLen.
const MAX_ARBITRARY_CHAIN_ID_BYTES = 50;
const MAX_ARBITRARY_ORIGIN_BYTES = 256;
const MAX_ARBITRARY_PURPOSE_BYTES = 64;

// C0, DEL and C1 controls except the line feed, U+2028/U+2029, U+FFFD (what Go
// decodes a lone surrogate or a malformed byte to), and unpaired surrogates.
const INVALID_DATA_CHARACTER
  // eslint-disable-next-line no-control-regex
  = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029\uFFFD]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

// Ports a browser leaves out of an origin.
const ORIGIN_DEFAULT_PORTS: Record<string, string> = {
  ftp: '21',
  http: '80',
  https: '443',
  ws: '80',
  wss: '443',
};

// ASCII only, so the length in characters is the length in bytes.
const NAME_PATTERN = /^[A-Za-z0-9._/-]+$/;

/** Why `data` cannot be signed, or `null`: non-empty text with no control character but the line feed, and no U+2028/U+2029/U+FFFD. */
export function getArbitraryDataError(data: unknown): string | null {
  if (typeof data !== 'string') {
    return 'data must be a string';
  }
  if (data.length === 0) {
    return 'data must not be empty';
  }
  const invalid = INVALID_DATA_CHARACTER.exec(data);
  if (invalid) {
    const codePoint = invalid[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
    return `data holds U+${codePoint} at index ${invalid.index}: no control character but the line feed, no U+2028/U+2029/U+FFFD and no unpaired surrogate`;
  }
  return null;
}

/** Why `purpose` is invalid, or `null`: 1 to 64 ASCII letters, digits, `.`, `_`, `/` or `-`. */
export function getArbitraryPurposeError(purpose: unknown): string | null {
  if (purpose === undefined) {
    return 'purpose is required (e.g. "auth/SignIn")';
  }
  if (typeof purpose !== 'string') {
    return 'purpose must be a string';
  }
  if (purpose.length === 0 || purpose.length > MAX_ARBITRARY_PURPOSE_BYTES || !NAME_PATTERN.test(purpose)) {
    return `purpose ${JSON.stringify(purpose.slice(0, MAX_ARBITRARY_PURPOSE_BYTES + 1))} must be 1-64 ASCII letters, digits or . _ / -`;
  }
  return null;
}

/** Why `chainId` is invalid, or `null`: 1 to 50 ASCII letters, digits, `.`, `_`, `/` or `-`. */
export function getArbitraryChainIdError(chainId: unknown): string | null {
  if (typeof chainId !== 'string' || chainId.length === 0) {
    return 'chain id is required';
  }
  if (chainId.length > MAX_ARBITRARY_CHAIN_ID_BYTES || !NAME_PATTERN.test(chainId)) {
    return `chain id ${JSON.stringify(chainId.slice(0, MAX_ARBITRARY_CHAIN_ID_BYTES + 1))} must be 1-50 ASCII letters, digits or . _ / -`;
  }
  return null;
}

/**
 * Why `origin` is invalid, or `null`: `scheme://host[:port]` as a browser
 * serializes `location.origin` (lowercase, punycode host or IP address, no
 * default port, nothing after the host).
 */
export function getArbitraryOriginError(origin: unknown): string | null {
  if (typeof origin !== 'string' || origin.length === 0) {
    return 'origin is required';
  }
  if (origin === 'null') {
    return 'the page has no origin (e.g. file:// or a sandboxed frame), so the proof cannot be bound to a site';
  }
  if (new TextEncoder().encode(origin).length > MAX_ARBITRARY_ORIGIN_BYTES) {
    return `origin is over ${MAX_ARBITRARY_ORIGIN_BYTES} bytes`;
  }

  const invalid = (why: string): string => `origin ${JSON.stringify(origin)} is not scheme://host[:port]: ${why}`;
  const separator = origin.indexOf('://');
  if (separator < 0 || !/^[a-z][a-z0-9+.-]*$/.test(origin.slice(0, separator))) {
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

/** Why `content` cannot be a sign-data document, or `null`. */
export function getArbitrarySignDocContentError(content: ArbitrarySignDocContent): string | null {
  const chainIdError = getArbitraryChainIdError(content.chainId);
  if (chainIdError) {
    return chainIdError;
  }
  if (typeof content.signer !== 'string' || content.signer.length === 0) {
    return 'signer is required';
  }
  return (
    getArbitraryDataError(content.data)
    ?? getArbitraryOriginError(content.origin)
    ?? getArbitraryPurposeError(content.purpose)
  );
}

/** Non-empty text with no control character but the line feed, and no U+2028/U+2029/U+FFFD. */
export function isValidArbitraryData(data: string): boolean {
  return getArbitraryDataError(data) === null;
}

/** 1 to 50 ASCII letters, digits, `.`, `_`, `/` or `-`. */
export function isValidArbitraryChainId(chainId: string): boolean {
  return getArbitraryChainIdError(chainId) === null;
}

/** 1 to 64 ASCII letters, digits, `.`, `_`, `/` or `-`. */
export function isValidArbitraryPurpose(purpose: string): boolean {
  return getArbitraryPurposeError(purpose) === null;
}

/** `scheme://host[:port]` as a browser serializes `location.origin`. */
export function isValidArbitraryOrigin(origin: string): boolean {
  return getArbitraryOriginError(origin) === null;
}

/** Whether every field of `content` is one a sign-data document may carry. */
export function isValidArbitrarySignDocContent(content: ArbitrarySignDocContent): boolean {
  return getArbitrarySignDocContentError(content) === null;
}

/**
 * Builds the sign-data document signed by `SignArbitrary` (tm2 `std.SignDataPayload`).
 *
 * ADR-036's `sign/MsgSignData` with the connected network's chain id, plus the
 * `origin` and `purpose` that bind a proof to one service and one use. `data`
 * is the text itself. Account number, sequence and gas are zero and the fee
 * carries no coins, so the document is a pure function of `content`.
 */
export function makeArbitrarySignDoc(content: ArbitrarySignDocContent): TxSignPayload {
  const message: ArbitraryMessage = {
    type: ARBITRARY_MSG_TYPE,
    value: {
      signer: content.signer,
      data: content.data,
      origin: content.origin,
      purpose: content.purpose,
    },
  };

  return {
    chain_id: content.chainId,
    account_number: '0',
    sequence: '0',
    fee: {
      amount: [],
      gas: '0',
    },
    msgs: [message],
    memo: '',
  };
}

/**
 * Sorts keys and UTF-8 encodes the JSON for signing. Both tm2 and CosmJS
 * escape `<`, `>` and `&`; the data rules keep U+2028 and U+2029 out.
 */
export function getArbitrarySignBytes(doc: TxSignPayload): Uint8Array {
  return stringToUTF8(encodeCharacterSet(sortedJsonStringify(doc)));
}

/** Result of `checkArbitrarySignature`: the verified content, or why the proof was refused. */
export type ArbitrarySignatureCheck
  = | { valid: true; content: ArbitrarySignDocContent }
    | { valid: false; error: string };

/**
 * Reads the values out of a sign-data document, or says why it is not one.
 * The earlier `{ signer, data }` format is named as such.
 */
export function readArbitrarySignDoc(
  doc: unknown,
): { content: ArbitrarySignDocContent; error: null } | { content: null; error: string } {
  const refuse = (error: string) => ({ content: null, error });

  if (!isRecord(doc)) {
    return refuse('signed is not a sign-data document object');
  }
  if (typeof doc.chain_id !== 'string') {
    return refuse('signed.chain_id must be a string');
  }
  if (!Array.isArray(doc.msgs) || doc.msgs.length !== 1) {
    return refuse('signed.msgs must hold exactly one message');
  }

  const message = doc.msgs[0];
  if (!isRecord(message) || message.type !== ARBITRARY_MSG_TYPE || !isRecord(message.value)) {
    return refuse(`signed.msgs[0] must be a ${ARBITRARY_MSG_TYPE} message`);
  }

  const { signer, data, origin, purpose } = message.value;
  if (origin === undefined && purpose === undefined) {
    return refuse(
      'the proof is in the earlier SignArbitrary format { signer, data } without origin and purpose; the signer must update their wallet',
    );
  }

  const content = { chainId: doc.chain_id, signer, data, origin, purpose } as ArbitrarySignDocContent;
  const error = getArbitrarySignDocContentError(content);
  return error ? refuse(error) : { content, error: null };
}

/**
 * Reads the values out of a sign-data document. Returns `null` when the
 * document is not a single `sign/MsgSignData` message whose values are valid;
 * `readArbitrarySignDoc` says why.
 */
export function parseArbitrarySignDoc(doc: unknown): ArbitrarySignDocContent | null {
  return readArbitrarySignDoc(doc).content;
}

/**
 * Verifies a `SignArbitrary` proof (tm2 `std.VerifySignDataProof`) and says why
 * when it is refused.
 *
 * The proof is accepted only when the public key derives the signer address,
 * the document is the canonical sign-data form (any other field, fee, sequence
 * or extra message makes it fail), and the signature is a valid low-S
 * Secp256k1 signature over it. Each field given in `expected` must match as
 * well; pin `signer`, `chainId`, `origin`, `purpose` and a nonce-bearing
 * `data` to prevent replay.
 *
 * Never throws: malformed input resolves to `{ valid: false, error }`.
 */
export async function checkArbitrarySignature(
  proof: SignedArbitraryData,
  expected: VerifyArbitrarySignatureOptions = {},
): Promise<ArbitrarySignatureCheck> {
  const refuse = (error: string): ArbitrarySignatureCheck => ({ valid: false, error });

  try {
    const { content, error } = readArbitrarySignDoc(proof?.signed);
    if (!content) {
      return refuse(error);
    }

    const keys = ['signer', 'chainId', 'data', 'origin', 'purpose'] as const;
    const mismatch = keys.find((key) => {
      const value = expected[key];

      return value !== undefined && !(typeof value === 'string' ? [value] : value).includes(content[key]);
    });
    if (mismatch) {
      return refuse(
        `${mismatch} is ${JSON.stringify(content[mismatch])}, expected ${JSON.stringify(expected[mismatch])}`,
      );
    }

    const pubKey = proof.signature?.pubKey;
    if (pubKey?.typeUrl !== Secp256k1PubKeyType) {
      return refuse(`the public key type is ${JSON.stringify(pubKey?.typeUrl)}, not ${Secp256k1PubKeyType}`);
    }

    // tm2 takes only the 33-byte compressed key, so an uncompressed one is refused rather than compressed here.
    let publicKey: Uint8Array;
    try {
      publicKey = fromBase64(pubKey.value);
    }
    catch {
      return refuse('the public key is not base64');
    }
    if (publicKey.length !== SECP256K1_COMPRESSED_PUBKEY_LENGTH) {
      return refuse(
        `the public key is ${publicKey.length} bytes, not a ${SECP256K1_COMPRESSED_PUBKEY_LENGTH}-byte compressed Secp256k1 key`,
      );
    }

    // tm2 reads the signer with AddressFromBech32, which takes only the `g` prefix.
    if (fromBech32(content.signer, BECH32_MAX_LENGTH).prefix !== GNO_ADDRESS_PREFIX) {
      return refuse(`the signer ${content.signer} is not a gno address (prefix "${GNO_ADDRESS_PREFIX}")`);
    }
    const keyAddress = pubkeyToAddress(encodeSecp256k1Pubkey(publicKey), GNO_ADDRESS_PREFIX);
    if (keyAddress !== content.signer) {
      return refuse(`the public key belongs to ${keyAddress}, not to the signer ${content.signer}`);
    }

    let signatureBytes: Uint8Array;
    try {
      signatureBytes = fromBase64(proof.signature.signature);
    }
    catch {
      return refuse('the signature is not base64');
    }
    if (signatureBytes.length !== SECP256K1_SIGNATURE_LENGTH) {
      return refuse(`the signature is ${signatureBytes.length} bytes, not ${SECP256K1_SIGNATURE_LENGTH}`);
    }
    if (!isLowS(signatureBytes)) {
      return refuse('the signature is not in low-S form');
    }

    // The supplied document must serialize to exactly the canonical form, so
    // no field outside the content can ride along unsigned.
    const signBytes = getArbitrarySignBytes(makeArbitrarySignDoc(content));
    if (!equalBytes(getArbitrarySignBytes(proof.signed), signBytes)) {
      return refuse(
        'signed is not the canonical sign-data document (extra or missing fields, or non-zero fee, sequence or memo)',
      );
    }

    // Low-S is enforced above.
    const verified = secp256k1.verify(signatureBytes, sha256(signBytes), publicKey, {
      prehash: false,
      lowS: false,
      format: 'compact',
    });
    return verified ? { valid: true, content } : refuse('the signature does not match the document');
  }
  catch (e) {
    return refuse(`the proof could not be read: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * Verifies a `SignArbitrary` proof; `checkArbitrarySignature` with a boolean
 * result. Never throws: malformed input resolves to `false`.
 */
export async function verifyArbitrarySignature(
  proof: SignedArbitraryData,
  expected: VerifyArbitrarySignatureOptions = {},
): Promise<boolean> {
  return (await checkArbitrarySignature(proof, expected)).valid;
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

function isLowS(signature: Uint8Array): boolean {
  const s = signature.slice(32);
  const value = BigInt('0x' + Array.from(s, byte => byte.toString(16).padStart(2, '0')).join(''));
  return value <= SECP256K1_HALF_ORDER;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isIpv4(host: string): boolean {
  const parts = host.split('.');
  return parts.length === 4 && parts.every(part => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255);
}

// A bracketed IPv6 address in its shortest form, as `URL` serializes it.
// ::ffff:0:0/96, which tm2 refuses. Expects the shortest form.
function isIpv4MappedIpv6(address: string): boolean {
  const [head, tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return groups.slice(0, 5).every(group => group === '0') && groups[5] === 'ffff';
}

function isIpv6(bracketed: string): boolean {
  if (!bracketed.startsWith('[') || !bracketed.endsWith(']') || !/^[0-9a-f:]+$/.test(bracketed.slice(1, -1))) {
    return false;
  }
  try {
    return new URL(`http://${bracketed}`).hostname === bracketed && !isIpv4MappedIpv6(bracketed.slice(1, -1));
  }
  catch {
    return false;
  }
}

function isOriginHost(host: string): boolean {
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
}
