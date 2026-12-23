import type { DappMetadata, RequestMethod, WalletResponse } from '@adena-wallet/protocol/connect';

import type { SignedArbitraryData } from '../core/types/arbitrary.types';
import type { RelaySocketFactory } from './relay-client';
import type { MobileStorage } from './storage';

export interface AdenaMobileOptions {
  /** Relay both sides meet on: `ADENA_RELAY_URL` for released wallets, `ADENA_DEV_RELAY_URL` for QA builds. */
  relayUrl?: string;
  /** How the wallet names this site. `url` defaults to the page's origin and must be https. */
  dapp: Omit<DappMetadata, 'url'> & { url?: string };
  /** Overrides how a link is opened, by default by navigating to it. */
  openLink?: (url: string) => void;
  /** Overrides whether the wallet is on this device, by default whether this is a mobile browser. */
  isSameDevice?: () => boolean;
  /** Shared by the site's tabs; `localStorage` by default. Holds the session key. */
  storage?: MobileStorage;
  /** Private to this tab; `sessionStorage` by default. Holds the pairing and the requests that wait. */
  tabStorage?: MobileStorage;
  createSocket?: RelaySocketFactory;
}

export interface MobileAccount {
  address: string;
  /** As the wallet sent it: the account's compressed public key, base64. */
  publicKey?: string;
  /** Network the account was connected on. */
  chainId: string;
  expiresAt: number;
}

export interface MobilePairing {
  /** Content of the QR code; on the wallet's own device, the link that opens it. */
  uri: string;
  expiresAt: number;
  sameDevice: boolean;
}

export interface MobileRequest {
  id: string;
  method: RequestMethod;
  expiresAt: number;
  /** False until the relay confirmed it. The wallet may already have it when only the confirmation was lost. */
  sent: boolean;
}

export interface MobileState {
  status: 'disconnected' | 'connecting' | 'connected';
  account: MobileAccount | null;
  /** Set once the wallet can answer the pairing, until it does. */
  pairing: MobilePairing | null;
  /** Requests of this tab that wait for the wallet, oldest first. */
  requests: readonly MobileRequest[];
  /**
   * Link that opens the wallet for what is waiting, or null. Set only when the wallet is on this device: bind it to a
   * button, as a browser may block the link the SDK opens by itself.
   */
  walletLink: string | null;
}

export interface ConnectOptions {
  /** Network to connect on; the wallet's selected one when left out. */
  chainId?: string;
}

export interface RequestOptions {
  /** Network to sign for; the connected one when left out. */
  chainId?: string;
  /** How long the user has to answer, up to 23 hours 55 minutes. */
  expiresInMs?: number;
}

export interface SignTransactionResult {
  /** Base64 of the encoded, signed transaction. */
  signedTx: string;
  address: string;
}

export interface SignAndBroadcastResult {
  hash: string;
  height?: string;
  committed?: boolean;
}

export type SignArbitraryResult = SignedArbitraryData;

/** Answer to a request made before the page was reloaded, when no promise waits for it any more. */
export interface ResumedAnswer {
  request: MobileRequest;
  response: WalletResponse;
}

export type ResumedAnswerListener = (answer: ResumedAnswer) => void;
