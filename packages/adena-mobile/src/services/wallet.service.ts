import { fromHex, toBase64 } from '@cosmjs/encoding';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import { APP_CONFIG } from '../config/app';
import { AppError, AppErrorCode, BIOMETRICS_INVALIDATED_MESSAGE, isAppError, PasswordChangeUnconfirmedError, PasswordNotChangedError, VaultWriteUnconfirmedError } from '../core/errors';
import { deriveKeyPair, isHdIndex, keyPairFromPrivateKey, wipeKeyPair } from '../crypto/key-pair';
import { isValidLedgerAccounts, isValidPrivateKeyHex, KeyringRecord, KeyringType, LedgerKeyringAccount, LedgerKeyringRecord, recordedHdIndexes } from '../crypto/keyring';
import { generateMnemonic, isValidMnemonic, mnemonicToSeed, normalizeMnemonic } from '../crypto/mnemonic';
import { AvatarColor, isWatchAccount, KeyAccount } from '../domain/account';
import { VaultContent } from '../migration/vault-migrations';
import { BiometricCredentialRepository } from '../repositories/biometric-credential.repository';
import { PreferenceRepository } from '../repositories/preference.repository';
import { findPasswordIssue, PASSWORD_ISSUE_MESSAGE } from '../security/password-policy';
import { BiometryKind, SecurePrompt } from '../security/secure-store';
import { createId, randomBytes } from '../utils/id';
import { AccountService } from './account.service';
import { BackupReminder } from './backup-reminder';
import { KeyringSession } from './keyring-session';
import { ResetMarker } from './reset-marker';
import { RestoreMarker } from './restore-marker';
import { VaultService } from './vault.service';

// Any store that keeps data per account and must drop it when the account is removed.
export interface AccountScopedData {
  removeAccount(accountId: string): void;
}

export const WalletStatus = {
  EMPTY: 'empty',
  LOCKED: 'locked',
  UNLOCKED: 'unlocked',
} as const;

export type WalletStatus = (typeof WalletStatus)[keyof typeof WalletStatus];

export interface PasswordChangeResult {
  // Biometric unlock was on and its credential was removed for the change.
  biometricUnlockRemoved: boolean;
}

export const PASSWORD_CHANGE_UNCONFIRMED_MESSAGE
  = 'Could not confirm the password change. If your current password stops working, unlock with the new one.';

export const ENABLE_BIOMETRICS_PROMPT: SecurePrompt = {
  title: 'Enable biometric unlock',
  subtitle: 'Confirm to unlock Adena with biometrics',
  cancel: 'Not now',
};

// The password a wallet was just created with, as a digest, valid only for that session and vault write.
interface CreatedWithPassword {
  digest: string;
  epoch: number;
  vaultRevision: number;
}

const digestPassword = (password: string): string => bytesToHex(sha256(utf8ToBytes(password)));

const TRANSACTION_TOKEN_BYTES = 32;

export const TRANSACTION_BIOMETRICS_INVALIDATED_MESSAGE
  = 'Biometrics changed on this device. Turn Transactions off and on again in Settings to keep transacting.';

export interface CreateWalletInput {
  mnemonic: string;
  password: string;
  accountName?: string;
  // HD indexes to add, in order (e.g. picked on the import account list); defaults to index 0.
  hdIndexes?: number[];
  // The user has not saved this phrase yet; Home asks for a backup until they do.
  requireBackup?: boolean;
}

// Accounts read from a Ledger, saved without any secret.
export interface LedgerAccountsInput {
  accounts: LedgerKeyringAccount[];
  deviceName?: string;
  deviceId?: string;
}

export interface CreateLedgerWalletInput extends LedgerAccountsInput {
  password: string;
}

export const ledgerAccountName = (hdIndex: number): string => `Ledger ${hdIndex + 1}`;

const DEVICE_NAME_MAX_LENGTH = 64;

const ledgerRecordOf = ({ accounts, deviceName, deviceId }: LedgerAccountsInput): LedgerKeyringRecord => ({
  id: createId(),
  type: KeyringType.LEDGER,
  createdAt: Date.now(),
  accounts: accounts.map(({ hdIndex, publicKey }) => ({ hdIndex, publicKey })),
  ...(deviceName && { deviceName: deviceName.slice(0, DEVICE_NAME_MAX_LENGTH) }),
  ...(deviceId && { deviceId }),
});

const assertLedgerAccounts = (accounts: LedgerKeyringAccount[]): void => {
  if (!isValidLedgerAccounts(accounts)) {
    throw new AppError(AppErrorCode.INVALID_REQUEST, 'Select the Ledger accounts to add');
  }
};

export interface RestoreWalletInput {
  keyrings: KeyringRecord[];
  // Accounts in display order.
  accounts: { keyringId: string; name: string; hdIndex: number; avatarColor?: AvatarColor }[];
  // Falls back to the first account when missing or not restored.
  selected?: { keyringId: string; hdIndex: number };
  password: string;
  // Recorded in the restore marker; the backup this restore comes from.
  backupId?: string;
  // Runs before the restore counts as finished (e.g. saving the backup status); a throw undoes the restore.
  onRestored?: () => void;
}

// Local records a restore writes besides the vault and accounts, such as the cloud backup status.
export interface RestoreScopedData {
  // Null drops the records of every backup.
  forgetBackup(backupId: string | null): void;
}

// Wallet lifecycle: create/import, lock/unlock, biometrics and keyring management.
// Keyring and account changes run on AccountService's mutation queue, so duplicate checks,
// index allocation and keyring removal see each other.
export interface AddKeyringOptions {
  select?: boolean;
}

