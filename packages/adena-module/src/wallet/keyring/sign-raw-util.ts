import { Secp256k1, sha256 } from '../../crypto';

// Shared signing primitive for private-key-holding keyrings.
// Matches tm2 KeySigner.signData byte-for-byte so that Gno regression stays bit-equal.
// See tm2-js-client KeySigner.signData for the reference flow.
export async function signRawWithPrivateKey(
  bytes: Uint8Array,
  privateKey: Uint8Array,
): Promise<Uint8Array> {
  const digest = sha256(bytes);
  return Secp256k1.createSignature(digest, privateKey);
}
