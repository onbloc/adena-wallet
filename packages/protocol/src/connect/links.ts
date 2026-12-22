import { ADENA_SCHEME, OPEN_HOST, PAIR_HOST, RELAY_ORIGIN_SCHEME, RELAY_PROTOCOL_VERSION } from './constants';
import { bytesToBase64Url } from './encoding';

export interface PairingLink {
  pairingKey: Uint8Array;
  /** The dApp's X25519 key; the wallet refuses a proposal that names another one. */
  publicKey: Uint8Array;
  expiresAt: number;
}

/** Shown as a QR code, or opened on the phone that has the wallet. */
export const buildPairingUri = ({ pairingKey, publicKey, expiresAt }: PairingLink): string =>
  `${ADENA_SCHEME}://${PAIR_HOST}?v=${RELAY_PROTOCOL_VERSION}&key=${bytesToBase64Url(pairingKey)}&pub=${bytesToBase64Url(publicKey)}&expiresAt=${expiresAt}`;

/** Names no session: a topic is the only secret needed to publish on it, and other apps can see a link. */
export const OPEN_WALLET_URI = `${ADENA_SCHEME}://${OPEN_HOST}`;

/**
 * Origin a wallet signs into a `sign-arbitrary` proof asked for over the relay by the page at `url`
 * (`https://app.example.com` -> `adena-relay://app.example.com`). The scheme differs from the page's own because the
 * wallet knows the site only from what it declared when it paired. Throws when `url` is not https.
 */
export const relayOriginOf = (url: string): string => {
  const { protocol, host } = new URL(url);

  if (protocol !== 'https:') {
    throw new Error('A relay origin is made from an https URL');
  }

  return `${RELAY_ORIGIN_SCHEME}://${host}`;
};
