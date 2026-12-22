import { buildCallbackUrl } from '../../../src/deeplink/dapp-protocol';
import { DappResponseStatus } from '../../../src/domain/dapp';
import { createRelayKeyPair, relayTopicOf } from '../../../src/relay/relay-crypto';
import {
  isRelayCallbackUrl,
  isRelayPairingUrl,
  parseRelayCallbackUrl,
  parseRelayPairingUrl,
  parseRelayProposal,
  relayCallbackUrl,
  responseTtl,
  sessionDeleteTtl,
} from '../../../src/relay/relay-protocol';

const NOW = 1_765_000_000_000;
const KEY = new Uint8Array(32).fill(9);
const KEY_PARAM = Buffer.from(KEY).toString('base64url');
const PEER = createRelayKeyPair().publicKey;
const PUB = `pub=${Buffer.from(PEER).toString('base64url')}`;
// All-zero is a low-order X25519 point: the shared secret would be predictable.
const LOW_ORDER = Buffer.alloc(32).toString('base64url');
const pairingUrl = (params: string): string => `adena://pair?${params}`;

describe('pairing links', () => {
  it('reads the key, topic and deadline', () => {
    const url = pairingUrl(`v=1&key=${KEY_PARAM}&${PUB}&expiresAt=${NOW + 60_000}`);

    expect(isRelayPairingUrl(url)).toBe(true);
    expect(parseRelayPairingUrl(url, NOW)).toEqual({ key: KEY, topic: relayTopicOf(KEY), peerPublicKey: PEER, expiresAt: NOW + 60_000 });
  });

  it('accepts a code from a clock running up to 5 minutes ahead, capped at 5 minutes', () => {
    const url = pairingUrl(`v=1&key=${KEY_PARAM}&${PUB}&expiresAt=${NOW + 10 * 60_000}`);

    expect(parseRelayPairingUrl(url, NOW).expiresAt).toBe(NOW + 5 * 60_000);
  });

  it('accepts only the exact pair host', () => {
    expect(isRelayPairingUrl('adena://pairing?v=1')).toBe(false);
    expect(isRelayPairingUrl('adena://pair.evil?v=1')).toBe(false);
    expect(isRelayPairingUrl('adena://request?payload=x')).toBe(false);
  });

  it.each([
    ['an unknown version', `v=2&key=${KEY_PARAM}&${PUB}&expiresAt=${NOW + 1000}`, 'Unsupported pairing version'],
    ['a missing key', `v=1&${PUB}&expiresAt=${NOW + 1000}`, 'key is missing'],
    ['a short key', `v=1&key=${Buffer.alloc(16).toString('base64url')}&${PUB}&expiresAt=${NOW + 1000}`, 'key must be 32 bytes'],
    ['no dApp public key', `v=1&key=${KEY_PARAM}&expiresAt=${NOW + 1000}`, 'pub is missing'],
    ['a low-order dApp public key', `v=1&key=${KEY_PARAM}&pub=${LOW_ORDER}&expiresAt=${NOW + 1000}`, 'pub is not a usable X25519 key'],
    ['a deadline too far ahead', `v=1&key=${KEY_PARAM}&${PUB}&expiresAt=${NOW + 10 * 60_000 + 1}`, 'expiresAt must be within 5 minutes'],
    ['no deadline', `v=1&key=${KEY_PARAM}&${PUB}`, 'expiresAt must be within 5 minutes'],
    ['an expired code', `v=1&key=${KEY_PARAM}&${PUB}&expiresAt=${NOW - 1}`, 'This QR code has expired'],
  ])('rejects %s', (_, params, message) => {
    expect(() => parseRelayPairingUrl(pairingUrl(params), NOW)).toThrow(message);
  });
});

