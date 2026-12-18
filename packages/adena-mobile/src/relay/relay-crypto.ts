import { fromBase64, toBase64 } from '@cosmjs/encoding';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import { randomBytes } from '../utils/id';

// Relay crypto: envelope = 0x00 || nonce(12) || ChaCha20-Poly1305(key, nonce, UTF-8 JSON), base64.
export const RELAY_KEY_BYTES = 32;

const ENVELOPE_TYPE = 0;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const SESSION_INFO = utf8ToBytes('adena-relay-session-v1');

export interface RelayKeyPair {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
}

export const relayTopicOf = (key: Uint8Array): string => bytesToHex(sha256(key));

export const createRelayKeyPair = (): RelayKeyPair => {
  const privateKey = x25519.utils.randomSecretKey();

  return { privateKey, publicKey: x25519.getPublicKey(privateKey) };
};

// Rejects low-order points, which would make the shared secret predictable (noble throws on them).
export const isUsableRelayPublicKey = (publicKey: Uint8Array): boolean => {
  try {
    x25519.getSharedSecret(x25519.utils.randomSecretKey(), publicKey);
    return true;
  }
  catch {
    return false;
  }
};

// Both peers derive the same key; the pairing key as salt binds it to the scanned QR.
export const deriveSessionKey = (privateKey: Uint8Array, peerPublicKey: Uint8Array, pairingKey: Uint8Array): Uint8Array =>
  hkdf(sha256, x25519.getSharedSecret(privateKey, peerPublicKey), pairingKey, SESSION_INFO, RELAY_KEY_BYTES);

export const sealRelayMessage = (key: Uint8Array, body: unknown): string => {
  const nonce = randomBytes(NONCE_BYTES);
  const sealed = chacha20poly1305(key, nonce).encrypt(utf8ToBytes(JSON.stringify(body)));
  const envelope = new Uint8Array(1 + NONCE_BYTES + sealed.length);

  envelope[0] = ENVELOPE_TYPE;
  envelope.set(nonce, 1);
  envelope.set(sealed, 1 + NONCE_BYTES);
  return toBase64(envelope);
};

// The relay's default cap on one message, counted in base64 characters.
export const RELAY_MAX_MESSAGE_CHARS = 96 * 1024;

// Length of sealRelayMessage(key, body), without sealing it.
export const sealedRelayLength = (body: unknown): number =>
  4 * Math.ceil((1 + NONCE_BYTES + utf8ToBytes(JSON.stringify(body)).length + TAG_BYTES) / 3);

// Throws when the message is not ours to read (wrong key, tampered or malformed).
export const openRelayMessage = (key: Uint8Array, message: string): unknown => {
  const envelope = fromBase64(message);

  if (envelope.length <= 1 + NONCE_BYTES || envelope[0] !== ENVELOPE_TYPE) {
    throw new Error('Unsupported relay envelope');
  }

  const opened = chacha20poly1305(key, envelope.subarray(1, 1 + NONCE_BYTES)).decrypt(envelope.subarray(1 + NONCE_BYTES));

  return JSON.parse(new TextDecoder().decode(opened));
};
