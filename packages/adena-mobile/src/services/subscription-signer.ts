import { Secp256k1, sha256 } from '@cosmjs/crypto';
import { toBase64 } from '@cosmjs/encoding';

import { KeyAccount } from '../domain/account';
import { KeyringSession } from './keyring-session';

export interface SubscriptionProof {
  // Base64 33-byte compressed secp256k1 public key.
  publicKey: string;
  // Base64 64-byte r||s over SHA-256 of the proof message.
  signature: string;
}

export interface SubscriptionSigner {
  // Null while the wallet is locked.
  sign(account: KeyAccount, message: string): Promise<SubscriptionProof | null>;
}

export class KeyringSubscriptionSigner implements SubscriptionSigner {
  constructor(private readonly session: KeyringSession) {}

  async sign(account: KeyAccount, message: string): Promise<SubscriptionProof | null> {
    if (!this.session.isUnlocked()) {
      return null;
    }

    return this.session.withKeyPair(account.keyringId, account.hdIndex, async (keyPair) => {
      const signature = await Secp256k1.createSignature(sha256(new TextEncoder().encode(message)), keyPair.privateKey);

      return { publicKey: toBase64(keyPair.publicKey), signature: toBase64(new Uint8Array([...signature.r(32), ...signature.s(32)])) };
    }).catch(() => null);
  }
}

export const NO_SUBSCRIPTION_SIGNER: SubscriptionSigner = { sign: async () => null };