describe('pairing proposals', () => {
  const proposal = {
    type: 'pair_proposal',
    id: 'p1',
    publicKey: KEY_PARAM,
    dapp: { name: 'GnoSwap', url: 'https://GnoSwap.io/swap', icon: 'https://gnoswap.io/icon.png' },
    chainId: 'gnoland1',
    expiresAt: NOW + 60_000,
  };

  it('takes the origin from the https dApp URL', () => {
    expect(parseRelayProposal(proposal, NOW)).toEqual({
      id: 'p1',
      publicKey: KEY,
      dapp: proposal.dapp,
      origin: 'https://gnoswap.io',
      chainId: 'gnoland1',
      expiresAt: NOW + 60_000,
    });
  });

  it('caps the deadline at the pairing lifetime', () => {
    expect(parseRelayProposal({ ...proposal, expiresAt: NOW + 3_600_000 }, NOW).expiresAt).toBe(NOW + 5 * 60_000);
  });

  it.each([
    ['another type', { ...proposal, type: 'request' }, 'Not a pairing proposal'],
    ['a plain http app', { ...proposal, dapp: { ...proposal.dapp, url: 'http://gnoswap.io' } }, 'dapp.url must be an https URL'],
    ['no app name', { ...proposal, dapp: { url: 'https://gnoswap.io' } }, 'dapp.name is required'],
    ['a bad public key', { ...proposal, publicKey: 'abc' }, 'publicKey must be 32 bytes'],
    ['a low-order public key', { ...proposal, publicKey: LOW_ORDER }, 'publicKey is not a usable X25519 key'],
    ['an expired proposal', { ...proposal, expiresAt: NOW - 1 }, 'This connection request has expired'],
    ['not an object', 'proposal', 'message must be an object'],
  ])('rejects %s', (_, body, message) => {
    expect(() => parseRelayProposal(body, NOW)).toThrow(message);
  });
});

describe('session_delete lifetime', () => {
  const DAY = 24 * 60 * 60 * 1000;

  it.each([
    ['a whole session', 7 * DAY, 604800],
    ['no more than the relay allows', 8 * DAY, 604800],
    ['no more than the relay allows once the clock skew is added', 7 * DAY - 299_000, 604800],
    ['the clock skew on top of the session', DAY, 86700],
    ['a part second, rounded up', DAY - 999, 86700],
    ['the clock skew past a session about to expire', 3000, 303],
  ])('keeps %s', (_, left, ttl) => {
    expect(sessionDeleteTtl(NOW + left, NOW)).toBe(ttl);
  });
});

describe('response lifetime', () => {
  const DAY = 24 * 60 * 60 * 1000;

  it.each([
    ['5 minutes without a request deadline', undefined, 300],
    ['at least 5 minutes past the deadline', NOW - 60_000, 300],
    ['until the request expires plus the clock skew, rounded up', NOW + 600_001, 901],
    ['a day and the clock skew for the longest request', NOW + DAY, 86700],
    ['no more than the relay allows', NOW + 8 * DAY, 604800],
  ])('keeps %s', (_, expiresAt, ttl) => {
    expect(responseTtl(expiresAt, NOW)).toBe(ttl);
  });
});

describe('relay callbacks', () => {
  const topic = relayTopicOf(KEY);

  it('round-trips an answer built like a deep link callback', () => {
    const response = { requestId: 'r1', status: DappResponseStatus.SUCCESS, data: { hash: 'ABC' } };
    const url = buildCallbackUrl(relayCallbackUrl(topic), response);

    expect(isRelayCallbackUrl(url)).toBe(true);
    expect(parseRelayCallbackUrl(url)).toEqual({ topic, response });
  });

  it('ignores other links and malformed topics', () => {
    expect(parseRelayCallbackUrl('https://app.example/cb#response=x')).toBeNull();
    expect(parseRelayCallbackUrl(`${relayCallbackUrl('abc')}#response=x`)).toBeNull();
    // Only the fragment carries an answer.
    expect(parseRelayCallbackUrl(`${relayCallbackUrl(topic)}?response=eyJ9`)).toBeNull();
    expect(parseRelayCallbackUrl(relayCallbackUrl(topic))).toBeNull();
  });
});