export class WalletService {
  private createdWith: CreatedWithPassword | null = null;

  constructor(
    private readonly vaultService: VaultService,
    private readonly keyringSession: KeyringSession,
    private readonly accountService: AccountService,
    private readonly accountScopedData: AccountScopedData[],
    private readonly biometricRepository: BiometricCredentialRepository,
    private readonly preferenceRepository: PreferenceRepository,
    private readonly resetMarker?: ResetMarker,
    private readonly restoreMarker?: RestoreMarker,
    private readonly restoreScopedData?: RestoreScopedData,
    private readonly backupReminder?: BackupReminder,
    // Biometric-bound token read before transactions when "Transactions" is on.
    private readonly transactionBiometricRepository?: BiometricCredentialRepository,
  ) {
    accountService.onWatchAccountReplaced(accountId => accountScopedData.forEach(store => store.removeAccount(accountId)));
  }

  async getStatus(): Promise<WalletStatus> {
    // An unfinished reset stays on the lock screen, where the reset can be retried.
    if (this.resetMarker?.isPending()) {
      return WalletStatus.LOCKED;
    }

    if (this.restoreMarker?.isPending()) {
      await this.rollBackInterruptedRestore();
    }

    if (!(await this.vaultService.exists())) {
      return WalletStatus.EMPTY;
    }

    return this.keyringSession.isUnlocked() ? WalletStatus.UNLOCKED : WalletStatus.LOCKED;
  }

  generateMnemonic(): string {
    return generateMnemonic(APP_CONFIG.mnemonicStrength);
  }

  // New passwords only; unlocking never applies the rule.
  validatePassword(password: string): void {
    const issue = findPasswordIssue(password);

    if (issue) {
      throw new AppError(AppErrorCode.WEAK_PASSWORD, PASSWORD_ISSUE_MESSAGE[issue]);
    }
  }

  async createWallet({ mnemonic, password, accountName, hdIndexes, requireBackup = false }: CreateWalletInput): Promise<KeyAccount> {
    if (!isValidMnemonic(mnemonic)) {
      throw new AppError(AppErrorCode.INVALID_MNEMONIC, 'Invalid recovery phrase');
    }

    const indexes = hdIndexes?.length ? hdIndexes : [0];

    if (indexes.some(index => !isHdIndex(index)) || new Set(indexes).size !== indexes.length) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Invalid account index');
    }

    this.validatePassword(password);
    const record: KeyringRecord = {
      id: createId(),
      type: KeyringType.HD_WALLET,
      mnemonic: normalizeMnemonic(mnemonic),
      createdAt: Date.now(),
      // Kept in the vault so a lost account list (e.g. an iOS reinstall) rebuilds these indexes, not just 0.
      hdIndexes: indexes,
      hdIndexesTracked: true,
    };
    const epoch = this.keyringSession.epoch;

