import { AppError, AppErrorCode, VaultWriteUnconfirmedError } from '../core/errors';
import { isHdIndex } from '../crypto/key-pair';
import { hasCachedSeed, KeyringRecord, KeyringType, recordedHdIndexes, withCachedSeed } from '../crypto/keyring';
import { normalizeMnemonic } from '../crypto/mnemonic';
import { migrateData } from '../migration/migration-runner';
import { VAULT_CONTENT_VERSION, VAULT_MIGRATIONS, VaultContent } from '../migration/vault-migrations';
import { VaultRecord, VaultRepository } from '../repositories/vault.repository';
import { findPasswordIssue, PASSWORD_ISSUE_MESSAGE } from '../security/password-policy';
import { VaultCipher, VaultKey, wipeVaultKey } from '../security/vault-cipher';
import { SerialQueue } from '../utils/serial-queue';
import { PasswordAttemptLimiter } from './password-attempt-limiter';

export interface HdIndexUpdate {
  // The keyring's listed indexes, in list order: the starting layout of a record that does not track its indexes yet.
  listed: number[];
  add?: number;
  remove?: number;
}

interface OpenOptions {
  resave?: boolean;
  // Replace a cached session key, but do not cache one where there is none.
  refreshOnly?: boolean;
}

// Owns the encrypted vault: encryption, content migrations and password changes.
// Every read-modify-write runs on one queue, so overlapping updates cannot drop each other's keyrings.
export class VaultService {
  private readonly queue = new SerialQueue();
  private writes = 0;
  // Bumped when a wipe is requested (before it runs), so a password check made before it authorizes nothing after it.
  private resets = 0;
  // Key of the stored vault from the last password check or write, so an unlocked session can
  // write without the password. Never persisted; WalletService wipes it on lock, reset wipes it too.
  private sessionKey: VaultKey | null = null;
  // Keys of writes whose outcome is unknown; each opens the vault if its write landed.
  // Whichever key matches the stored vault becomes the session key on the next use.
  private pendingKeys: VaultKey[] = [];
  // Bumped whenever the session key is forgotten, so work that awaited across a lock can tell.
  private sessionGeneration = 0;

  constructor(
    private readonly vaultRepository: VaultRepository,
    private readonly cipher: VaultCipher,
    private readonly attemptLimiter: PasswordAttemptLimiter,
  ) {}

  // Changes on every vault write or wipe, so a caller can tell the stored vault is still the one it saw.
  get revision(): number {
    return this.writes;
  }

  get resetGeneration(): number {
    return this.resets;
  }

  exists(): Promise<boolean> {
    return this.vaultRepository.exists();
  }

  create(keyrings: KeyringRecord[], password: string): Promise<VaultContent> {
    return this.queue.run(async () => {
      const generation = this.sessionGeneration;

      if (await this.vaultRepository.exists()) {
        throw new AppError(AppErrorCode.WALLET_ALREADY_EXISTS, 'A wallet already exists on this device');
      }

      return this.save({ keyrings }, password, generation);
    });
  }

  // Every typed password goes through the shared attempt limit. The key is cached only if no lock comes after this call.
  // May re-save the vault in the current format, so callers hold the cross-root wallet lock (unlock, backup snapshot).
  open(password: string, { refreshOnly = false } = {}): Promise<VaultContent> {
    const generation = this.sessionGeneration;

    return this.queue.run(() => this.openChecked(password, generation, { refreshOnly }));
  }

  // For a password released by biometrics: not throttled, and success clears earlier failures.
  // Re-saves like `open`, so it is for the locked unlock path; checks use verifyEscrowedPassword.
  openWithEscrowedPassword(password: string): Promise<VaultContent> {
    return this.openEscrowed(password, { resave: true });
  }

  // Checks only: never writes, so it is safe outside the wallet lock.
  async verifyEscrowedPassword(password: string): Promise<void> {
    await this.openEscrowed(password, { resave: false, refreshOnly: true });
  }

  // Checks only: never writes, so it is safe outside the wallet lock.
  async verifyPassword(password: string): Promise<void> {
    const generation = this.sessionGeneration;

    await this.queue.run(() => this.openChecked(password, generation, { resave: false, refreshOnly: true }));
  }

