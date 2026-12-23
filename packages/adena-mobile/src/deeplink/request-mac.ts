import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';

import { decodeBase64UrlBytes, encodeBytesBase64Url } from './base64url';

const macBytes = (key: string, payload: string): Uint8Array => hmac(sha256, decodeBase64UrlBytes(key), utf8ToBytes(payload));

// `payload` is the query value after percent-decoding, i.e. the base64url text itself.
export const computeRequestMac = (key: string, payload: string): string => encodeBytesBase64Url(macBytes(key, payload));

export const verifyRequestMac = (key: string, payload: string, mac: string): boolean => {
  let given: Uint8Array;

  try {
    given = decodeBase64UrlBytes(mac);
  }
  catch {
    return false;
  }

  const expected = macBytes(key, payload);
  // Every byte is compared, so the time taken does not tell how much of a guess matched.
  let difference = expected.length ^ given.length;

  for (let index = 0; index < expected.length; index++) {
    difference |= expected[index] ^ (given[index] ?? 0);
  }

  return difference === 0;
};