    return this.accountService.runExclusive(async () => {
      // Checked before writing too: a create queued before a reset must not recreate the vault.
      this.assertCurrent(epoch);

      // Written before the vault, so no restart can leave a saved wallet without it. A marker whose
      // keyring never got saved matches no account and is dropped by Home.
      if (requireBackup) {
        this.backupReminder?.require(record.id);
      }

      let content: VaultContent;

      try {
        content = await this.vaultService.create([record], password);
      }
      catch (error) {
        await this.clearReminderIfVaultGone(record.id);
        throw error;
      }

      // All or nothing, like restoreWallet: a wallet missing some of the picked accounts is removed again.
      try {
        this.assertCurrentOrForget(epoch);
        this.accountService.clear();
        this.keyringSession.open(content.keyrings);
        this.createdWith = { digest: digestPassword(password), epoch: this.keyringSession.epoch, vaultRevision: this.vaultService.revision };
        // Named by index, so a name matches the account picked on the import list. One list write, so a stop part
        // way leaves no accounts and the next unlock rebuilds every picked index from the vault.
        const added = await this.accountService.appendHdAccounts(record.id, indexes.map((hdIndex, position) => ({
          hdIndex,
          name: (position === 0 && accountName?.trim()) || `Account ${hdIndex + 1}`,
        })));
        const account = added.find(item => item.hdIndex === indexes[0]);

        if (!account || added.length !== indexes.length) {
          throw new AppError(AppErrorCode.WALLET_ALREADY_EXISTS, 'This account is already added');
        }

        return account;
      }
      catch (error) {
        await this.undoCreate().catch(() => undefined);
        await this.clearReminderIfVaultGone(record.id);
        throw error;
      }
    });
  }

  // A wallet holding only Ledger accounts: the vault keeps their public keys and no secret.
  async createLedgerWallet({ password, ...input }: CreateLedgerWalletInput): Promise<KeyAccount> {
    assertLedgerAccounts(input.accounts);
    this.validatePassword(password);
    const record = ledgerRecordOf(input);
    const epoch = this.keyringSession.epoch;

    return this.accountService.runExclusive(async () => {
      this.assertCurrent(epoch);
      const content = await this.vaultService.create([record], password);

      // All or nothing, like createWallet.
      try {
        this.assertCurrentOrForget(epoch);
        this.accountService.clear();
        this.keyringSession.open(content.keyrings);
        this.createdWith = { digest: digestPassword(password), epoch: this.keyringSession.epoch, vaultRevision: this.vaultService.revision };
        const [first] = await this.accountService.appendLedgerAccounts(record.id, record.accounts.map(({ hdIndex }) => ({ hdIndex, name: ledgerAccountName(hdIndex) })));

        if (!first) {
          throw new AppError(AppErrorCode.INVALID_REQUEST, 'Select the Ledger accounts to add');
        }

        this.accountService.selectAccount(first.id);
        return first;
      }
      catch (error) {
        await this.undoCreate().catch(() => undefined);
        throw error;
      }
    });
  }

  // A write that failed part way or a rollback that failed can still leave a readable vault; the reminder
  // goes only once the vault is known to be gone.
  private async clearReminderIfVaultGone(keyringId: string): Promise<void> {
    if (await this.vaultService.exists().then(exists => !exists, () => false)) {
      this.backupReminder?.clear(keyringId);
    }
  }

  private async undoCreate(): Promise<void> {
    this.createdWith = null;
    this.keyringSession.close();
    this.accountService.clear();
    await this.vaultService.destroy();
  }

  // Rebuilds a wallet from a decrypted backup: one new vault holding every keyring, then each account at its index.
  // All or nothing: if any account cannot be rebuilt, the new vault is removed again.
  restoreWallet({ keyrings, accounts, selected, password, backupId, onRestored }: RestoreWalletInput): Promise<KeyAccount> {
    this.validateRestoreInput(keyrings, accounts);
    this.validatePassword(password);
    const epoch = this.keyringSession.epoch;

    return this.accountService.runExclusive(async () => {
      this.assertCurrent(epoch);

      // Checked before the marker is set, so a launch-time rollback can never remove a wallet that was already here.
      if (await this.vaultService.exists()) {
        throw new AppError(AppErrorCode.WALLET_ALREADY_EXISTS, 'A wallet already exists on this device');
      }

      // Whatever a previous wallet left behind is dropped, so a rollback only removes what this restore wrote.
      this.restoreScopedData?.forgetBackup(null);
      this.restoreMarker?.markPending(backupId ?? null);
      let content: VaultContent;

      try {
        content = await this.vaultService.create(keyrings.map(keyring => withRestoredHdIndexes(keyring, accounts)), password);
      }
      catch (error) {
        // Another wallet got there first and nothing was written: that vault must stay.
        if (isAppError(error, AppErrorCode.WALLET_ALREADY_EXISTS)) {
          this.restoreMarker?.clear();
          throw error;
        }

        // A write whose outcome could not be read back may still have left a readable vault, so it is undone too.
        await this.undoRestore().catch(() => undefined);
        throw error;
      }

      try {
        this.assertCurrent(epoch);
        this.accountService.clear();
        this.keyringSession.open(content.keyrings);
        const types = new Map(keyrings.map(keyring => [keyring.id, keyring.type]));
        const restored: KeyAccount[] = [];

        for (const account of accounts) {
          // A backed-up account without a color keeps the default instead of getting a random one.
          restored.push(await this.accountService.appendAccount(account.keyringId, types.get(account.keyringId)!, account.name, { hdIndex: account.hdIndex, avatarColor: account.avatarColor ?? null }));
        }

        await this.restoreMissingAccounts(content.keyrings);
        const current = restored.find(account => account.keyringId === selected?.keyringId && account.hdIndex === selected.hdIndex)
          ?? restored[0]
          ?? this.accountService.getKeyAccounts()[0];

        this.accountService.selectAccount(current.id);

        onRestored?.();
        this.restoreMarker?.clear();
        // Like createWallet, enabling biometrics right after the restore can skip another scrypt run.
        this.createdWith = { digest: digestPassword(password), epoch: this.keyringSession.epoch, vaultRevision: this.vaultService.revision };
        return current;
      }
      catch (error) {
        // The restore error is what the user needs to see; a failed cleanup keeps the marker for the next launch.
        await this.undoRestore().catch(() => undefined);
        throw error;
      }
    });
  }

  // The backup cannot be read again without its password, so a restore cut short is undone
  // and the app returns to onboarding. Queued behind a restore still running in this JS runtime, in any root.
  private rollBackInterruptedRestore(): Promise<void> {
    return this.accountService.runExclusive(async () => {
      if (this.restoreMarker?.isPending()) {
        await this.undoRestore();
      }
    });
  }

  // Removes a restore's vault (both slots), partial accounts and backup status; the marker is cleared only once that worked.
  private async undoRestore(): Promise<void> {
    this.createdWith = null;
    this.keyringSession.close();
    this.accountService.clear();
    await this.vaultService.destroy();
    this.restoreScopedData?.forgetBackup(this.restoreMarker?.getBackupId() ?? null);
    this.restoreMarker?.clear();
  }

  private validateRestoreInput(keyrings: KeyringRecord[], accounts: RestoreWalletInput['accounts']): void {
    const ids = new Set(keyrings.map(keyring => keyring.id));
    const slots = new Set(accounts.map(account => `${account.keyringId}:${account.hdIndex}`));

    if (ids.size === 0 || ids.size !== keyrings.length || accounts.some(account => !ids.has(account.keyringId)) || slots.size !== accounts.length) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'The backup does not describe a valid wallet');
    }

    if (accounts.some(account => !isHdIndex(account.hdIndex))) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'The backup contains an invalid account index');
    }

    if (keyrings.some(keyring => !isValidKeyringContent(keyring))) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'The backup contains an invalid key');
    }
  }

  // The epoch is taken at call time: a lock issued after this call, even while it waits in the queue, wins.
  unlock(password: string): Promise<void> {
    const epoch = this.keyringSession.epoch;

    return this.accountService.runExclusive(() => this.forgetKeyOnFailedUnlock(async () => {
      this.assertNoPendingReset();
      await this.openSession(await this.vaultService.open(password), epoch);
      await this.syncVault();
    }));
  }

  lock(): void {
    this.createdWith = null;
    this.keyringSession.close();
    this.vaultService.forgetSessionKey();
  }

  // Biometric unlock reads the password from a biometry-bound keychain item.
  unlockWithBiometrics(prompt: SecurePrompt): Promise<void> {
    const epoch = this.keyringSession.epoch;

    return this.accountService.runExclusive(() => this.forgetKeyOnFailedUnlock(async () => {
      this.assertNoPendingReset();
      const password = await this.readEscrowedPassword(prompt);

      await this.openSession(await this.vaultService.openWithEscrowedPassword(password), epoch);
      await this.syncVault();
    }));
  }

  // The vault key is cached as soon as the vault decrypts, so any later failure must drop it,
  // unless a session is open (an overlapping or repeated unlock) and still needs it.
  private async forgetKeyOnFailedUnlock(unlock: () => Promise<void>): Promise<void> {
    try {
      await unlock();
    }
    catch (error) {
      if (!this.keyringSession.isUnlocked()) {
        this.vaultService.forgetSessionKey();
      }

      throw error;
    }
  }

  // Runs under the cross-root wallet lock, like every password change, keyring write and reset.
  // A lock during it closed the newly opened session already, so the unlock reports the lock.
  private async syncVault(): Promise<void> {
    const opened = this.keyringSession.epoch;

    await this.vaultService.sync();
    this.assertCurrent(opened);
  }

  // A lock or reset that happened while the vault was being read wins over this unlock.
  private async openSession(content: VaultContent, epoch: number): Promise<void> {
    this.assertCurrent(epoch);
    let opened: number;

    try {
      this.keyringSession.open(content.keyrings);
      // Opening bumps the epoch, so later checks compare against the opened session.
      opened = this.keyringSession.epoch;
      await this.restoreMissingAccounts(content.keyrings);
      await this.followRecordedHdIndexes(content.keyrings);
    }
    catch (error) {
      // A failed unlock must not leave decrypted keyrings or the vault key in memory behind a locked UI.
      this.keyringSession.close();
      this.vaultService.forgetSessionKey();
      throw error;
    }

    // Best effort: a failure is retried on the next unlock. A lock during the write still wins over this unlock.
    await this.recordHdIndexes(content.keyrings).catch(() => undefined);
    this.assertCurrent(opened);
  }

  // A tracked record is the committed HD layout, so an add or removal stopped after its vault write is finished here:
  // the list gains the recorded indexes it lacks and drops the ones the record no longer has. Same result as a rebuild
  // from the vault after the list was lost. `keyrings` is the vault as stored now; the caller runs inside runExclusive.
  async followRecordedHdIndexes(keyrings: KeyringRecord[]): Promise<void> {
    for (const keyring of keyrings) {
      const recorded = recordedHdIndexes(keyring);

      if (keyring.type !== KeyringType.HD_WALLET || !keyring.hdIndexesTracked || recorded.length === 0) {
        continue;
      }

      const listed = this.accountService.getKeyAccounts().filter(account => account.keyringId === keyring.id);
      const unlisted = recorded.filter(hdIndex => !listed.some(account => account.hdIndex === hdIndex));

      if (unlisted.length > 0) {
        await this.accountService.appendHdAccounts(keyring.id, unlisted.map(hdIndex => ({ hdIndex, name: `Account ${hdIndex + 1}` })));
      }

      for (const account of listed.filter(item => !recorded.includes(item.hdIndex))) {
        // A key already listed under another keyring is not added again; the keyring keeps at least one account.
        if (this.accountService.planRemoval(account.id).keyringEmpty) {
          continue;
        }

        this.accountService.removeAccount(account.id);
        this.accountScopedData.forEach(store => store.removeAccount(account.id));
      }
    }
  }

  // Drops signing accounts whose keyring the vault no longer holds. `keyrings` is the whole vault as stored now.
  private dropAccountsWithoutKeyring(keyrings: KeyringRecord[]): void {
    const stored = new Set(keyrings.map(keyring => keyring.id));
    const accounts = this.accountService.getKeyAccounts();
    const orphans = accounts.filter(account => !stored.has(account.keyringId));

    // The list never goes empty here; planRemoval decides on the last account.
    if (orphans.length === accounts.length) {
      return;
    }

    for (const account of orphans) {
      this.accountService.removeAccount(account.id);
      this.accountScopedData.forEach(store => store.removeAccount(account.id));
    }
  }

  // Records the list into phrase keyrings written before their indexes were tracked (once; tracked from then on).
  private async recordHdIndexes(keyrings: KeyringRecord[]): Promise<void> {
    const accounts = this.accountService.getKeyAccounts();
    const untracked = new Map<string, { listed: number[] }>();

    for (const keyring of keyrings) {
      if (keyring.type !== KeyringType.HD_WALLET || keyring.hdIndexesTracked) {
        continue;
      }

      const listed = accounts.filter(account => account.keyringId === keyring.id).map(account => account.hdIndex);

      if (listed.length > 0) {
        untracked.set(keyring.id, { listed });
      }
    }

    if (untracked.size > 0) {
      await this.vaultService.updateHdIndexes(untracked);
    }
  }

  private assertNoPendingReset(): void {
    if (this.resetMarker?.isPending()) {
      throw new AppError(AppErrorCode.RESET_INCOMPLETE, 'The last reset did not finish. Reset the wallet again.');
    }
  }

  // The vault key cached by an unlock that lost to a lock must not outlive it.
  private assertCurrentOrForget(epoch: number): void {
    if (this.keyringSession.epoch !== epoch) {
      this.vaultService.forgetSessionKey();
    }

    this.assertCurrent(epoch);
  }

  private assertCurrent(epoch: number): void {
    if (this.keyringSession.epoch !== epoch) {
      throw new AppError(AppErrorCode.WALLET_LOCKED, 'Wallet was locked while unlocking');
    }
  }

  getBiometryKind(): Promise<BiometryKind | null> {
    return this.biometricRepository.getBiometryKind();
  }

  async isBiometricUnlockEnabled(): Promise<boolean> {
    return this.preferenceRepository.get().biometricUnlockEnabled && (await this.biometricRepository.hasCredential());
  }

  // `verify` also reads the credential back where saving does not prompt, so turning it on always passes biometrics.
  async enableBiometricUnlock(password: string, prompt: SecurePrompt = ENABLE_BIOMETRICS_PROMPT, { verify = false } = {}): Promise<void> {
    const epoch = this.keyringSession.epoch;
    const justCreated = this.consumeCreatedWith(password);

    if (!(await this.biometricRepository.getBiometryKind())) {
      throw new AppError(AppErrorCode.BIOMETRICS_UNAVAILABLE, 'Biometric authentication is not available');
    }

    // A lock before the check must not let it cache a key for the next session; one during it is dropped by the vault.
    this.assertNotLockedSince(epoch);

    // Skips a second scrypt run right after creation; any lock, reset or vault write since then forces it.
    if (!justCreated) {
      await this.vaultService.verifyPassword(password);
    }

    // A lock during the check wins: no biometric prompt over the unlock screen.
    this.assertNotLockedSince(epoch);

    await this.biometricRepository.saveCredential(password, prompt);

    if (verify && !this.biometricRepository.promptsOnSave) {
      try {
        if ((await this.biometricRepository.readCredential(prompt)) !== password) {
          throw new AppError(AppErrorCode.BIOMETRICS_UNAVAILABLE, 'Biometric authentication is unavailable');
        }
      }
      catch (error) {
        await this.biometricRepository.clear().catch(() => undefined);
        throw error;
      }
    }

    this.preferenceRepository.update({ biometricUnlockEnabled: true });
  }

  private assertNotLockedSince(epoch: number): void {
    if (this.keyringSession.epoch !== epoch) {
      throw new AppError(AppErrorCode.WALLET_LOCKED, 'Wallet was locked');
    }
  }

  // One-shot: true only for the creation password while that session and vault are unchanged.
  private consumeCreatedWith(password: string): boolean {
    const created = this.createdWith;

    this.createdWith = null;
    return created !== null
      && created.epoch === this.keyringSession.epoch
      && created.vaultRevision === this.vaultService.revision
      && created.digest === digestPassword(password);
  }

  async disableBiometricUnlock(): Promise<void> {
    await this.biometricRepository.clear();
    this.preferenceRepository.update({ biometricUnlockEnabled: false });
  }

  // Follows the preference alone: a credential lost to a biometric change still blocks transactions.
  isTransactionBiometricsEnabled(): boolean {
    return this.preferenceRepository.get().biometricTransactionsEnabled;
  }

  // Turns on App access and Transactions behind a single prompt. Rejects when App access fails;
  // when only Transactions fails, App access stays on.
  async enableAllBiometrics(password: string, prompt: SecurePrompt = ENABLE_BIOMETRICS_PROMPT): Promise<{ transactionsEnabled: boolean }> {
    const epoch = this.keyringSession.epoch;

    await this.enableBiometricUnlock(password, prompt);

    try {
      // That prompt only counts for the session it was shown in.
      this.assertNotLockedSince(epoch);
      // Where saving App access did not prompt (iOS), the Transactions read-back is the one prompt.
      await this.saveTransactionToken(prompt, { justPrompted: this.biometricRepository.promptsOnSave === true, epoch });
      return { transactionsEnabled: true };
    }
    catch {
      return { transactionsEnabled: false };
    }
  }

  // Saves a random token behind biometrics and reads it back, so turning this on always passes a prompt.
  enableTransactionBiometrics(prompt: SecurePrompt): Promise<void> {
    return this.saveTransactionToken(prompt);
  }

  // `justPrompted`: biometrics passed right before this, so a platform that prompts on save need not ask again.
  // `epoch`: the session that asked; a lock before the setting is stored leaves it off.
  private async saveTransactionToken(prompt: SecurePrompt, { justPrompted = false, epoch }: { justPrompted?: boolean; epoch?: number } = {}): Promise<void> {
    const repository = this.requireTransactionBiometrics();

    if (!(await repository.getBiometryKind())) {
      throw new AppError(AppErrorCode.BIOMETRICS_UNAVAILABLE, 'Biometric authentication is not available');
    }

    const token = bytesToHex(randomBytes(TRANSACTION_TOKEN_BYTES));

    try {
      if (justPrompted && repository.saveCredentialWithoutPrompt) {
        await repository.saveCredentialWithoutPrompt(token);
      }
      else {
        await repository.saveCredential(token, prompt);
      }

      if (!repository.promptsOnSave && (await repository.readCredential(prompt)) !== token) {
        throw new AppError(AppErrorCode.BIOMETRICS_UNAVAILABLE, 'Biometric authentication is unavailable');
      }
    }
    catch (error) {
      await repository.clear().catch(() => undefined);
      throw error;
    }

    if (epoch !== undefined && this.keyringSession.epoch !== epoch) {
      // A later session may have turned this on itself; its credential is not ours to drop.
      if (!this.isTransactionBiometricsEnabled()) {
        await repository.clear().catch(() => undefined);
      }

      this.assertNotLockedSince(epoch);
    }

    this.preferenceRepository.update({ biometricTransactionsEnabled: true });
  }

  async disableTransactionBiometrics(): Promise<void> {
    this.preferenceRepository.update({ biometricTransactionsEnabled: false });
    await this.transactionBiometricRepository?.clear().catch(() => undefined);
  }

  // Resolves when transactions are not gated or biometrics pass; a cancel, failure or lost credential rejects.
  async confirmTransactionBiometrics(prompt: SecurePrompt): Promise<void> {
    if (!this.isTransactionBiometricsEnabled()) {
      return;
    }

    const token = await this.requireTransactionBiometrics().readCredential(prompt);

    if (!token) {
      throw new AppError(AppErrorCode.BIOMETRICS_INVALIDATED, TRANSACTION_BIOMETRICS_INVALIDATED_MESSAGE);
    }
  }

  // Without a prompt, for a sign whose biometric unlock already counts: rejects as confirmTransactionBiometrics would
  // for a lost or invalidated credential, and drops the stale one.
  async assertTransactionBiometricsAvailable(): Promise<void> {
    if (!this.isTransactionBiometricsEnabled()) {
      return;
    }

    const repository = this.requireTransactionBiometrics();

    if (!(await repository.hasUsableCredential())) {
      await repository.clear().catch(() => undefined);
      throw new AppError(AppErrorCode.BIOMETRICS_INVALIDATED, TRANSACTION_BIOMETRICS_INVALIDATED_MESSAGE);
    }
  }

  private requireTransactionBiometrics(): BiometricCredentialRepository {
    if (!this.transactionBiometricRepository) {
      throw new AppError(AppErrorCode.BIOMETRICS_UNAVAILABLE, 'Biometric authentication is not available');
    }

    return this.transactionBiometricRepository;
  }

  // The biometric credential (plaintext password) is removed before re-encrypting, so an interruption can
  // never leave the old password stored. When an enabled credential was removed (`biometricUnlockRemoved`), callers
  // re-enable biometrics with the new password afterwards, or with the current one on PasswordNotChangedError.
  // PasswordChangeUnconfirmedError: either password may open the vault.
  changePassword(currentPassword: string, nextPassword: string): Promise<PasswordChangeResult> {
    return this.runCurrent(async () => {
      let cleared = false;
      let biometricUnlockRemoved = false;

      try {
        await this.vaultService.changePassword(currentPassword, nextPassword, async () => {
          biometricUnlockRemoved = await this.isBiometricUnlockEnabled();
          await this.biometricRepository.clear();
          cleared = true;
        });
      }
      catch (error) {
        if (error instanceof VaultWriteUnconfirmedError) {
          // Neither password can be re-escrowed safely, so the setting follows the removed credential.
          if (cleared) {
            this.preferenceRepository.update({ biometricUnlockEnabled: false });
          }

          throw new PasswordChangeUnconfirmedError(PASSWORD_CHANGE_UNCONFIRMED_MESSAGE, biometricUnlockRemoved, { cause: error });
        }

        throw cleared ? new PasswordNotChangedError(error, biometricUnlockRemoved) : error;
      }

      return { biometricUnlockRemoved };
    });
  }

  // Counts against the shared attempt limit like every other typed password.
  verifyPassword(password: string): Promise<void> {
    return this.vaultService.verifyPassword(password);
  }

  async revealMnemonic(keyringId: string, password: string): Promise<string> {
    await this.vaultService.verifyPassword(password);
    return this.keyringSession.getMnemonic(keyringId);
  }

  // Releases the biometric-escrowed password for any password-gated action once it opens the vault.
  // Like biometric unlock it is not a typed guess: not throttled, and success clears earlier failures.
  async readBiometricPassword(prompt: SecurePrompt): Promise<string> {
    if (!(await this.isBiometricUnlockEnabled())) {
      throw new AppError(AppErrorCode.BIOMETRICS_UNAVAILABLE, 'Biometric unlock is not set up');
    }

    const password = await this.readEscrowedPassword(prompt);

    await this.vaultService.verifyEscrowedPassword(password);
    return password;
  }

  // An invalidated credential turns biometric unlock off, so the prompt is not offered again.
  private async readEscrowedPassword(prompt: SecurePrompt): Promise<string> {
    let password: string | null;

    try {
      password = await this.biometricRepository.readCredential(prompt);
    }
    catch (error) {
      // Only App access: a Transactions key re-enabled since may be valid, and its checks clear it themselves.
      if (isAppError(error, AppErrorCode.BIOMETRICS_INVALIDATED)) {
        await this.disableBiometricUnlock().catch(() => undefined);
      }

      throw error;
    }

    if (password) {
      return password;
    }

    // Enabled but missing: iOS reports an invalidated item this way, as does a password change whose
    // re-enable did not finish. A cancel rejects instead, so it never lands here.
    if (this.preferenceRepository.get().biometricUnlockEnabled) {
      await this.disableBiometricUnlock().catch(() => undefined);
      throw new AppError(AppErrorCode.BIOMETRICS_INVALIDATED, BIOMETRICS_INVALIDATED_MESSAGE);
    }

    throw new AppError(AppErrorCode.BIOMETRICS_UNAVAILABLE, 'Biometric unlock is not set up');
  }

  // Adding a key reveals nothing, so the unlocked session writes the vault with its cached key and
  // no password is asked. Secret-revealing or destructive actions still take the password.
  // `select: false` leaves the current account as it is, e.g. while a dApp request bound to it is open.
  addMnemonicKeyring(mnemonic: string, accountName?: string, options: AddKeyringOptions = {}): Promise<KeyAccount> {
    return this.runCurrent(() => this.addMnemonic(mnemonic, accountName, options));
  }

  importPrivateKey(privateKeyHex: string, accountName?: string, options: AddKeyringOptions = {}): Promise<KeyAccount> {
    return this.runCurrent(() => this.addPrivateKey(privateKeyHex, accountName, options));
  }

  // Accounts a Ledger keyring already lists (e.g. removed earlier) come back under it; the rest get a new keyring.
  // Keys already in the wallet are skipped. Resolves with the accounts added, in the order given.
  addLedgerAccounts(input: LedgerAccountsInput, { select = true }: AddKeyringOptions = {}): Promise<KeyAccount[]> {
    return this.runCurrent(async () => {
      assertLedgerAccounts(input.accounts);

      if (!this.keyringSession.isUnlocked()) {
        throw new AppError(AppErrorCode.WALLET_LOCKED, 'Wallet is locked');
      }

      const fresh = input.accounts.filter(account => !this.accountService.isDuplicatePublicKey(account.publicKey));

      if (fresh.length === 0) {
        throw new AppError(AppErrorCode.WALLET_ALREADY_EXISTS, 'These Ledger accounts are already added');
      }

      const added: KeyAccount[] = [];
      const listed = new Map<string, LedgerKeyringAccount[]>();
      const unlisted: LedgerKeyringAccount[] = [];

      for (const account of fresh) {
        const keyringId = this.keyringSession.findLedgerKeyringId(account.publicKey);

        if (keyringId) {
          listed.set(keyringId, [...(listed.get(keyringId) ?? []), account]);
        }
        else {
          unlisted.push(account);
        }
      }

      for (const [keyringId, accounts] of listed) {
        added.push(...await this.accountService.appendLedgerAccounts(keyringId, accounts.map(({ hdIndex }) => ({ hdIndex, name: ledgerAccountName(hdIndex) }))));
      }

      if (unlisted.length > 0) {
        const record = ledgerRecordOf({ ...input, accounts: unlisted });
        const content = await this.vaultService.addKeyringWithSessionKey(record);

        this.keyringSession.add(content.keyrings.find(keyring => keyring.id === record.id) ?? record);
        added.push(...await this.accountService.appendLedgerAccounts(record.id, unlisted.map(({ hdIndex }) => ({ hdIndex, name: ledgerAccountName(hdIndex) }))));
      }

      const order = new Map(input.accounts.map((account, index) => [account.publicKey, index]));

      added.sort((a, b) => (order.get(a.publicKey) ?? 0) - (order.get(b.publicKey) ?? 0));

      if (select && added[0]) {
        this.accountService.selectAccount(added[0].id);
      }

      return added;
    });
  }

  // Queued work issued before a lock or reset is dropped before it touches storage.
  private runCurrent<T>(task: () => Promise<T>): Promise<T> {
    const epoch = this.keyringSession.epoch;

    return this.accountService.runExclusive(() => {
      this.assertCurrent(epoch);
      return task();
    });
  }

  // Early check for a clear message; the vault re-checks against every stored keyring.
  private async addMnemonic(mnemonic: string, accountName?: string, options: AddKeyringOptions = {}): Promise<KeyAccount> {
    if (!isValidMnemonic(mnemonic)) {
      throw new AppError(AppErrorCode.INVALID_MNEMONIC, 'Invalid recovery phrase');
    }

    const seed = await mnemonicToSeed(mnemonic);
    const keyPair = deriveKeyPair(seed, 0);

    seed.fill(0);
    const duplicate = this.accountService.isDuplicatePublicKey(toBase64(keyPair.publicKey));

    wipeKeyPair(keyPair);

    if (duplicate) {
      throw new AppError(AppErrorCode.WALLET_ALREADY_EXISTS, 'This recovery phrase is already added');
    }

    // The first account sits at index 0.
    return this.addKeyring(
      { id: createId(), type: KeyringType.HD_WALLET, mnemonic: normalizeMnemonic(mnemonic), hdIndexes: [0], hdIndexesTracked: true, createdAt: Date.now() },
      accountName,
      options,
    );
  }

  private async addPrivateKey(privateKeyHex: string, accountName?: string, options: AddKeyringOptions = {}): Promise<KeyAccount> {
    const normalized = privateKeyHex.trim().replace(/^0x/, '').toLowerCase();

    if (!isValidPrivateKeyHex(normalized)) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Invalid private key');
    }

    const keyPair = keyPairFromPrivateKey(fromHex(normalized));
    const duplicate = this.accountService.isDuplicatePublicKey(toBase64(keyPair.publicKey));

    wipeKeyPair(keyPair);

    if (duplicate) {
      throw new AppError(AppErrorCode.WALLET_ALREADY_EXISTS, 'This account is already added');
    }

    return this.addKeyring(
      { id: createId(), type: KeyringType.PRIVATE_KEY, privateKey: normalized, createdAt: Date.now() },
      accountName,
      options,
    );
  }

  // The vault is updated first: if that fails, the account stays instead of coming back on the next unlock.
  removeAccount(accountId: string, password: string): Promise<void> {
    return this.runCurrent(async () => {
      const target = this.accountService.getAccount(accountId);

      // A list write that failed after its vault write leaves the list behind the vault; catch it up first, so neither
      // the last usable signer nor indexes the vault still holds can be removed.
      if (!isWatchAccount(target)) {
        const { keyrings } = await this.vaultService.readWithSessionKey();

        this.dropAccountsWithoutKeyring(keyrings);
        await this.followRecordedHdIndexes(keyrings);

        // Its removal was committed already.
        if (!this.accountService.getAccounts().some(account => account.id === accountId)) {
          await this.vaultService.verifyPassword(password);
          return;
        }
      }

      const { removed, keyringEmpty } = this.accountService.planRemoval(accountId);

      if (isWatchAccount(removed)) {
        throw new AppError(AppErrorCode.INVALID_REQUEST, 'Remove view-only accounts with removeWatchAccount');
      }

      if (keyringEmpty) {
        await this.vaultService.removeKeyring(removed.keyringId, password);
        this.keyringSession.remove(removed.keyringId);
      }
      else {
        await this.vaultService.verifyPassword(password);

        // The vault commits the removal first; a stop before the list write is finished on the next unlock. A Ledger
        // keyring keeps listing every account read from the device, so removing one leaves its record alone.
        if (removed.keyringType === KeyringType.HD_WALLET) {
          const listed = this.accountService.getKeyAccounts().filter(account => account.keyringId === removed.keyringId).map(account => account.hdIndex);

          await this.vaultService.updateHdIndexes(new Map([[removed.keyringId, { listed, remove: removed.hdIndex }]]));
        }
      }

      this.accountService.removeAccount(accountId);
      this.accountScopedData.forEach(store => store.removeAccount(accountId));
    });
  }

  // A view-only account holds no key, so removing it needs no password and leaves the vault alone.
  removeWatchAccount(accountId: string): Promise<void> {
    return this.runCurrent(async () => {
      const { removed } = this.accountService.planRemoval(accountId);

      if (!isWatchAccount(removed)) {
        throw new AppError(AppErrorCode.INVALID_REQUEST, 'Only view-only accounts can be removed without a password');
      }

      this.accountService.removeAccount(accountId);
      this.accountScopedData.forEach(store => store.removeAccount(accountId));
    });
  }

  // Keychain items survive an iOS reinstall while general storage does not; each keyring's accounts are rebuilt
  // from the HD indexes the vault recorded, or index 0 without them. Names fall back to "Account N".
  private async restoreMissingAccounts(keyrings: KeyringRecord[]): Promise<void> {
    const accounts = this.accountService.getKeyAccounts();

    for (const keyring of keyrings) {
      if (!accounts.some(account => account.keyringId === keyring.id)) {
        // A Ledger keyring lists every account read from the device; it never had an index 0 of its own.
        if (keyring.type === KeyringType.LEDGER) {
          await this.accountService.appendLedgerAccounts(keyring.id, keyring.accounts.map(({ hdIndex }) => ({ hdIndex, name: ledgerAccountName(hdIndex) })));
          continue;
        }

        const recorded = recordedHdIndexes(keyring);

        // Rebuilt in one write so a retry never finds half of them.
        if (recorded.length > 0) {
          await this.accountService.appendHdAccounts(keyring.id, recorded.map(hdIndex => ({ hdIndex, name: `Account ${hdIndex + 1}` })));
          continue;
        }

        // The same key can sit in two keyrings (a phrase and its exported private key); one account is enough.
        await this.accountService.appendAccount(keyring.id, keyring.type).catch((error: unknown) => {
          if (!isAppError(error, AppErrorCode.WALLET_ALREADY_EXISTS)) {
            throw error;
          }
        });
      }
    }
  }

  private async addKeyring(record: KeyringRecord, accountName?: string, { select = true }: AddKeyringOptions = {}): Promise<KeyAccount> {
    if (!this.keyringSession.isUnlocked()) {
      throw new AppError(AppErrorCode.WALLET_LOCKED, 'Wallet is locked');
    }

    const content = await this.vaultService.addKeyringWithSessionKey(record);

    this.keyringSession.add(content.keyrings.find(keyring => keyring.id === record.id) ?? record);
    const account = await this.accountService.appendAccount(record.id, record.type, accountName);

    if (select) {
      this.accountService.selectAccount(account.id);
    }

    return account;
  }
}

// A restored phrase keyring records the indexes its restored accounts sit at, in list order; none means index 0.
const withRestoredHdIndexes = (keyring: KeyringRecord, accounts: RestoreWalletInput['accounts']): KeyringRecord => {
  if (keyring.type !== KeyringType.HD_WALLET) {
    return keyring;
  }

  const { hdIndexes: _ignored, hdIndexesTracked: _untracked, ...rest } = keyring;
  const hdIndexes = accounts.filter(account => account.keyringId === keyring.id).map(account => account.hdIndex);

  return hdIndexes.length > 0 ? { ...rest, hdIndexes, hdIndexesTracked: true } : rest;
};

const isValidKeyringContent = (keyring: KeyringRecord): boolean => {
  switch (keyring.type) {
    case KeyringType.HD_WALLET:
      return isValidMnemonic(keyring.mnemonic);
    case KeyringType.PRIVATE_KEY:
      return isValidPrivateKeyHex(keyring.privateKey);
    case KeyringType.LEDGER:
      return isValidLedgerAccounts(keyring.accounts);
    default:
      return false;
  }
};