  // Resolves with the revision of the vault the password was checked against and the reset generation read before the
  // check was queued. A reset requested meanwhile fails it (WALLET_LOCKED); its wipe may still wait behind other work.
  verifyPasswordRevision(password: string): Promise<{ revision: number; resetGeneration: number }> {
    const resetGeneration = this.resets;
    const generation = this.sessionGeneration;

    return this.queue.run(async () => {
      await this.openChecked(password, generation, { resave: false, refreshOnly: true });

      if (resetGeneration !== this.resets) {
        throw new AppError(AppErrorCode.WALLET_LOCKED, 'The wallet is being reset');
      }

      return { revision: this.writes, resetGeneration };
    });
  }

  addKeyring(keyring: KeyringRecord, password: string): Promise<VaultContent> {
    return this.queue.run(async () => {
      const generation = this.sessionGeneration;
      const content = await this.openChecked(password, generation, { resave: false });

      // Checked against the vault itself, so it holds even after every account of a keyring was removed.
      if (content.keyrings.some(existing => isSameSecret(existing, keyring))) {
        throw new AppError(AppErrorCode.WALLET_ALREADY_EXISTS, 'This wallet is already added');
      }

      return this.save({ ...content, keyrings: [...content.keyrings, keyring] }, password, generation);
    });
  }

  // A lock may land while the removal is on its way here, so it never creates a session key.
  removeKeyring(keyringId: string, password: string): Promise<VaultContent> {
    return this.queue.run(async () => {
      const generation = this.sessionGeneration;
      const content = await this.openChecked(password, generation, { resave: false, refreshOnly: true });

      return this.save({ ...content, keyrings: content.keyrings.filter(keyring => keyring.id !== keyringId) }, password, generation, true);
    });
  }

  // `beforeSave` runs after the current password is verified and before re-encrypting; a rejection aborts the change.
  // Resolves once the new password is stored. After `beforeSave`, a rejection means the current one still opens the vault,
  // except VaultWriteUnconfirmedError: then either may.
  changePassword(currentPassword: string, nextPassword: string, beforeSave?: () => Promise<void>): Promise<void> {
    const issue = findPasswordIssue(nextPassword, { current: currentPassword });

    if (issue) {
      return Promise.reject(new AppError(AppErrorCode.WEAK_PASSWORD, PASSWORD_ISSUE_MESSAGE[issue]));
    }

    // Read before queueing, so a lock while waiting keeps the new key from being cached.
    const generation = this.sessionGeneration;

    return this.queue.run(async () => {
      const content = await this.openChecked(currentPassword, generation, { resave: false, refreshOnly: true });

      await beforeSave?.();
      await this.save(content, nextPassword, generation, true);
    });
  }

  // Replaces a vault copy an interrupted write left behind (e.g. one still under an old password). WalletService runs it
  // under the cross-root wallet lock, as are resets; unlock-time re-saves are not under it, so the repository re-checks.
  sync(): Promise<void> {
    return this.queue.run(() => this.vaultRepository.sync().catch(() => undefined));
  }

  hasSessionKey(): boolean {
    return this.sessionKey !== null;
  }

  forgetSessionKey(): void {
    wipeVaultKey(this.sessionKey);
    this.sessionKey = null;
    this.wipePendingKeys();
    this.sessionGeneration += 1;
  }

  // Adds a keyring with the session key instead of a password. Not a password guess, so not throttled.
  addKeyringWithSessionKey(keyring: KeyringRecord): Promise<VaultContent> {
    return this.updateWithSessionKey((content) => {
      if (content.keyrings.some(existing => isSameSecret(existing, keyring))) {
        throw new AppError(AppErrorCode.WALLET_ALREADY_EXISTS, 'This wallet is already added');
      }

      return { ...content, keyrings: [...content.keyrings, keyring] };
    });
  }

