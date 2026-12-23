import { encodeCharacterSet, sortedJsonStringify, stringToUTF8, TxSignPayload } from '@gnolang/tm2-js-client';
import { utf8ToBytes } from '@noble/hashes/utils.js';

// Port of adena-module's sign-arbitrary (gno sign-data, tm2 `std.SignDataPayload`); tests keep the bytes equal.

// Deliberately unregistered in tm2, so a node can never decode a signed document as a transaction.
export const ARBITRARY_MSG_TYPE = 'sign/MsgSignData';
export const SECP256K1_PUBKEY_TYPE_URL = '/tm.PubKeySecp256k1';

// Same cap as the extension's request validation.
export const MAX_ARBITRARY_MESSAGE_BYTES = 4096;
// tm2's MaxChainIDLen.
const MAX_ARBITRARY_CHAIN_ID_BYTES = 50;
const MAX_ARBITRARY_ORIGIN_BYTES = 256;
const MAX_ARBITRARY_PURPOSE_BYTES = 64;

// Reasons a dApp can tell apart, shared with the extension.
export const SIGN_ARBITRARY_SIGNER_MISMATCH_ERROR = 'signer is not the account currently selected in Adena';
export const SIGN_ARBITRARY_NO_ORIGIN_ERROR = 'The requesting app has no web origin, so the proof cannot be bound to a site';
export const SIGN_ARBITRARY_UNBOUND_ORIGIN_ERROR = 'The answer does not go back to the requesting site, so the proof cannot be bound to it';

export interface ArbitraryMessageContent {
  chainId: string;
  signer: string;
  data: string;
  origin: string;
  purpose: string;
}

export interface SignArbitraryResult {
  // Echoed back so a verifier rebuilds the signed bytes from the exact payload.
  signed: TxSignPayload;
  signature: {
    // Compressed key, base64, not protobuf-wrapped.
    pubKey: { typeUrl: string; value: string };
    signature: string;
  };
}

// C0, DEL and C1 controls except the line feed, U+2028/U+2029, U+FFFD (what Go decodes a lone surrogate or a
// malformed byte to), and unpaired surrogates.
const INVALID_DATA_CHARACTER
  // eslint-disable-next-line no-control-regex
  = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029\uFFFD]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

// ASCII only, so the length in characters is the length in bytes.
const NAME_PATTERN = /^[A-Za-z0-9._/-]+$/;
const ORIGIN_DEFAULT_PORTS: Record<string, string> = { ftp: '21', http: '80', https: '443', ws: '80', wss: '443' };

const utf8Length = (value: string): number => utf8ToBytes(value).length;

