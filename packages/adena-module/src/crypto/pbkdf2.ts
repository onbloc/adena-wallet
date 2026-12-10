import { pbkdf2Async as noblePbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha512 as nobleSha512 } from '@noble/hashes/sha2.js';

import { assert } from '../utils';

export async function getSubtle(): Promise<any | undefined> {
  const g: any = globalThis;
  return g.crypto && g.crypto.subtle;
}

export async function pbkdf2Sha512Subtle(

  subtle: any,
  secret: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  keylen: number,
): Promise<Uint8Array> {
  assert(subtle, 'Argument subtle is falsy');
  assert(typeof subtle === 'object', 'Argument subtle is not of type object');
  assert(typeof subtle.importKey === 'function', 'subtle.importKey is not a function');
  assert(typeof subtle.deriveBits === 'function', 'subtle.deriveBits is not a function');

  return subtle
    .importKey('raw', secret, { name: 'PBKDF2' }, false, ['deriveBits'])
    .then((key: Uint8Array) =>
      subtle
        .deriveBits(
          {
            name: 'PBKDF2',
            salt: salt,
            iterations: iterations,
            hash: { name: 'SHA-512' },
          },
          key,
          keylen * 8,
        )
        .then((buffer: ArrayBuffer) => new Uint8Array(buffer)),
    );
}

export async function pbkdf2Sha512Noble(
  secret: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  keylen: number,
): Promise<Uint8Array> {
  return noblePbkdf2Async(nobleSha512, secret, salt, { c: iterations, dkLen: keylen });
}

/**
 * A pbkdf2 implementation for BIP39. This is not exported at package level and thus a private API.
 */
export async function pbkdf2Sha512(
  secret: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  keylen: number,
): Promise<Uint8Array> {
  const subtle = await getSubtle();
  if (subtle) {
    return pbkdf2Sha512Subtle(subtle, secret, salt, iterations, keylen);
  }
  return pbkdf2Sha512Noble(secret, salt, iterations, keylen);
}
