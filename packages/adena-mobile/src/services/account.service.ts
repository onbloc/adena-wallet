import { ripemd160, sha256 } from '@cosmjs/crypto';
import { fromBase64, fromBech32, toBase64, toBech32 } from '@cosmjs/encoding';

import { AppError, AppErrorCode } from '../core/errors';
import { isHdIndex } from '../crypto/key-pair';
import { KeyringType } from '../crypto/keyring';
import {
  Account,
  ACCOUNT_NAME_MAX_LENGTH,
  AccountKind,
  AvatarColor,
  isAvatarColor,
  isKeyAccount,
  isWatchAccount,
  KeyAccount,
  pickAvatarColor,
  WatchAccount,
} from '../domain/account';
import { Network } from '../domain/network';
import { AccountRepository } from '../repositories/account.repository';
import { ChainRegistry } from '../repositories/chain/chain-registry';
import { normalizeAddress } from '../utils/address';
import { createId } from '../utils/id';
import { SerialQueue } from '../utils/serial-queue';
import { KeyringSession } from './keyring-session';

export type AccountWithAddress = Account & { address: string };

export interface AppendAccountOptions {
  hdIndex?: number;
  avatarColor?: AvatarColor | null;
  // Without `hdIndex`, passes over HD indexes whose key is already in the wallet (e.g. imported as a private key).
  skipKeysInWallet?: boolean;
}

// Where the HD indexes of each phrase keyring are kept besides the account list (the vault).
export interface HdIndexStore {
  updateHdIndexes(updates: ReadonlyMap<string, { listed: number[]; add?: number; remove?: number }>): Promise<unknown>;
}

const lowestUnusedIndex = (used: ReadonlySet<number>): number => {
  let index = 0;

  while (used.has(index)) {
    index++;
  }

  return index;
};

// "Account N" with the first N not already taken, so gaps never produce a duplicate name.
const defaultAccountName = (accounts: Account[]): string => {
  const names = new Set(accounts.map(account => account.name));
  let number = accounts.length + 1;

  while (names.has(`Account ${number}`)) {
    number++;
  }

  return `Account ${number}`;
};

// View-only accounts are entered as Gno addresses.
export const WATCH_ADDRESS_PREFIX = 'g';

const defaultWatchName = (accounts: Account[]): string => {
  const names = new Set(accounts.map(account => account.name));
  let number = accounts.filter(isWatchAccount).length + 1;

  while (names.has(`View-only ${number}`)) {
    number++;
  }

  return `View-only ${number}`;
};

const addressBytes = (address: string): string | null => {
  try {
    return toBase64(fromBech32(address.trim().toLowerCase()).data);
  }
  catch {
    return null;
  }
};

// Gno and AtomOne both derive the address as ripemd160(sha256(pubkey)), so the bytes are prefix-free.
const publicKeyAddressBytes = (publicKey: string): string => toBase64(ripemd160(sha256(fromBase64(publicKey))));

// Same shape r/sys/users accepts for a name; anything else cannot be registered.
const USERNAME_PATTERN = /^[a-z][a-z0-9]*([_-][a-z0-9]+)*$/;
const USERNAME_MAX_LENGTH = 64;
// r/sys/users rejects names shaped like a Gno address, so such input (or any valid bech32) is read as an address.
const ADDRESS_LIKE_PATTERN = /^g1[a-z0-9]{20,}$/;

// Input the view-only lookup would send to the username registry (not an address, shaped like a name).
export const looksLikeUsername = (input: string): boolean => {
  const trimmed = input.trim();
  const username = trimmed.replace(/^@/, '').toLowerCase();

  return !ADDRESS_LIKE_PATTERN.test(trimmed.toLowerCase()) && addressBytes(trimmed) === null
    && username.length <= USERNAME_MAX_LENGTH && USERNAME_PATTERN.test(username);
};

export interface ResolvedWatchTarget {
  address: string;
  // Set when the input was a username, so the account can be named after it.
  username?: string;
}

// Manages account metadata across keyrings; addresses are resolved per network.
export class AccountService {
  // Account and keyring mutations share `mutations` (WalletService runs on it too), so index
  // allocation and keyring removal always see each other's result.
  constructor(
    private readonly accountRepository: AccountRepository,
    private readonly keyringSession: KeyringSession,
    private readonly chainRegistry: ChainRegistry,
    private readonly random: () => number = Math.random,
    private readonly mutations: SerialQueue = new SerialQueue(),
    private readonly hdIndexStore?: HdIndexStore,
  ) {}