  // Commits an HD layout change to each listed phrase keyring's record, with the session key. A tracked record changes
  // from what it holds; an older one starts from `listed`. Either way the record is tracked afterwards.
  updateHdIndexes(updates: ReadonlyMap<string, HdIndexUpdate>): Promise<VaultContent> {
    return this.updateWithSessionKey((content) => {
      const phrases = new Set(content.keyrings.filter(keyring => keyring.type === KeyringType.HD_WALLET).map(keyring => keyring.id));

      if ([...updates.keys()].some(keyringId => !phrases.has(keyringId))) {
        throw new AppError(AppErrorCode.WALLET_NOT_FOUND, 'This wallet is no longer on this device');
      }

      return {
        ...content,
        keyrings: content.keyrings.map((keyring) => {
          const update = updates.get(keyring.id);

          if (keyring.type !== KeyringType.HD_WALLET || !update) {
            return keyring;
          }

          const base = keyring.hdIndexesTracked ? recordedHdIndexes(keyring) : update.listed;
          const hdIndexes = [...new Set([...base, ...(update.add === undefined ? [] : [update.add])])]
            .filter(hdIndex => isHdIndex(hdIndex) && hdIndex !== update.remove);

          return { ...keyring, hdIndexes, hdIndexesTracked: true };
        }),
      };
    });
  }

  // The vault as stored now, read with the session key.
  readWithSessionKey(): Promise<VaultContent> {
    return this.queue.run(async () => (await this.decryptWithSessionKey()).content);
  }

  // Read-modify-write of the stored content with the session key; `update` sees the vault as stored now.
  private updateWithSessionKey(update: (content: VaultContent) => VaultContent): Promise<VaultContent> {
    return this.queue.run(async () => {
      const { content, key, generation } = await this.decryptWithSessionKey();
      const seeded = await withCachedSeeds(update(content));

      // A lock during the seed derivation wiped the key; encrypting with it would make the vault unreadable.
      this.assertSession(key, generation);
      const payload = this.cipher.encryptWithKey(JSON.stringify(seeded), key);

      // Same key either way, so even an unconfirmed outcome leaves the session key valid.
      this.writes += 1;
      await this.vaultRepository.write({ contentVersion: VAULT_CONTENT_VERSION, payload });
      return seeded;
    });
  }

  // Runs on the queue.
  private async decryptWithSessionKey(): Promise<{ content: VaultContent; key: VaultKey; generation: number }> {
    const generation = this.sessionGeneration;
    const record = await this.vaultRepository.read();
    const key = record && this.keyFor(record);

    if (!key || !record) {
      throw new AppError(AppErrorCode.WALLET_LOCKED, 'Unlock the wallet again');
    }

    this.assertSession(key, generation);

    const migrated = migrateData<VaultContent>(JSON.parse(this.cipher.decryptWithKey(record.payload, key)), record.contentVersion, VAULT_MIGRATIONS);

    return { content: migrated.data, key, generation };
  }

  // Bumped at once when a reset is requested, so work checking them stops before the wipe runs; the wipe may
  // still wait for the vault queue or the wallet lock.
  beginReset(): void {
    this.forgetSessionKey();
    this.resets += 1;
    this.writes += 1;
  }

  destroy(): Promise<void> {
    this.beginReset();

    return this.queue.run(async () => {
      this.forgetSessionKey();
      this.writes += 1;
      await this.vaultRepository.clear();
    });
  }

  private assertSession(key: VaultKey, generation: number): void {
    if (this.sessionKey !== key || this.sessionGeneration !== generation) {
      throw new AppError(AppErrorCode.WALLET_LOCKED, 'Wallet was locked before the change was saved');
    }
  }

  private openEscrowed(password: string, options: OpenOptions): Promise<VaultContent> {
    const generation = this.sessionGeneration;

    return this.queue.run(async () => {
      const content = await this.decrypt(password, generation, options);

      await this.attemptLimiter.reset();
      return content;
    });
  }

  private openChecked(password: string, generation: number, options?: OpenOptions): Promise<VaultContent> {
    return this.attemptLimiter.run(() => this.decrypt(password, generation, options));
  }

