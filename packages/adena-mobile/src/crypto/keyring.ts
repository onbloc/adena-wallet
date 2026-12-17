import { fromBase64, fromHex, toHex } from '@cosmjs/encoding';

import { AppError, AppErrorCode } from '../core/errors';
import { deriveKeyPair, isHdIndex, KeyPair, keyPairFromPrivateKey, wipeKeyPair } from './key-pair';
import { mnemonicToSeed, normalizeMnemonic } from './mnemonic';

export const KeyringType = {
  HD_WALLET: 'HD_WALLET',
  PRIVATE_KEY: 'PRIVATE_KEY',
  // Keys stay on a Ledger device; the vault keeps only the public keys of the accounts picked from it.
  LEDGER: 'LEDGER',
} as const;

export type KeyringType = (typeof KeyringType)[keyof typeof KeyringType];

// Secret keyring material. Only ever persisted inside the encrypted vault.
export type KeyringRecord
  // `seed` caches the BIP39 seed (hex) so unlocking skips PBKDF2; older records may lack it.
  // `hdIndexes` lists the indexes the phrase has accounts at. With `hdIndexesTracked` it is the committed layout: every
  // add and removal writes it first and unlock makes the account list follow it. Older records may lack it (index 0)
  // or hold only the indexes picked on import; unlock records the list into those once.
  = | { id: string; type: typeof KeyringType.HD_WALLET; mnemonic: string; seed?: string; hdIndexes?: number[]; hdIndexesTracked?: boolean; createdAt: number }
    | { id: string; type: typeof KeyringType.PRIVATE_KEY; privateKey: string; createdAt: number }
    | LedgerKeyringRecord;

export interface LedgerKeyringAccount {
  hdIndex: number;
  // Base64 33-byte compressed secp256k1 public key read from the device.
  publicKey: string;
}

// No secret: the accounts are kept so they can be rebuilt (e.g. after an iOS reinstall) without the device.
export interface LedgerKeyringRecord {
  id: string;
  type: typeof KeyringType.LEDGER;
  createdAt: number;
  accounts: LedgerKeyringAccount[];
  deviceName?: string;
  // Bluetooth id of the device the accounts were read from, tried first when signing.
  deviceId?: string;
}

export interface Keyring {
  readonly id: string;
  readonly type: KeyringType;
  // hdIndex is ignored by single-key keyrings. Ledger keyrings hold no private key and always throw.
  deriveKeyPair(hdIndex: number): Promise<KeyPair>;
  // Compressed public key of the account at hdIndex.
  getPublicKey(hdIndex: number): Promise<Uint8Array>;
  destroy(): void;
}

export const LEDGER_PRIVATE_KEY_MESSAGE = 'Ledger keys never leave the device. Sign with your Ledger instead.';

const publicKeyOf = async (keyring: Keyring, hdIndex: number): Promise<Uint8Array> => {
  const keyPair = await keyring.deriveKeyPair(hdIndex);
  const publicKey = Uint8Array.from(keyPair.publicKey);

  wipeKeyPair(keyPair);
  return publicKey;
};

export class HDKeyring implements Keyring {
  readonly type = KeyringType.HD_WALLET;
  private seed: Uint8Array | null = null;

  constructor(readonly id: string, private readonly mnemonic: string, seedHex?: string) {
    this.seed = seedHex ? fromHex(seedHex) : null;
  }

  async deriveKeyPair(hdIndex: number): Promise<KeyPair> {
    if (!this.seed) {
      this.seed = await mnemonicToSeed(this.mnemonic);
    }

    return deriveKeyPair(this.seed, hdIndex);
  }

  getPublicKey(hdIndex: number): Promise<Uint8Array> {
    return publicKeyOf(this, hdIndex);
  }

  getMnemonic(): string {
    return normalizeMnemonic(this.mnemonic);
  }

  destroy(): void {
    this.seed?.fill(0);
    this.seed = null;
  }
}

export class PrivateKeyKeyring implements Keyring {
  readonly type = KeyringType.PRIVATE_KEY;
  private readonly privateKey: Uint8Array;

