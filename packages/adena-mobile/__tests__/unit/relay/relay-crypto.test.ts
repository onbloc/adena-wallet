import { hexToBytes } from '@noble/hashes/utils.js';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

import {
  createRelayKeyPair,
  deriveSessionKey,
  openRelayMessage,
  relayTopicOf,
  sealRelayMessage,
} from '../../../src/relay/relay-crypto';

const key = (fill: number): Uint8Array => new Uint8Array(32).fill(fill);

describe('relay crypto', () => {
  it('names a topic by the SHA-256 of its key', () => {
    expect(relayTopicOf(new Uint8Array(32))).toBe('66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925');
  });

  it('opens what it seals, with a fresh nonce each time', () => {
    const body = { type: 'request', id: 'r1', params: { memo: 'héllo' } };
    const first = sealRelayMessage(key(1), body);
    const second = sealRelayMessage(key(1), body);

    expect(first).not.toBe(second);
    expect(openRelayMessage(key(1), first)).toEqual(body);
  });

  it('rejects another key, a tampered message and an unknown envelope', () => {
    const sealed = sealRelayMessage(key(1), { a: 1 });
    const bytes = Uint8Array.from(Buffer.from(sealed, 'base64'));
    const tampered = Uint8Array.from(bytes);

    tampered[tampered.length - 1] ^= 1;
    const versioned = Uint8Array.from(bytes);

    versioned[0] = 1;

    expect(() => openRelayMessage(key(2), sealed)).toThrow();
    expect(() => openRelayMessage(key(1), Buffer.from(tampered).toString('base64'))).toThrow();
    expect(() => openRelayMessage(key(1), Buffer.from(versioned).toString('base64'))).toThrow('Unsupported relay envelope');
  });

  it('derives the same session key on both sides, bound to the pairing key', () => {
    const wallet = createRelayKeyPair();
    const dapp = createRelayKeyPair();
    const walletKey = deriveSessionKey(wallet.privateKey, dapp.publicKey, key(7));

    expect(deriveSessionKey(dapp.privateKey, wallet.publicKey, key(7))).toEqual(walletKey);
    expect(deriveSessionKey(dapp.privateKey, wallet.publicKey, key(8))).not.toEqual(walletKey);
    expect(walletKey).toHaveLength(32);
  });

  // RFC 7748 section 6.1 keys; the expected value is HKDF-SHA256 over the RFC's shared secret, computed with Node's crypto.
  it('matches an independent X25519 + HKDF implementation', () => {
    const alice = hexToBytes('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a');
    const bobPublic = hexToBytes('de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f');

    expect(Buffer.from(deriveSessionKey(alice, bobPublic, new Uint8Array(32))).toString('hex'))
      .toBe('bd59ef171645b765375f27e99c2d9ed6a3ac373c0aac113ce24ba70a381c736a');
  });

  // Web dApps (and scripts/relay-dapp.mjs) use other ChaCha20-Poly1305 implementations.
  it('interoperates with Node crypto in both directions', () => {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('chacha20-poly1305', key(3), nonce, { authTagLength: 16 });
    const sealed = Buffer.concat([cipher.update(JSON.stringify({ from: 'node' }), 'utf8'), cipher.final(), cipher.getAuthTag()]);

    expect(openRelayMessage(key(3), Buffer.concat([Buffer.from([0]), nonce, sealed]).toString('base64'))).toEqual({ from: 'node' });

    const envelope = Buffer.from(sealRelayMessage(key(3), { from: 'app' }), 'base64');
    const decipher = createDecipheriv('chacha20-poly1305', key(3), envelope.subarray(1, 13), { authTagLength: 16 });

    decipher.setAuthTag(envelope.subarray(envelope.length - 16));
    expect(JSON.parse(Buffer.concat([decipher.update(envelope.subarray(13, envelope.length - 16)), decipher.final()]).toString('utf8'))).toEqual({ from: 'app' });
  });
});
