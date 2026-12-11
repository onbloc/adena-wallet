import { Wallet } from '@gnolang/tm2-js-client';

import { fromHex, toHex, toUtf8 } from '../encoding';
import { Secp256k1 } from './secp256k1';
import { sha256 } from './sha';

const PRIVKEY = fromHex('e8f32e723decf4051aefac8e2c93c9c5b214313817cdb01a1494b917c8436b35');
const PUBKEY_UNCOMPRESSED
  = '0439a36013301597daef41fbe593a02cc513d0b55527ec2df1050e2e8ff49c85c23cbe7ded0e7ce6a594896b8f62888fdbc5c8821305e2ea42bf01e37300116281';
const PUBKEY_COMPRESSED = '0339a36013301597daef41fbe593a02cc513d0b55527ec2df1050e2e8ff49c85c2';
const MESSAGE = toUtf8('adena');
const SIGNATURE
  = 'a62ceaf53380e0b97200092230700fba86ee56d8575e9abd263cf5909632b6ab52add3bc42301acdb3948e6eaa450bcfadc06740cfec55450dff811e2140ea71';
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

function toHighS(signature: Uint8Array): Uint8Array {
  const s = BigInt('0x' + toHex(signature.slice(32)));
  return new Uint8Array([...signature.slice(0, 32), ...fromHex((N - s).toString(16).padStart(64, '0'))]);
}

describe('Secp256k1', () => {
  it('makes an uncompressed keypair', () => {
    expect(toHex(Secp256k1.makeKeypair(PRIVKEY).pubkey)).toBe(PUBKEY_UNCOMPRESSED);
  });

  it('rejects invalid private keys', () => {
    expect(() => Secp256k1.makeKeypair(new Uint8Array(31))).toThrow();
    expect(() => Secp256k1.makeKeypair(new Uint8Array(32))).toThrow();
    expect(() => Secp256k1.makeKeypair(fromHex('ff'.repeat(32)))).toThrow();
  });

  it('compresses and uncompresses idempotently', () => {
    const uncompressed = fromHex(PUBKEY_UNCOMPRESSED);
    const compressed = fromHex(PUBKEY_COMPRESSED);
    expect(toHex(Secp256k1.compressPubkey(uncompressed))).toBe(PUBKEY_COMPRESSED);
    expect(toHex(Secp256k1.compressPubkey(compressed))).toBe(PUBKEY_COMPRESSED);
    expect(toHex(Secp256k1.uncompressPubkey(compressed))).toBe(PUBKEY_UNCOMPRESSED);
    expect(() => Secp256k1.compressPubkey(new Uint8Array(64))).toThrow('Invalid pubkey length');
  });

  it('creates a deterministic low-S r||s signature', () => {
    expect(toHex(Secp256k1.createSignature(sha256(MESSAGE), PRIVKEY))).toBe(SIGNATURE);
  });

  it('signs byte-identically to the tm2-js-client signer', async () => {
    const wallet = await Wallet.fromPrivateKey(PRIVKEY);
    const tm2Signature = await wallet.getSigner().signData(MESSAGE);
    expect(toHex(tm2Signature)).toBe(SIGNATURE);
  });

  it('verifies signatures, including the high-S form', () => {
    const hash = sha256(MESSAGE);
    const signature = fromHex(SIGNATURE);
    expect(Secp256k1.verifySignature(signature, hash, fromHex(PUBKEY_COMPRESSED))).toBe(true);
    expect(Secp256k1.verifySignature(signature, hash, fromHex(PUBKEY_UNCOMPRESSED))).toBe(true);
    expect(Secp256k1.verifySignature(toHighS(signature), hash, fromHex(PUBKEY_COMPRESSED))).toBe(true);
    expect(Secp256k1.verifySignature(signature, sha256(toUtf8('other')), fromHex(PUBKEY_COMPRESSED))).toBe(false);
  });

  it('rejects empty or oversized message hashes', () => {
    expect(() => Secp256k1.createSignature(new Uint8Array(0), PRIVKEY)).toThrow('must not be empty');
    expect(() => Secp256k1.createSignature(new Uint8Array(33), PRIVKEY)).toThrow('must not exceed 32 bytes');
  });
});
