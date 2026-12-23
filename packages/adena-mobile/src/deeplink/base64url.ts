import { fromBase64, toBase64 } from '@cosmjs/encoding';

export const encodeBytesBase64Url = (bytes: Uint8Array): string =>
  toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const decodeBase64UrlBytes = (value: string): Uint8Array => {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');

  return fromBase64(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
};

export const encodeBase64Url = (text: string): string => encodeBytesBase64Url(new TextEncoder().encode(text));

export const decodeBase64Url = (value: string): string => new TextDecoder().decode(decodeBase64UrlBytes(value));
