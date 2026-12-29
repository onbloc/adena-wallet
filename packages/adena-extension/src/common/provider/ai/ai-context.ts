import type { AdenaAi, TransactionRequest, WalletIdentity } from '@adena-wallet/ai-sdk';
import type { ChatSession } from '@common/ai/chat-session';
import type { SavedAddressList } from '@common/ai/saved-addresses';
import type { AiTransactionFee } from '@common/ai/sign-ai-transaction';
import { createContext } from 'react';

/** The parts that need a signed-in account; null until one is usable. */
export interface AiAccount {
  key: string;
  identity: WalletIdentity;
  ai: AdenaAi;
  session: ChatSession;
  /** Reads the names and addresses kept on this device. */
  loadSavedAddresses: () => Promise<SavedAddressList>;
}

export interface AiSendTransactionOptions {
  fee: AiTransactionFee;
  threadId?: string;
  /** Stops it until the broadcast starts. */
  signal: AbortSignal;
}

export type AiLoginState
  = | 'ready'
    | 'checking'
    /** A Ledger account has to confirm on the device first. */
    | 'device_required'
    | 'device_waiting';

export interface AiContextProps {
  /** This build has an AI service. */
  available: boolean;
  /** The stored settings have been read. */
  loaded: boolean;
  labsEnabled: boolean;
  /** AI mode is on, and the selected account can use it and agreed to it. */
  active: boolean;
  /** AI mode is on, but the selected account has not agreed yet. */
  consentRequired: boolean;
  unsupportedReason: string | null;
  isSupportedNetwork: boolean;
  account: AiAccount | null;
  login: AiLoginState;
  loginError: string | null;
  setLabsEnabled: (enabled: boolean) => Promise<void>;
  setMode: (enabled: boolean) => Promise<void>;
  /** Records that the selected account agreed. Until then nothing calls the service for it. */
  giveConsent: () => Promise<void>;
  /** Signs in with the Ledger; call it for a click only. */
  connectDevice: () => Promise<void>;
  /** Signs and sends a proposal here; call it for a click only. Throws when nothing was sent. */
  sendTransaction: (request: TransactionRequest, options: AiSendTransactionOptions) => Promise<void>;
}

const noop = async (): Promise<void> => undefined;

export const AiContext = createContext<AiContextProps>({
  available: false,
  loaded: true,
  labsEnabled: false,
  active: false,
  consentRequired: false,
  unsupportedReason: null,
  isSupportedNetwork: false,
  account: null,
  login: 'ready',
  loginError: null,
  setLabsEnabled: noop,
  setMode: noop,
  giveConsent: noop,
  connectDevice: noop,
  sendTransaction: noop,
});