  private readonly replacedWatchListeners = new Set<(accountId: string) => void>();

  // Bumped on every change of the current account, so a switch away and back between two reads is still seen.
  private selectionEpoch = 0;

  getSelectionEpoch(): number {
    return this.selectionEpoch;
  }

  private setCurrentAccountId(accountId: string, previousId: string | null): void {
    this.accountRepository.setCurrentAccountId(accountId);

    if (accountId !== previousId) {
      this.selectionEpoch += 1;
    }
  }

  // Called with the id of a view-only account dropped because its key was added, so account-scoped data can go too.
  onWatchAccountReplaced(listener: (accountId: string) => void): () => void {
    this.replacedWatchListeners.add(listener);
    return () => this.replacedWatchListeners.delete(listener);
  }

  // A key account supersedes a view-only account for the same address; the watch entry is dropped in the same write.
  private saveReplacingWatchAccounts(accounts: Account[], added: KeyAccount[]): void {
    const addedBytes = new Set(added.map(account => publicKeyAddressBytes(account.publicKey)));
    const replaced = accounts.filter(account => isWatchAccount(account) && addedBytes.has(addressBytes(account.address) ?? ''));
    const currentId = this.accountRepository.getCurrentAccountId();
    const previousId = this.getCurrentAccount()?.id ?? null;

    this.accountRepository.saveAccounts(accounts.filter(account => !replaced.includes(account)));

    if (!currentId || replaced.some(account => account.id === currentId)) {
      this.setCurrentAccountId(added[0].id, previousId);
    }

    replaced.forEach(account => this.replacedWatchListeners.forEach(listener => listener(account.id)));
  }

  getAccounts(): Account[] {
    return this.accountRepository.getAccounts();
  }

  // Accounts backed by a vault keyring; view-only accounts are left out.
  getKeyAccounts(): KeyAccount[] {
    return this.getAccounts().filter(isKeyAccount);
  }

  getAccount(accountId: string): Account {
    const account = this.getAccounts().find(item => item.id === accountId);

    if (!account) {
      throw new AppError(AppErrorCode.WALLET_NOT_FOUND, `Account ${accountId} not found`);
    }

    return account;
  }

  getCurrentAccount(): Account | null {
    const accounts = this.getAccounts();
    const currentId = this.accountRepository.getCurrentAccountId();

    return accounts.find(account => account.id === currentId) ?? accounts[0] ?? null;
  }

  selectAccount(accountId: string): Account {
    const account = this.getAccount(accountId);

    this.setCurrentAccountId(account.id, this.getCurrentAccount()?.id ?? null);
    return account;
  }

  getAddress(account: Account, network: Network): string {
    if (isWatchAccount(account)) {
      return toBech32(network.addressPrefix, fromBech32(account.address).data);
    }

    return this.chainRegistry.forNetwork(network).deriveAddress(fromBase64(account.publicKey), network);
  }

  withAddress(account: Account, network: Network): AccountWithAddress {
    return { ...account, address: this.getAddress(account, network) };
  }

  // Derives the account at the lowest free index of an HD keyring (requires an unlocked session), so indexes
  // skipped on a sparse import stay reachable. An index whose key is already in the wallet is passed over.
  // The vault commits the chosen index first; if that fails, nothing is added.
  createAccount(keyringId: string, keyringType: KeyringType, name?: string): Promise<KeyAccount> {
    return this.mutations.run(() => this.addKeyAccount(keyringId, keyringType, name, { skipKeysInWallet: true }, true));
  }

  runExclusive<T>(task: () => Promise<T>): Promise<T> {
    return this.mutations.run(task);
  }

  // createAccount for callers already inside runExclusive (queuing again would deadlock).
  // `hdIndex` rebuilds a known layout (backup restore); otherwise the lowest free index is used.
  // A given avatarColor is kept and `null` keeps the default; otherwise the wallet's first account
  // uses the default color and later ones get a random preset.
  // The caller keeps the vault's HD indexes in step (e.g. it writes them with the keyring).
  appendAccount(keyringId: string, keyringType: KeyringType, name?: string, options: AppendAccountOptions = {}): Promise<KeyAccount> {
    return this.addKeyAccount(keyringId, keyringType, name, options, false);
  }