  constructor(readonly id: string, privateKeyHex: string) {
    this.privateKey = fromHex(privateKeyHex.replace(/^0x/, ''));
  }

  async deriveKeyPair(): Promise<KeyPair> {
    return keyPairFromPrivateKey(this.privateKey);
  }

  getPublicKey(): Promise<Uint8Array> {
    return publicKeyOf(this, 0);
  }

  destroy(): void {
    this.privateKey.fill(0);
  }
}

export class LedgerKeyring implements Keyring {
  readonly type = KeyringType.LEDGER;
  private readonly publicKeys: Map<number, string>;

  constructor(readonly id: string, accounts: LedgerKeyringAccount[], readonly deviceId?: string) {
    this.publicKeys = new Map(accounts.map(account => [account.hdIndex, account.publicKey]));
  }

  async deriveKeyPair(): Promise<KeyPair> {
    throw new AppError(AppErrorCode.INVALID_REQUEST, LEDGER_PRIVATE_KEY_MESSAGE);
  }

  async getPublicKey(hdIndex: number): Promise<Uint8Array> {
    const publicKey = this.publicKeys.get(hdIndex);

    if (!publicKey) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'This Ledger account was not added');
    }

    return fromBase64(publicKey);
  }

  hasPublicKey(publicKey: string): boolean {
    return [...this.publicKeys.values()].includes(publicKey);
  }

  destroy(): void {
    // Nothing secret to wipe.
  }
}

// Unknown types fail instead of being read as another kind of key.
export const keyringFromRecord = (record: KeyringRecord): Keyring => {
  switch (record.type) {
    case KeyringType.HD_WALLET:
      return new HDKeyring(record.id, record.mnemonic, record.seed);
    case KeyringType.PRIVATE_KEY:
      return new PrivateKeyKeyring(record.id, record.privateKey);
    case KeyringType.LEDGER:
      return new LedgerKeyring(record.id, record.accounts, record.deviceId);
    default:
      throw new AppError(AppErrorCode.INVALID_REQUEST, `Unsupported keyring type ${(record as { type?: unknown }).type}`);
  }
};

// A compressed secp256k1 key: 33 bytes starting with 0x02 or 0x03.
export const isCompressedPublicKey = (publicKey: string): boolean => {
  try {
    const bytes = fromBase64(publicKey);

    return bytes.length === 33 && (bytes[0] === 2 || bytes[0] === 3);
  }
  catch {
    return false;
  }
};

export const isValidLedgerAccounts = (accounts: unknown): accounts is LedgerKeyringAccount[] => {
  if (!Array.isArray(accounts) || accounts.length === 0) {
    return false;
  }

  const indexes = new Set<number>();
  const keys = new Set<string>();

  for (const account of accounts as Partial<LedgerKeyringAccount>[]) {
    if (!account || !isHdIndex(account.hdIndex) || typeof account.publicKey !== 'string' || !isCompressedPublicKey(account.publicKey)) {
      return false;
    }

    indexes.add(account.hdIndex);
    keys.add(account.publicKey);
  }

  return indexes.size === accounts.length && keys.size === accounts.length;
};

// The valid, distinct HD indexes a phrase keyring recorded, in order; an invalid entry is skipped, not the whole list.
export const recordedHdIndexes = (record: KeyringRecord): number[] =>
  record.type === KeyringType.HD_WALLET ? [...new Set((record.hdIndexes ?? []).filter(isHdIndex))] : [];

export const hasCachedSeed = (record: KeyringRecord): boolean => record.type !== KeyringType.HD_WALLET || Boolean(record.seed);

export const withCachedSeed = async (record: KeyringRecord): Promise<KeyringRecord> =>
  hasCachedSeed(record) || record.type !== KeyringType.HD_WALLET
    ? record
    : { ...record, seed: toHex(await mnemonicToSeed(record.mnemonic)) };

export const isValidPrivateKeyHex = (value: string): boolean => {
  const hex = value.trim().replace(/^0x/, '');

  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    return false;
  }

  try {
    keyPairFromPrivateKey(fromHex(hex));
    return true;
  }
  catch {
    return false;
  }
};