export const validateArbitraryData = (data: string): string | null => {
  if (data.length === 0) {
    return 'Arbitrary message signing requires a non-empty message';
  }

  const invalid = INVALID_DATA_CHARACTER.exec(data);

  if (invalid) {
    const codePoint = invalid[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');

    return `Arbitrary message holds U+${codePoint} at index ${invalid.index}: no control character but the line feed, no U+2028/U+2029/U+FFFD and no unpaired surrogate`;
  }

  return null;
};

export const validateArbitraryPurpose = (purpose: string): string | null => {
  if (purpose.length === 0) {
    return 'Arbitrary message signing requires a purpose (e.g. "auth/SignIn")';
  }

  if (purpose.length > MAX_ARBITRARY_PURPOSE_BYTES || !NAME_PATTERN.test(purpose)) {
    return `Arbitrary message purpose ${JSON.stringify(purpose.slice(0, MAX_ARBITRARY_PURPOSE_BYTES + 1))} must be 1-64 ASCII letters, digits or . _ / -`;
  }

  return null;
};

// Mirrors tm2's checkSignDataName for the chain id: the purpose's characters, at most 50 bytes.
export const validateArbitraryChainId = (chainId: string): string | null => {
  if (chainId.length === 0) {
    return 'Arbitrary message signing requires a chain id';
  }

  if (chainId.length > MAX_ARBITRARY_CHAIN_ID_BYTES || !NAME_PATTERN.test(chainId)) {
    return `Arbitrary message chain id ${JSON.stringify(chainId.slice(0, MAX_ARBITRARY_CHAIN_ID_BYTES + 1))} must be 1-50 ASCII letters, digits or . _ / -`;
  }

  return null;
};

const isIpv4 = (host: string): boolean => {
  const parts = host.split('.');

  return parts.length === 4 && parts.every(part => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255);
};

// Bracketed IPv6 hosts never reach here: callback origins are plain ASCII names.
const isOriginHost = (host: string): boolean => {
  const labels = host.split('.');
  const validLabels = labels.every(label => label.length > 0 && label.length <= 63 && /^[a-z0-9-]+$/.test(label) && !label.startsWith('-') && !label.endsWith('-'));

  if (!validLabels) {
    return false;
  }

  return /^([0-9]+|0x[0-9a-f]*)$/.test(labels[labels.length - 1]) ? isIpv4(host) : true;
};

// Mirrors tm2's checkSignDataOrigin: scheme://host[:port] as a browser serializes `location.origin`.
export const validateArbitraryOrigin = (origin: string): string | null => {
  if (origin.length === 0) {
    return 'Arbitrary message signing requires an origin';
  }

  if (utf8Length(origin) > MAX_ARBITRARY_ORIGIN_BYTES) {
    return `Arbitrary message origin is over ${MAX_ARBITRARY_ORIGIN_BYTES} bytes`;
  }

  const invalid = (why: string): string => `Arbitrary message origin ${JSON.stringify(origin)} is not scheme://host[:port]: ${why}`;
  const separator = origin.indexOf('://');

  if (separator < 0 || !/^[a-z][a-z0-9+.-]*$/.test(origin.slice(0, separator))) {
    return invalid('it must start with a lowercase scheme and ://');
  }

  const scheme = origin.slice(0, separator);
  const hostport = origin.slice(separator + 3);
  const colon = hostport.lastIndexOf(':');
  const host = colon >= 0 ? hostport.slice(0, colon) : hostport;
  const port = colon >= 0 ? hostport.slice(colon + 1) : null;

  if (!isOriginHost(host)) {
    return invalid('the host must be a lowercase ASCII name or an IP address, with no path, query or fragment after it');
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
};

// Request-level checks, with the extension's messages; the signer and origin are matched later.
export const getSignArbitraryParamsError = ({ data, purpose }: { data: string; purpose: string }): string | null => {
  const dataError = validateArbitraryData(data);

  if (dataError) {
    return dataError;
  }

  if (utf8Length(data) > MAX_ARBITRARY_MESSAGE_BYTES) {
    return `data is over ${MAX_ARBITRARY_MESSAGE_BYTES} UTF-8 bytes`;
  }

  return validateArbitraryPurpose(purpose);
};

export const validateArbitraryMessageContent = (content: ArbitraryMessageContent): string | null => validateArbitraryChainId(content.chainId)
  ?? validateArbitraryData(content.data)
  ?? validateArbitraryOrigin(content.origin)
  ?? validateArbitraryPurpose(content.purpose);

// Account number, sequence and gas are zero and the fee list empty, so a verifier rebuilds it from the content alone.
export const makeArbitraryMessageDoc = ({ chainId, signer, data, origin, purpose }: ArbitraryMessageContent): TxSignPayload => ({
  chain_id: chainId,
  account_number: '0',
  sequence: '0',
  fee: { amount: [], gas: '0' },
  msgs: [{ type: ARBITRARY_MSG_TYPE, value: { signer, data, origin, purpose } }],
  memo: '',
});

// Same pipeline as transaction sign bytes.
export const getArbitraryMessageSignBytes = (doc: TxSignPayload): Uint8Array => stringToUTF8(encodeCharacterSet(sortedJsonStringify(doc)));

// The Ledger Cosmos app buffers at most 16 KiB of sign bytes and refuses a JSON escape decoding below 0x20,
// which a line feed in `data` becomes. Port of adena-module's validateLedgerArbitraryMessage.
export const LEDGER_MAX_ARBITRARY_SIGN_BYTES = 16384;

export const validateLedgerArbitraryMessage = (content: ArbitraryMessageContent): string | null => {
  // Content errors first, like adena-module.
  const invalid = validateArbitraryMessageContent(content);

  if (invalid) {
    return invalid;
  }

  if (content.data.includes('\n')) {
    return 'Ledger cannot sign a message with line breaks';
  }

  if (getArbitraryMessageSignBytes(makeArbitraryMessageDoc(content)).length > LEDGER_MAX_ARBITRARY_SIGN_BYTES) {
    return 'Message is too large for Ledger to sign';
  }

  return null;
};
