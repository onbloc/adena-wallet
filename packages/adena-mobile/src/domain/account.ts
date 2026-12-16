import { AppError, AppErrorCode, VIEW_ONLY_ACCOUNT_MESSAGE } from '../core/errors';
import { KeyringType } from '../crypto/keyring';

export const AccountKind = {
  KEY: 'key',
  WATCH: 'watch',
} as const;

export type AccountKind = (typeof AccountKind)[keyof typeof AccountKind];

interface AccountBase {
  id: string;
  name: string;
  createdAt: number;
  // Local-only avatar background; unknown or missing values fall back to the default.
  avatarColor?: AvatarColor;
}

// Signing account backed by a vault keyring. Addresses are derived per network from the public key,
// so one account works on every chain that shares the key scheme. Records stored before view-only
// accounts existed have no `kind`.
export interface KeyAccount extends AccountBase {
  kind?: typeof AccountKind.KEY;
  keyringId: string;
  keyringType: KeyringType;
  hdIndex: number;
  // Base64 33-byte compressed secp256k1 public key.
  publicKey: string;
}

// View-only account: a canonical `g1…` address with no key, re-encoded per network prefix.
export interface WatchAccount extends AccountBase {
  kind: typeof AccountKind.WATCH;
  address: string;
}

export type Account = KeyAccount | WatchAccount;

export const isWatchAccount = (account: Account | null | undefined): account is WatchAccount => account?.kind === AccountKind.WATCH;

export const isKeyAccount = (account: Account | null | undefined): account is KeyAccount => Boolean(account) && !isWatchAccount(account);

// Signs on a Ledger device; the app holds only its public key.
export type LedgerAccount = KeyAccount & { keyringType: typeof KeyringType.LEDGER };

export const isLedgerAccount = (account: Account | null | undefined): account is LedgerAccount =>
  isKeyAccount(account) && account.keyringType === KeyringType.LEDGER;

// Guards every path that signs or reads key material.
export const requireKeyAccount = (account: Account): KeyAccount => {
  if (isWatchAccount(account)) {
    throw new AppError(AppErrorCode.VIEW_ONLY_ACCOUNT, VIEW_ONLY_ACCOUNT_MESSAGE);
  }

  return account;
};

export const AvatarColor = {
  INK: 'ink',
  BLUE: 'blue',
  VIOLET: 'violet',
  PINK: 'pink',
  RED: 'red',
  AMBER: 'amber',
  GREEN: 'green',
  TEAL: 'teal',
} as const;

export type AvatarColor = (typeof AvatarColor)[keyof typeof AvatarColor];

export const AVATAR_COLORS: AvatarColor[] = Object.values(AvatarColor);

// Same limit as the extension's account name field.
export const ACCOUNT_NAME_MAX_LENGTH = 23;

export const isAvatarColor = (value: unknown): value is AvatarColor => AVATAR_COLORS.includes(value as AvatarColor);

// Not security sensitive, so any [0, 1) source (Math.random) works.
export const pickAvatarColor = (random: () => number = Math.random): AvatarColor =>
  AVATAR_COLORS[Math.min(AVATAR_COLORS.length - 1, Math.max(0, Math.floor(random() * AVATAR_COLORS.length)))];

export interface TokenBalance {
  denom: string;
  symbol: string;
  decimals: number;
  // Raw integer amount in the smallest denomination.
  amount: string;
}

export const SecretImportMode = {
  MNEMONIC: 'mnemonic',
  PRIVATE_KEY: 'privateKey',
} as const;

export type SecretImportMode = (typeof SecretImportMode)[keyof typeof SecretImportMode];
