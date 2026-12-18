import { KeyPair } from './key-pair';

export const SignerKind = {
  LEDGER: 'ledger',
} as const;

export type SignerKind = (typeof SignerKind)[keyof typeof SignerKind];

// Signs for a key the app cannot read. `signBytes` gets the canonical (amino JSON) sign bytes, hashes them with
// SHA-256 on the device and returns the 64-byte r||s signature.
export interface TransactionSigner {
  readonly kind: SignerKind;
  // 33-byte compressed secp256k1 public key.
  readonly publicKey: Uint8Array;
  signBytes(signBytes: Uint8Array): Promise<Uint8Array>;
}

// A software key pair keeps signing locally, exactly as before; a hardware account passes a TransactionSigner.
export type SigningKey = KeyPair | TransactionSigner;

export const isTransactionSigner = (key: SigningKey): key is TransactionSigner =>
  typeof (key as Partial<TransactionSigner>).signBytes === 'function';