  // Decrypts and migrates. Re-encrypting with current settings only changes the stored format,
  // so a failed re-save does not block the unlock; it is retried on the next one. Only callers under the wallet
  // lock re-save: checks skip it, and callers about to write store the migrated content themselves.
  private async decrypt(password: string, generation: number, { resave = true, refreshOnly = false }: OpenOptions = {}): Promise<VaultContent> {
    const record = await this.vaultRepository.read();

    if (!record) {
      throw new AppError(AppErrorCode.WALLET_NOT_FOUND, 'No wallet on this device');
    }

    const { plaintext, key } = await this.cipher.decryptKeyed(record.payload, password);

    this.rememberKey(key, generation, refreshOnly);
    const migrated = migrateData<VaultContent>(JSON.parse(plaintext), record.contentVersion, VAULT_MIGRATIONS);
    const missingSeed = !migrated.data.keyrings.every(hasCachedSeed);

    if (!resave || (!migrated.changed && !missingSeed && !this.cipher.needsRehash(record.payload))) {
      return migrated.data;
    }

    const seeded = await withCachedSeeds(migrated.data);

    try {
      await this.write(seeded, password, generation, refreshOnly);
    }
    catch {
      // Keep the readable copy as it is.
    }

    return seeded;
  }

  private async save(content: VaultContent, password: string, generation: number, refreshOnly = false): Promise<VaultContent> {
    const seeded = await withCachedSeeds(content);

    await this.write(seeded, password, generation, refreshOnly);
    return seeded;
  }

  // A write re-salts the vault, so the session key follows it once the write landed.
  private async write(content: VaultContent, password: string, generation: number, refreshOnly = false): Promise<void> {
    const { payload, key } = await this.cipher.encryptKeyed(JSON.stringify(content), password);

    this.writes += 1;

    try {
      await this.vaultRepository.write({ contentVersion: VAULT_CONTENT_VERSION, payload });
    }
    catch (error) {
      // Earlier candidates stay: their writes may have landed while this one did not.
      if (error instanceof VaultWriteUnconfirmedError && this.sessionGeneration === generation && !(refreshOnly && !this.sessionKey)) {
        this.pendingKeys.push(key);
      }
      else {
        wipeVaultKey(key);
      }

      throw error;
    }

    this.rememberKey(key, generation, refreshOnly);
  }

  // The cached key whose salt matches the stored vault; settles which one an unconfirmed write left.
  private keyFor(record: VaultRecord): VaultKey | null {
    const matches = (key: VaultKey | null): key is VaultKey => key !== null && key.kdf.salt === record.payload.kdf.salt;
    const pending = matches(this.sessionKey) ? undefined : this.pendingKeys.find(matches);

    if (pending) {
      wipeVaultKey(this.sessionKey);
      this.sessionKey = pending;
      this.pendingKeys = this.pendingKeys.filter(key => key !== pending);
      this.wipePendingKeys();
    }

    return this.sessionKey;
  }

  // A key derived across a lock is dropped, so no session key outlives the session it was made for.
  // `refreshOnly` is for work that may start after a lock (checks, backups, changes): it never creates one.
  private rememberKey(key: VaultKey, generation: number, refreshOnly = false): void {
    if (this.sessionGeneration !== generation || (refreshOnly && !this.sessionKey)) {
      wipeVaultKey(key);
      return;
    }

    if (this.sessionKey !== key) {
      wipeVaultKey(this.sessionKey);
    }

    this.pendingKeys = this.pendingKeys.filter(pending => pending !== key);
    this.wipePendingKeys();
    this.sessionKey = key;
  }

  private wipePendingKeys(): void {
    this.pendingKeys.forEach(wipeVaultKey);
    this.pendingKeys = [];
  }
}

const isSameSecret = (a: KeyringRecord, b: KeyringRecord): boolean => {
  if (a.type === KeyringType.HD_WALLET && b.type === KeyringType.HD_WALLET) {
    return normalizeMnemonic(a.mnemonic) === normalizeMnemonic(b.mnemonic);
  }

  // Ledger keyrings of one device overlap when they list the same account key.
  if (a.type === KeyringType.LEDGER && b.type === KeyringType.LEDGER) {
    return a.accounts.some(account => b.accounts.some(other => other.publicKey === account.publicKey));
  }

  return a.type === KeyringType.PRIVATE_KEY && b.type === KeyringType.PRIVATE_KEY && a.privateKey.toLowerCase() === b.privateKey.toLowerCase();
};

const withCachedSeeds = async (content: VaultContent): Promise<VaultContent> => ({
  ...content,
  keyrings: await Promise.all(content.keyrings.map(withCachedSeed)),
});