  private async addKeyAccount(keyringId: string, keyringType: KeyringType, name: string | undefined, options: AppendAccountOptions, recordHdIndex: boolean): Promise<KeyAccount> {
    const { hdIndex: requestedIndex, avatarColor, skipKeysInWallet = false } = options;
    const epoch = this.keyringSession.epoch;
    const keyringAccounts = this.getKeyAccounts().filter(account => account.keyringId === keyringId);

    if (keyringType === KeyringType.PRIVATE_KEY && (keyringAccounts.length > 0 || (requestedIndex ?? 0) !== 0)) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Single-key keyrings hold exactly one account');
    }

    // A Ledger keyring holds only the accounts read from the device.
    if (keyringType === KeyringType.LEDGER && requestedIndex === undefined) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Pick the Ledger account to add');
    }

    if (requestedIndex !== undefined && (!isHdIndex(requestedIndex) || keyringAccounts.some(account => account.hdIndex === requestedIndex))) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'This account index is not available');
    }

    const { hdIndex, publicKey } = requestedIndex === undefined && skipKeysInWallet && keyringType === KeyringType.HD_WALLET
      ? await this.deriveFreeHdKey(keyringId, keyringAccounts)
      : await this.deriveKey(keyringId, keyringType, requestedIndex ?? lowestUnusedIndex(new Set(keyringAccounts.map(account => account.hdIndex))));

    // A lock or reset while deriving must not write the account into the next session's storage.
    if (this.keyringSession.epoch !== epoch) {
      throw new AppError(AppErrorCode.WALLET_LOCKED, 'Wallet is locked');
    }

    // Re-read so edits made during the derivation (rename, removal) are kept.
    let accounts = this.getAccounts();

    if (accounts.some(account => isKeyAccount(account) && account.publicKey === publicKey)) {
      throw new AppError(AppErrorCode.WALLET_ALREADY_EXISTS, 'This account is already added');
    }

    if (recordHdIndex && keyringType === KeyringType.HD_WALLET && this.hdIndexStore) {
      const listed = accounts.filter(isKeyAccount).filter(account => account.keyringId === keyringId).map(account => account.hdIndex);

      await this.hdIndexStore.updateHdIndexes(new Map([[keyringId, { listed, add: hdIndex }]]));

      // A lock during the write wins here; the index is committed, so the next unlock lists it.
      if (this.keyringSession.epoch !== epoch) {
        throw new AppError(AppErrorCode.WALLET_LOCKED, 'Wallet is locked');
      }

      accounts = this.getAccounts();
    }

    const account: KeyAccount = {
      id: createId(),
      keyringId,
      keyringType,
      name: name?.trim() || defaultAccountName(accounts),
      hdIndex,
      publicKey,
      createdAt: Date.now(),
      ...this.resolveAvatarColor(accounts, avatarColor),
    };

    this.saveReplacingWatchAccounts([...accounts, account], [account]);
    return account;
  }

  private async deriveKey(keyringId: string, keyringType: KeyringType, hdIndex: number): Promise<{ hdIndex: number; publicKey: string }> {
    const publicKey = keyringType === KeyringType.LEDGER
      ? await this.keyringSession.getPublicKey(keyringId, hdIndex)
      : await this.keyringSession.withKeyPair(keyringId, hdIndex, async keyPair => keyPair.publicKey);

    return { hdIndex, publicKey: toBase64(publicKey) };
  }

  // Lowest free index of the keyring whose key no account holds yet. Each pass-over matches a distinct listed key,
  // so this ends within the number of key accounts.
  private async deriveFreeHdKey(keyringId: string, keyringAccounts: KeyAccount[]): Promise<{ hdIndex: number; publicKey: string }> {
    const used = new Set(keyringAccounts.map(account => account.hdIndex));

    for (;;) {
      const key = await this.deriveKey(keyringId, KeyringType.HD_WALLET, lowestUnusedIndex(used));

      if (!this.isDuplicatePublicKey(key.publicKey)) {
        return key;
      }

      used.add(key.hdIndex);
    }
  }

  // Adds several HD accounts of one keyring in a single write, so an interruption leaves none or all of them.
  // Keys already in the wallet (the same phrase in another keyring) are skipped. Caller runs inside runExclusive.
  async appendHdAccounts(keyringId: string, entries: { hdIndex: number; name: string }[]): Promise<KeyAccount[]> {
    const epoch = this.keyringSession.epoch;
    const derived: { hdIndex: number; name: string; publicKey: string }[] = [];

    for (const { hdIndex, name } of entries) {
      if (!isHdIndex(hdIndex)) {
        throw new AppError(AppErrorCode.INVALID_REQUEST, 'This account index is not available');
      }

      derived.push({ hdIndex, name, publicKey: toBase64(await this.keyringSession.withKeyPair(keyringId, hdIndex, async keyPair => keyPair.publicKey)) });
    }

    return this.saveDerivedAccounts(keyringId, KeyringType.HD_WALLET, derived, epoch);
  }

  // appendHdAccounts for a Ledger keyring: the keys come from the keyring record, not from a derivation.
  async appendLedgerAccounts(keyringId: string, entries: { hdIndex: number; name: string }[]): Promise<KeyAccount[]> {
    const epoch = this.keyringSession.epoch;
    const read: { hdIndex: number; name: string; publicKey: string }[] = [];

    for (const { hdIndex, name } of entries) {
      if (!isHdIndex(hdIndex)) {
        throw new AppError(AppErrorCode.INVALID_REQUEST, 'This account index is not available');
      }

      read.push({ hdIndex, name, publicKey: toBase64(await this.keyringSession.getPublicKey(keyringId, hdIndex)) });
    }

    return this.saveDerivedAccounts(keyringId, KeyringType.LEDGER, read, epoch);
  }

  private saveDerivedAccounts(
    keyringId: string,
    keyringType: KeyringType,
    derived: { hdIndex: number; name: string; publicKey: string }[],
    epoch: number,
  ): KeyAccount[] {
    if (this.keyringSession.epoch !== epoch) {
      throw new AppError(AppErrorCode.WALLET_LOCKED, 'Wallet is locked');
    }

    const accounts = [...this.getAccounts()];
    const added: KeyAccount[] = [];

    for (const entry of derived) {
      if (accounts.some(account => isKeyAccount(account) && (account.publicKey === entry.publicKey || (account.keyringId === keyringId && account.hdIndex === entry.hdIndex)))) {
        continue;
      }

      const account: KeyAccount = {
        id: createId(),
        keyringId,
        keyringType,
        name: entry.name,
        hdIndex: entry.hdIndex,
        publicKey: entry.publicKey,
        createdAt: Date.now(),
        ...this.resolveAvatarColor(accounts),
      };

      accounts.push(account);
      added.push(account);
    }

    if (added.length > 0) {
      this.saveReplacingWatchAccounts(accounts, added);
    }

    return added;
  }

  private resolveAvatarColor(existing: Account[], avatarColor?: AvatarColor | null): Pick<Account, 'avatarColor'> {
    if (isAvatarColor(avatarColor)) {
      return { avatarColor };
    }

    if (avatarColor === null) {
      return {};
    }

    return existing.length === 0 ? {} : { avatarColor: pickAvatarColor(this.random) };
  }

  isDuplicatePublicKey(publicKey: string): boolean {
    return this.getKeyAccounts().some(account => account.publicKey === publicKey);
  }

  renameAccount(accountId: string, name: string): Account {
    return this.updateProfile(accountId, { name });
  }

  // Local profile edits; the avatar color is kept when not given.
  updateProfile(accountId: string, profile: { name: string; avatarColor?: AvatarColor }): Account {
    const trimmed = profile.name.trim();

    if (!trimmed) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Account name is required');
    }

    // An unchanged legacy name stays valid so its color can still be edited.
    if (trimmed.length > ACCOUNT_NAME_MAX_LENGTH && trimmed !== this.getAccount(accountId).name) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, `Enter a name up to ${ACCOUNT_NAME_MAX_LENGTH} characters`);
    }

    if (profile.avatarColor !== undefined && !isAvatarColor(profile.avatarColor)) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Unknown avatar color');
    }

    this.getAccount(accountId);
    const accounts = this.getAccounts().map(account => (account.id === accountId
      ? { ...account, name: trimmed, ...(profile.avatarColor !== undefined && { avatarColor: profile.avatarColor }) }
      : account));

    this.accountRepository.saveAccounts(accounts);
    return this.getAccount(accountId);
  }

  // Validates a removal without saving it; keyringEmpty tells the caller to drop the keyring first.
  // The last signing account always stays, so the wallet keeps a key; view-only accounts can always go.
  planRemoval(accountId: string): { removed: Account; keyringEmpty: boolean } {
    const removed = this.getAccount(accountId);

    if (isWatchAccount(removed)) {
      return { removed, keyringEmpty: false };
    }

    const keyAccounts = this.getKeyAccounts();

    if (keyAccounts.length <= 1) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'The last account cannot be removed');
    }

    return { removed, keyringEmpty: !keyAccounts.some(account => account.id !== accountId && account.keyringId === removed.keyringId) };
  }

  // Adds a view-only account for an address (any case, canonicalized to the `g` prefix) and selects it.
  // `select: false` leaves the current account as it is, e.g. while a dApp request bound to it is open.
  addWatchAccount(address: string, network: Network, name?: string, { select = true } = {}): Promise<WatchAccount> {
    return this.mutations.run(async () => {
      const canonical = normalizeAddress(address, WATCH_ADDRESS_PREFIX);

      if (!canonical) {
        throw new AppError(AppErrorCode.INVALID_ADDRESS, 'Enter a valid address');
      }

      const accounts = this.getAccounts();

      if (this.findByAddress(canonical, network)) {
        throw new AppError(AppErrorCode.WALLET_ALREADY_EXISTS, 'This wallet is already added');
      }

      const account: WatchAccount = {
        id: createId(),
        kind: AccountKind.WATCH,
        name: name?.trim().slice(0, ACCOUNT_NAME_MAX_LENGTH) || defaultWatchName(accounts),
        address: canonical,
        createdAt: Date.now(),
        ...this.resolveAvatarColor(accounts),
      };

      const previousId = this.getCurrentAccount()?.id ?? null;

      this.accountRepository.saveAccounts([...accounts, account]);

      if (select) {
        this.setCurrentAccountId(account.id, previousId);
      }

      return account;
    });
  }

  // Turns "Add a view-only wallet" input (an address, or a username looked up on the network) into an address
  // that is not in the wallet yet. Errors carry the inline message to show.
  async resolveWatchTarget(input: string, network: Network): Promise<ResolvedWatchTarget> {
    const trimmed = input.trim();

    if (!trimmed) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Enter an address or username');
    }

    const target = ADDRESS_LIKE_PATTERN.test(trimmed.toLowerCase()) || addressBytes(trimmed) !== null
      ? { address: this.parseWatchAddress(trimmed) }
      : await this.lookUpUsername(trimmed, network);

    if (this.findByAddress(target.address, network)) {
      throw new AppError(AppErrorCode.WALLET_ALREADY_EXISTS, 'This wallet is already added');
    }

    return target;
  }

  // A username's address on r/sys/users, whether or not the wallet already holds it (Search).
  resolveUsername(input: string, network: Network): Promise<ResolvedWatchTarget> {
    return this.lookUpUsername(input.trim(), network);
  }

  private parseWatchAddress(input: string): string {
    const address = normalizeAddress(input, WATCH_ADDRESS_PREFIX);

    if (!address) {
      throw new AppError(AppErrorCode.INVALID_ADDRESS, 'Enter a valid address');
    }

    return address;
  }

  private async lookUpUsername(input: string, network: Network): Promise<ResolvedWatchTarget> {
    const username = input.replace(/^@/, '').toLowerCase();

    if (username.length > USERNAME_MAX_LENGTH || !USERNAME_PATTERN.test(username)) {
      throw new AppError(AppErrorCode.INVALID_ADDRESS, 'Enter a valid address or username');
    }

    const chain = this.chainRegistry.forNetwork(network);

    if (!chain.resolveUsername) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'Usernames are not supported on this network. Enter an address.');
    }

    const resolved = await chain.resolveUsername(username, network);
    const address = resolved ? normalizeAddress(toBech32(WATCH_ADDRESS_PREFIX, fromBech32(resolved).data), WATCH_ADDRESS_PREFIX) : null;

    if (!address) {
      throw new AppError(AppErrorCode.WALLET_NOT_FOUND, `No user named ${username} on ${network.networkName}`);
    }

    return { address, username };
  }

  // Any account (signing or view-only) whose address matches, compared on the address bytes so the prefix and case do not matter.
  findByAddress(address: string, network: Network): Account | undefined {
    const bytes = addressBytes(address);

    if (!bytes) {
      return undefined;
    }

    return this.getAccounts().find(account => addressBytes(this.getAddress(account, network)) === bytes);
  }

  removeAccount(accountId: string): { removed: Account; keyringEmpty: boolean } {
    const plan = this.planRemoval(accountId);
    const remaining = this.getAccounts().filter(account => account.id !== accountId);

    this.accountRepository.saveAccounts(remaining);

    if (this.accountRepository.getCurrentAccountId() === accountId) {
      this.setCurrentAccountId(remaining[0].id, accountId);
    }

    return plan;
  }

  clear(): void {
    this.accountRepository.clear();
  }
}
