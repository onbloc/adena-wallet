import { secp256k1 } from '@noble/curves/secp256k1.js';

export interface Secp256k1Keypair {
  readonly pubkey: Uint8Array;
  readonly privkey: Uint8Array;
}

function assertMessageHash(messageHash: Uint8Array): void {
  if (messageHash.length === 0) {
    throw new Error('Message hash must not be empty');
  }
  if (messageHash.length > 32) {
    throw new Error('Message hash length must not exceed 32 bytes');
  }
}

export class Secp256k1 {
  /** Returns the keypair for a 32-byte private key; the pubkey is uncompressed (65 bytes). */
  public static makeKeypair(privkey: Uint8Array): Secp256k1Keypair {
    if (privkey.length !== 32 || !secp256k1.utils.isValidSecretKey(privkey)) {
      throw new Error('input data is not a valid secp256k1 private key');
    }
    return { privkey, pubkey: secp256k1.getPublicKey(privkey, false) };
  }

  /** Signs a message hash (RFC 6979, low-S) and returns the 64-byte `r || s` signature. */
  public static createSignature(messageHash: Uint8Array, privkey: Uint8Array): Uint8Array {
    assertMessageHash(messageHash);
    return secp256k1.sign(messageHash, privkey, { prehash: false, lowS: true, format: 'compact' });
  }

  /** Verifies a 64-byte `r || s` signature over a message hash. High-S signatures are accepted. */
  public static verifySignature(
    signature: Uint8Array,
    messageHash: Uint8Array,
    pubkey: Uint8Array,
  ): boolean {
    assertMessageHash(messageHash);
    if (signature.length !== 64) {
      throw new Error('Invalid signature length');
    }
    return secp256k1.verify(signature, messageHash, pubkey, {
      prehash: false,
      lowS: false,
      format: 'compact',
    });
  }

  public static compressPubkey(pubkey: Uint8Array): Uint8Array {
    switch (pubkey.length) {
      case 33:
        return pubkey;
      case 65:
        return secp256k1.Point.fromBytes(pubkey).toBytes(true);
      default:
        throw new Error('Invalid pubkey length');
    }
  }

  public static uncompressPubkey(pubkey: Uint8Array): Uint8Array {
    switch (pubkey.length) {
      case 33:
        return secp256k1.Point.fromBytes(pubkey).toBytes(false);
      case 65:
        return pubkey;
      default:
        throw new Error('Invalid pubkey length');
    }
  }
}
