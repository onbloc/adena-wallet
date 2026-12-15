// Ported from @cosmjs/crypto v0.39.0 src/slip10.ts (Apache-2.0, see licenses/cosmjs/LICENSE and NOTICE).
// Changed by Onbloc: secp256k1 only, rebuilt on @noble/curves and @noble/hashes.
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bytesToNumberBE, numberToBytesBE } from '@noble/curves/utils.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha512 } from '@noble/hashes/sha2.js';

import { toAscii } from '../encoding';

const HARDENED_OFFSET = 2 ** 31;
const SECP256K1_SEED_KEY = 'Bitcoin seed';
const SECP256K1_N = secp256k1.Point.CURVE().n;

// Mirrors the methods @cosmjs/ledger-amino reads from a path component.
export class Slip10RawIndex {
  private readonly data: number;

  public constructor(input: number) {
    if (!Number.isInteger(input) || input < 0 || input > 0xffffffff) {
      throw new Error('Input not in uint32 range: ' + input);
    }
    this.data = input;
  }

  public static hardened(hardenedIndex: number): Slip10RawIndex {
    return new Slip10RawIndex(hardenedIndex + HARDENED_OFFSET);
  }

  public static normal(normalIndex: number): Slip10RawIndex {
    return new Slip10RawIndex(normalIndex);
  }

  public isHardened(): boolean {
    return this.data >= HARDENED_OFFSET;
  }

  public toNumber(): number {
    return this.data;
  }

  public toString(): string {
    return this.data.toString();
  }

  public toBytesBigEndian(): Uint8Array {
    return numberToBytesBE(this.data, 4);
  }
}

export interface Slip10Result {
  readonly chainCode: Uint8Array;
  readonly privkey: Uint8Array;
}

function isZero(bytes: Uint8Array): boolean {
  return bytes.every(byte => byte === 0);
}

function isGteN(bytes: Uint8Array): boolean {
  return bytesToNumberBE(bytes) >= SECP256K1_N;
}

// SLIP-0010 private key derivation on secp256k1, ported from @cosmjs/crypto's Slip10.
export class Slip10 {
  public static derivePath(seed: Uint8Array, path: readonly Slip10RawIndex[]): Slip10Result {
    let result = this.master(seed);
    for (const rawIndex of path) {
      result = this.child(result.privkey, result.chainCode, rawIndex);
    }
    return result;
  }

  private static master(seed: Uint8Array): Slip10Result {
    const i = hmac(sha512, toAscii(SECP256K1_SEED_KEY), seed);
    const il = i.slice(0, 32);
    if (isZero(il) || isGteN(il)) {
      return this.master(i);
    }
    return { chainCode: i.slice(32, 64), privkey: il };
  }

  private static child(
    parentPrivkey: Uint8Array,
    parentChainCode: Uint8Array,
    rawIndex: Slip10RawIndex,
  ): Slip10Result {
    const data = rawIndex.isHardened()
      ? new Uint8Array([0x00, ...parentPrivkey, ...rawIndex.toBytesBigEndian()])
      : new Uint8Array([
          ...secp256k1.getPublicKey(parentPrivkey, true),
          ...rawIndex.toBytesBigEndian(),
        ]);
    return this.childImpl(parentPrivkey, parentChainCode, rawIndex, hmac(sha512, parentChainCode, data));
  }

  private static childImpl(
    parentPrivkey: Uint8Array,
    parentChainCode: Uint8Array,
    rawIndex: Slip10RawIndex,
    i: Uint8Array,
  ): Slip10Result {
    const il = i.slice(0, 32);
    const ir = i.slice(32, 64);
    const childKey = numberToBytesBE(
      (bytesToNumberBE(il) + bytesToNumberBE(parentPrivkey)) % SECP256K1_N,
      32,
    );

    if (isGteN(il) || isZero(childKey)) {
      const retry = hmac(
        sha512,
        parentChainCode,
        new Uint8Array([0x01, ...ir, ...rawIndex.toBytesBigEndian()]),
      );
      return this.childImpl(parentPrivkey, parentChainCode, rawIndex, retry);
    }

    return { chainCode: ir, privkey: childKey };
  }
}
