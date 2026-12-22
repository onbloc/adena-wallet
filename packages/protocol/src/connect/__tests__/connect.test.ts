import { describe, expect, it } from 'vitest';

import {
  base64ToBytes,
  buildPairingUri,
  bytesToBase64Url,
  bytesToHex,
  createRelayKeyPair,
  deriveSessionKey,
  hexToBytes,
  OPEN_WALLET_URI,
  openRelayMessage,
  parseWalletMessage,
  randomKey,
  relayOriginOf,
  relayTopicOf,
  sealRelayMessage,
  sessionDeleteTtl,
  ttlUntil,
} from '..';
import vectors from './vectors.json';

describe('crypto', () => {
  it('matches the wallet', () => {
    const pairingKey = hexToBytes(vectors.pairingKey);
    const key = deriveSessionKey(hexToBytes(vectors.dappPrivateKey), hexToBytes(vectors.walletPublicKey), pairingKey);

    expect(relayTopicOf(pairingKey)).toBe(vectors.pairingTopic);
    expect(bytesToHex(key)).toBe(vectors.sessionKey);
    expect(relayTopicOf(key)).toBe(vectors.sessionTopic);
    expect(openRelayMessage(key, vectors.sealed)).toEqual(vectors.body);
    expect(sealRelayMessage(key, vectors.body, base64ToBytes(vectors.sealed).slice(1, 13))).toBe(vectors.sealed);
  });

  it('refuses another key, a changed message and a low-order public key', () => {
    const bytes = base64ToBytes(vectors.sealed);

    bytes[bytes.length - 1] ^= 1;
    expect(() => openRelayMessage(randomKey(), vectors.sealed)).toThrow();
    expect(() => openRelayMessage(hexToBytes(vectors.sessionKey), btoa(String.fromCharCode(...bytes)))).toThrow();
    expect(() => deriveSessionKey(createRelayKeyPair().privateKey, new Uint8Array(32), randomKey())).toThrow();
  });

  it('seals a message as large as the relay takes', () => {
    const key = randomKey();
    const body = { text: 'a'.repeat(70_000) };

    expect(openRelayMessage(key, sealRelayMessage(key, body))).toEqual(body);
  });
});

describe('links', () => {
  it('builds the pairing link', () => {
    const pairingKey = hexToBytes(vectors.pairingKey);
    const publicKey = hexToBytes(vectors.dappPublicKey);
    const uri = buildPairingUri({ pairingKey, publicKey, expiresAt: 1765263600000 });

    expect(uri).toBe(`adena://pair?v=1&key=${bytesToBase64Url(pairingKey)}&pub=${bytesToBase64Url(publicKey)}&expiresAt=1765263600000`);
    expect(OPEN_WALLET_URI).toBe('adena://open');
  });

  it.each([
    ['https://gnoswap.io', 'adena-relay://gnoswap.io'],
    ['https://App.Example.com:443/path?q=1', 'adena-relay://app.example.com'],
    ['https://localhost:5173', 'adena-relay://localhost:5173'],
  ])('names the relay origin of %s', (url, origin) => {
    expect(relayOriginOf(url)).toBe(origin);
  });

  it('refuses a relay origin for http', () => {
    expect(() => relayOriginOf('http://localhost:3000')).toThrow();
  });
});

describe('messages', () => {
  const response = { requestId: 'a', status: 'failure', error: { code: 'USER_REJECTED', message: 'no' } };

  it('reads what the wallet sends', () => {
    expect(parseWalletMessage({ type: 'response', id: 'a', response })).toEqual({ type: 'response', id: 'a', response });
    expect(parseWalletMessage({ type: 'pair_response', id: 'a', response: { requestId: 'a', status: 'success' }, publicKey: 'k', expiresAt: 1 }))
      .toEqual({ type: 'pair_response', id: 'a', response: { requestId: 'a', status: 'success' }, publicKey: 'k', expiresAt: 1 });
    expect(parseWalletMessage({ type: 'session_delete', id: 'a' })).toEqual({ type: 'session_delete', id: 'a' });
  });

  it.each([
    null,
    'text',
    { type: 'request', id: 'a', response },
    { type: 'response', id: 'b', response },
    { type: 'response', id: 'a' },
    { type: 'response', id: 'a', response: { requestId: 'a', status: 'maybe' } },
  ])('ignores %j', (body) => {
    expect(parseWalletMessage(body)).toBeNull();
  });
});

describe('lifetimes', () => {
  it('stays within what the relay takes', () => {
    expect(ttlUntil(5 * 60_000, 0)).toBe(300);
    expect(ttlUntil(1, 0)).toBe(10);
    expect(sessionDeleteTtl(3_000, 0)).toBe(303);
    expect(sessionDeleteTtl(7 * 24 * 60 * 60_000, 0)).toBe(604_800);
  });
});
