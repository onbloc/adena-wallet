export { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';

export const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = '';

  // In parts: a message can hold more bytes than a call can take arguments.
  for (let index = 0; index < bytes.length; index += 0x2000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x2000));
  }

  return btoa(binary);
};

/** Throws on malformed input. */
export const base64ToBytes = (value: string): Uint8Array => Uint8Array.from(atob(value), char => char.charCodeAt(0));

export const bytesToBase64Url = (bytes: Uint8Array): string =>
  bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Throws on malformed input. */
export const base64UrlToBytes = (value: string): Uint8Array => {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');

  return base64ToBytes(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
};
