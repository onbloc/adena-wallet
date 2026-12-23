import { fromBase64 } from '@cosmjs/encoding';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

import { AppError, AppErrorCode, isAppError } from '../core/errors';
import { KeyringRecord, KeyringType } from '../crypto/keyring';
import { Account, isAvatarColor, isKeyAccount, isLedgerAccount, KeyAccount } from '../domain/account';
import { CloudBackupState, CloudBackupStateRepository } from '../repositories/cloud-backup/backup-state.repository';
import { backupFileName, backupVersionFileName, CloudBackupFile, CloudBackupProvider, CloudBackupStore, parseBackupFileName, UploadState } from '../repositories/cloud-backup/cloud-backup-store';
import { addressLabelOf, BACKUP_VERSION, BackupAccount, BackupCodec, BackupContent, BackupHeader, BackupKeyring, headerOf, PLACEHOLDER_ACCOUNT_VERSION } from '../security/backup-codec';
import { BACKUP_PASSWORD_ISSUE_MESSAGE, findBackupPasswordIssue } from '../security/password-policy';
import { publicKeyToAddress } from '../utils/address';
import { createId, randomBytes } from '../utils/id';
import { SerialQueue } from '../utils/serial-queue';
import { AccountService } from './account.service';
import { PasswordAttemptLimiter } from './password-attempt-limiter';
import { VaultService } from './vault.service';
import { WalletService } from './wallet.service';

// How the cloud copy differs from the one this device last wrote or restored.
export const RemoteChange = {
  // Written by another device (or a newer app) since.
  UPDATED_ELSEWHERE: 'updatedElsewhere',
  // Older than the last copy this device knew: restored from a cloud snapshot or replaced with an old file.
  ROLLED_BACK: 'rolledBack',
  // Cannot be read without the password check failing; replacing it is the only fix.
  UNREADABLE: 'unreadable',
} as const;

export type RemoteChange = (typeof RemoteChange)[keyof typeof RemoteChange];

export type CloudBackupStatus
  = | { kind: 'none' }
    | {
      kind: 'backedUp';
      fileName: string;
      backedUpAt: number;
      outdated: boolean;
      mnemonicCount: number;
      privateKeyCount: number;
      // Only set by getStatus, which reads the cloud copy.
      remoteChange?: RemoteChange;
      // Saved on this device and not uploaded yet; `error` is why the last upload check failed.
      uploading?: { error?: unknown };
    };

// The cloud holds this device's latest backup, uploaded and covering every account.
// A remote change (another device's copy, a rollback, an unreadable file) is not confirmed.
export const isCloudBackupConfirmed = (status: CloudBackupStatus | undefined): boolean =>
  status?.kind === 'backedUp' && !status.uploading && !status.outdated && !status.remoteChange;

// One stored file of a backup. Each write may use a different backup password.
export interface RestorableBackupVersion {
  fileName: string;
  // Null for an unread single-file backup.
  revision: number | null;
  modifiedAt: number;
  // The file this device last wrote or restored.
  current: boolean;
}

export interface RestorableBackup {
  // The default version: the newest readable one.
  fileName: string;
  modifiedAt: number;
  // The default version's plaintext label: the Gno address of the wallet's first account, when it was written.
  address?: string;
  // The backup this device last wrote or restored.
  current: boolean;
  // Every version a restore can open, newest first; the first is the default.
  versions: RestorableBackupVersion[];
}

export interface CreateBackupInput {
  walletPassword: string;
  backupPassword: string;
  confirmPassword: string;
  // Replaces a cloud copy changed elsewhere; without it such a write fails with BACKUP_CONFLICT.
  overwrite?: boolean;
}

export const BACKUP_PASSWORD_SAME_AS_WALLET = 'Use a different password from your wallet password';

const CONFLICT_MESSAGE: Record<RemoteChange, string> = {
  updatedElsewhere: 'This backup was updated on another device. Backing up now replaces that version.',
  rolledBack: 'The backup in the cloud is older than the last one made on this device. Backing up now replaces it.',
  unreadable: 'The backup in the cloud cannot be read. Backing up now replaces it.',
};

const corrupted = (detail: string): AppError => new AppError(AppErrorCode.BACKUP_CORRUPTED, `This backup file is damaged (${detail}).`);

// One cloud file of a backup: its plaintext header, or the change when no header can be read.
interface RemoteVersion {
  name: string;
  modifiedAt: number;
  // From the file name; null for the single-file format.
  nameRevision: number | null;
  header: BackupHeader | RemoteChange;
}

// The file each opened backup was read from, so a restore records the real file name.
const openedFiles = new WeakMap<BackupContent, string>();

// Encrypted wallet backup in the user's own cloud. The backup password never leaves memory and is
// never stored; nothing is uploaded without it, so account changes only mark the backup outdated.
// Each write bumps a revision kept in the file header (bound to the encrypted copy) and goes to a new file,
// so a copy written by another device or rolled back is reported and never overwritten.
export class CloudBackupService {
  private readonly queue = new SerialQueue();

  constructor(
    private readonly store: CloudBackupStore,
    private readonly codec: BackupCodec,
    private readonly stateRepository: CloudBackupStateRepository,
    private readonly vaultService: VaultService,
    private readonly accountService: AccountService,
    private readonly walletService: WalletService,
    private readonly restoreLimiter: PasswordAttemptLimiter,
    private readonly now: () => number = Date.now,
  ) {}

  get provider(): CloudBackupProvider {
    return this.store.provider;
  }

  isAvailable(): Promise<boolean> {
    return this.store.isAvailable().catch(() => false);
  }

  // Local view only (no network): what this device last backed up and whether accounts changed since.
  getLocalStatus(): CloudBackupStatus {
    const state = this.stateRepository.get();

    if (!state) {
      return { kind: 'none' };
    }

    return {
      kind: 'backedUp',
      fileName: state.fileName,
      backedUpAt: state.backedUpAt,
      outdated: state.fingerprint !== fingerprintOf(this.accountService.getAccounts()),
      mnemonicCount: state.mnemonicCount,
      privateKeyCount: state.privateKeyCount,
      ...(state.uploading && { uploading: {} }),
    };
  }

  // Confirms the recorded backup still exists in the cloud and is the copy this device knows.
  // The record is forgotten only when no version is listed and its known files read as not found;
  // a failed listing or read is thrown and keeps it.
  async getStatus(options: { interactive?: boolean } = {}): Promise<CloudBackupStatus> {
    let state = this.stateRepository.get();
    const pending = this.pendingWriteFor(state);
    const known = state ?? pending;

    if (!known) {
      return { kind: 'none' };
    }

    if (options.interactive) {
      await this.store.signIn();
    }

    const versions = await this.readVersions(known.backupId, [state, pending]);
    const current = this.stateRepository.get();

    // A backup, restore or reset during the read replaced the records, so this read says nothing about them.
    if (current?.fileName !== state?.fileName || this.pendingWriteFor(current)?.fileName !== pending?.fileName) {
      return this.getLocalStatus();
    }

    if (versions.length === 0) {
      this.stateRepository.clear();
      return { kind: 'none' };
    }

    state = this.adoptPendingWrite(pending, versions) ?? state;

    if (!state) {
      return { kind: 'none' };
    }

    const remoteChange = compareVersions(state, versions);
    const uploadError = state.uploading ? await this.checkUpload(state) : undefined;

    // A write confirmed after it returned (later check or launch) prunes on the queue without holding up the check;
    // a failed or interrupted removal is retried next time.
    if (hasPreviousFiles(this.stateRepository.get(), state.fileName)) {
      const fileName = state.fileName;

      this.queue.run(() => this.pruneSuperseded(fileName)).catch(() => undefined);
    }

    return withUploadError({ ...this.getLocalStatus(), ...(remoteChange && { remoteChange }) }, uploadError);
  }

  // Same attempt limit as every other wallet password prompt.
  verifyWalletPassword(password: string): Promise<void> {
    return this.vaultService.verifyPassword(password);
  }

  // Stricter than the wallet password (the file faces offline guessing), and must differ from it.
  findBackupPasswordIssue(backupPassword: string, confirmPassword: string, walletPassword?: string): string | null {
    const issue = findBackupPasswordIssue(backupPassword, { confirm: confirmPassword });

    if (issue) {
      return BACKUP_PASSWORD_ISSUE_MESSAGE[issue];
    }

    return walletPassword !== undefined && backupPassword === walletPassword ? BACKUP_PASSWORD_SAME_AS_WALLET : null;
  }

  // Creates the backup, or replaces this device's existing one with the current keyrings.
  createBackup({ walletPassword, backupPassword, confirmPassword, overwrite = false }: CreateBackupInput): Promise<CloudBackupStatus> {
    const issue = this.findBackupPasswordIssue(backupPassword, confirmPassword, walletPassword);

    if (issue) {
      return Promise.reject(new AppError(AppErrorCode.WEAK_PASSWORD, issue));
    }

    // The wallet this backup is for; a reset or another wallet written meanwhile makes it stale.
    const vaultRevision = this.vaultService.revision;
    const { resetGeneration } = this.vaultService;

    return this.queue.run(async () => {
      await this.store.signIn();
      this.assertSameVault(vaultRevision, resetGeneration);
      const saved = this.stateRepository.get();
      const pending = this.pendingWriteFor(saved);
      // A first backup whose write was never confirmed keeps its backupId, so a retry leaves no orphan file.
      const backupId = saved?.backupId ?? pending?.backupId ?? createId();
      const versions = saved || pending ? await this.readVersions(backupId, [saved, pending]) : [];
      const previous = this.adoptPendingWrite(pending, versions) ?? saved;
      const reference = previous ?? pending;

      if (reference && versions.length > 0) {
        const change = compareVersions(reference, versions);

        if (change && !overwrite) {
          throw new AppError(AppErrorCode.BACKUP_CONFLICT, CONFLICT_MESSAGE[change]);
        }
      }

      // The newest stored version is kept when older ones are pruned, even if this device knew a later one.
      const newestStored = Math.max(0, ...versions.map(knownRevision).filter(revision => revision !== null));
      const revision = previous || versions.length > 0 ? Math.max(previous?.revision ?? 0, newestStored) + 1 : 1;
      const fileName = backupVersionFileName(backupId, revision, bytesToHex(randomBytes(8)));
      // Only files seen before the write, so a version another device writes meanwhile survives. A single one is
      // the fallback, so there is nothing to prune.
      const previousFiles = versions.length > 1 ? versions.map(version => version.name) : [];

      this.assertSameVault(vaultRevision, resetGeneration);
      const { content, fingerprint, addressLabel } = await this.snapshot(walletPassword, backupId, revision);
      // Opening the vault may cache its seed, which is a write; compare against the vault as read here.
      const snapshotRevision = this.vaultService.revision;
      const encoded = await this.codec.encode(content, backupPassword, addressLabel);
      const next: CloudBackupState = {
        backupId,
        fileName,
        backedUpAt: content.createdAt,
        revision,
        fingerprint,
        ...countKeyrings(content.keyrings),
        ...(previousFiles.length > 0 && { previousFiles }),
      };

      this.assertSameVault(snapshotRevision, resetGeneration);
      this.stateRepository.savePendingWrite(next);
      await this.store.write(fileName, encoded);
      this.assertSameVault(snapshotRevision, resetGeneration);
      // Recorded as uploading until the provider confirms the upload; a local copy alone is no backup.
      this.stateRepository.save({ ...next, uploading: true });
      this.stateRepository.clearPendingWrite();
      const uploadError = await this.checkUpload(next);

      // Older versions stay until this one is uploaded.
      await this.pruneSuperseded(fileName);

      return withUploadError(this.getLocalStatus(), uploadError);
    });
  }

  // Removes this wallet's Adena backup (every stored version of it) from the cloud; the wallet on this device is untouched.
  // Needs the wallet password and a backup this wallet made or restored: after a reset (no wallet, or a new one made
  // without the backup password) nothing can be deleted, so the only recovery copy stays.
  deleteBackup(fileName: string, options: { walletPassword?: string } = {}): Promise<void> {
    const backupId = parseBackupFileName(fileName)?.backupId;

    if (backupId === undefined) {
      return Promise.reject(new AppError(AppErrorCode.INVALID_REQUEST, 'Invalid backup file name'));
    }

    const { walletPassword } = options;

    if (walletPassword === undefined) {
      return Promise.reject(new AppError(AppErrorCode.INVALID_REQUEST, 'Enter your wallet password to delete a backup'));
    }

    return this.queue.run(async () => {
      if (!this.isOwnBackup(backupId)) {
        throw new AppError(AppErrorCode.INVALID_REQUEST, 'Only the backup of this wallet can be deleted');
      }

      // Fails with WALLET_NOT_FOUND when no wallet exists. The verified wallet must still be the stored one when each file
      // goes, and no reset requested from the check on, even one whose wipe still waits behind other vault work.
      const verified = await this.vaultService.verifyPasswordRevision(walletPassword);

      await this.store.signIn();
      // Oldest first, so a deletion stopped midway leaves the newest version in place.
      const names = [...new Set([fileName, ...versionFilesOf(await this.store.list(), backupId).map(file => file.name)])]
        .sort((a, b) => (parseBackupFileName(a)?.revision ?? 0) - (parseBackupFileName(b)?.revision ?? 0));

      for (const name of names) {
        this.assertSameVault(verified.revision, verified.resetGeneration, 'The wallet changed while deleting the backup');

        try {
          await this.store.remove(name);
        }
        catch (error) {
          if (!isAppError(error, AppErrorCode.BACKUP_NOT_FOUND)) {
            throw error;
          }
        }
      }

      // A version that became visible only after the first listing would survive while the record is cleared.
      if (versionFilesOf(await this.store.list(), backupId).length > 0) {
        throw new AppError(AppErrorCode.NETWORK_ERROR, 'Another version of the backup is still syncing and is not deleted yet. Try again in a moment.');
      }

      if (this.stateRepository.get()?.backupId === backupId) {
        this.stateRepository.clear();
      }

      if (this.stateRepository.getPendingWrite()?.backupId === backupId) {
        this.stateRepository.clearPendingWrite();
      }
    });
  }

  // One entry per backup with every version it can open, newest first; unreadable ones are left out unless none is readable.
  // Without `interactive`, Google Drive fails with CLOUD_BACKUP_NOT_SIGNED_IN until access is granted.
  async findBackups(options: { interactive?: boolean } = {}): Promise<RestorableBackup[]> {
    if (options.interactive) {
      await this.store.signIn();
    }

    const files = await this.store.list();
    const backupIds = new Set(files.map(file => parseBackupFileName(file.name)?.backupId).filter(id => id !== undefined));
    const state = this.stateRepository.get();
    const backups: RestorableBackup[] = [];

    for (const backupId of backupIds) {
      const group = versionFilesOf(files, backupId);
      // Pruning keeps only the version each write replaced, so a password from two writes back is no longer listed.
      const readable = group.length === 1 ? [] : readableVersions(await this.readVersionsOf(group, backupId));
      const fallback = group.length === 1 ? group[0] : newestFile(group);
      const versions = readable.length > 0
        ? readable.map(version => ({ name: version.name, modifiedAt: version.modifiedAt, revision: (version.header as BackupHeader).revision }))
        : [{ name: fallback.name, modifiedAt: fallback.modifiedAt, revision: parseBackupFileName(fallback.name)?.revision ?? null }];
      const [newest] = versions;

      backups.push({
        fileName: newest.name,
        modifiedAt: newest.modifiedAt,
        current: backupId === state?.backupId,
        versions: versions.map(({ name, modifiedAt, revision }) => ({ fileName: name, revision, modifiedAt, current: name === state?.fileName })),
      });
    }

    // Labels are read together; one that cannot be read leaves its backup unlabeled.
    const labeled = await Promise.all(backups.map(async (backup) => {
      const address = await this.readAddressLabel(backup.fileName);

      return address ? { ...backup, address } : backup;
    }));

    return labeled.sort((a, b) => b.modifiedAt - a.modifiedAt);
  }

  // Throttled like the wallet password, with its own counter that a factory reset keeps.
  async openBackup(fileName: string, backupPassword: string): Promise<BackupContent> {
    const raw = await this.store.read(fileName);
    // Fails fast on a damaged or renamed file instead of counting it as a wrong password.
    const envelope = this.codec.parseEnvelope(raw);
    const parts = parseBackupFileName(fileName);

    if (parts?.backupId !== envelope.backupId || (parts.revision !== null && parts.revision !== headerOf(envelope).revision)) {
      throw corrupted('file name');
    }

    const content = await this.restoreLimiter.run(() => this.codec.decode(raw, backupPassword));

    openedFiles.set(content, fileName);
    return content;
  }

  // Rebuilds the wallet through WalletService, then records the backup as current for this device.
  // A keyring without account rows gets index 0 there, unless its key already has an account.
  // With `keyringIds` only those keyrings are restored. Such a partial restore is not recorded as this device's
  // backup, so backing up later starts a new backup instead of replacing the fuller copy in the cloud.
  async restoreWallet(content: BackupContent, walletPassword: string, options: { keyringIds?: string[] } = {}): Promise<KeyAccount> {
    const picked = options.keyringIds ? content.keyrings.filter(keyring => options.keyringIds!.includes(keyring.id)) : content.keyrings;

    if (picked.length === 0) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Select a wallet to restore');
    }

    const partial = picked.length < content.keyrings.length;
    const keyrings: KeyringRecord[] = picked.map(toKeyringRecord);
    const accounts = picked
      .flatMap(keyring => accountRowsOf(keyring, content.version).map(account => ({ keyringId: keyring.id, account })))
      .map((entry, order) => ({ ...entry, order: entry.account.position ?? order }))
      .sort((a, b) => a.order - b.order)
      .map(({ keyringId, account }) => ({
        keyringId,
        name: account.name,
        hdIndex: account.hdIndex,
        ...(isAvatarColor(account.avatarColor) && { avatarColor: account.avatarColor }),
      }));
    // Saved inside the restore, so an interrupted one leaves neither a partial wallet nor a stale status.
    const saveState = (): void => this.stateRepository.save({
      backupId: content.backupId,
      fileName: openedFiles.get(content) ?? backupFileName(content.backupId),
      backedUpAt: content.createdAt,
      revision: content.revision,
      fingerprint: fingerprintOf(this.accountService.getAccounts()),
      ...countKeyrings(content.keyrings),
      // The opened file may only exist in the local container (e.g. an iCloud upload blocked by quota).
      uploading: true,
    });

    return this.walletService.restoreWallet({
      keyrings,
      accounts,
      selected: content.selected,
      password: walletPassword,
      ...(!partial && { backupId: content.backupId, onRestored: saveState }),
    });
  }

  private isOwnBackup(backupId: string): boolean {
    const state = this.stateRepository.get();

    return state?.backupId === backupId || this.pendingWriteFor(state)?.backupId === backupId;
  }

  // A pending write only counts for the backup this device tracks (or for a first backup).
  private pendingWriteFor(state: CloudBackupState | null): CloudBackupState | null {
    const pending = this.stateRepository.getPendingWrite();

    return pending && (!state || pending.backupId === state.backupId) ? pending : null;
  }

  // A cloud copy matching the pending write is this device's own write that outlived a JS timeout.
  private adoptPendingWrite(pending: CloudBackupState | null, versions: RemoteVersion[]): CloudBackupState | null {
    if (!pending || !versions.some(version => matches(pending, version.header))) {
      return null;
    }

    // Its upload is checked like any other write of this device.
    const adopted = { ...pending, uploading: true };

    this.stateRepository.save(adopted);
    this.stateRepository.clearPendingWrite();
    return adopted;
  }

  // Marks the recorded write uploaded once the provider confirms it; returns the error of a failed check.
  private async checkUpload(written: CloudBackupState): Promise<unknown> {
    let upload: UploadState;

    try {
      upload = await this.store.uploadStatus(written.fileName);
    }
    catch (error) {
      return error;
    }

    const current = this.stateRepository.get();

    // A backup written meanwhile replaced the record; its own check decides it.
    if (upload === UploadState.UPLOADED && current?.fileName === written.fileName && current.uploading) {
      this.stateRepository.save({ ...current, uploading: false });
    }

    return undefined;
  }

  // Every stored version of a backup; files gone between listing and reading are skipped.
  // Files this device wrote or restored are read even when unlisted, since an iCloud listing can lag behind.
  private async readVersions(backupId: string, known: (CloudBackupState | null)[] = []): Promise<RemoteVersion[]> {
    const files = versionFilesOf(await this.store.list(), backupId);

    for (const state of known) {
      if (state?.backupId === backupId && !files.some(file => file.name === state.fileName)) {
        files.push({ name: state.fileName, modifiedAt: state.backedUpAt });
      }
    }

    return this.readVersionsOf(files, backupId);
  }

  private async readVersionsOf(files: CloudBackupFile[], backupId: string): Promise<RemoteVersion[]> {
    const versions: RemoteVersion[] = [];

    for (const file of files) {
      const nameRevision = parseBackupFileName(file.name)?.revision ?? null;
      const header = await this.readRemoteHeader(file.name);

      if (header !== null) {
        // A header that disagrees with its file name was copied or renamed.
        const consistent = typeof header === 'string' || (header.backupId === backupId && (nameRevision === null || header.revision === nameRevision));

        versions.push({ name: file.name, modifiedAt: file.modifiedAt, nameRevision, header: consistent ? header : RemoteChange.UNREADABLE });
      }
    }

    return versions;
  }

  // Once the recorded write is uploaded and reads back, drops the versions older than the newest earlier one that is
  // readable and uploaded (kept as the fallback). Runs on the queue; a failed removal is retried on the next pass.
  private async pruneSuperseded(fileName: string): Promise<void> {
    const written = this.stateRepository.get();

    if (!written || !hasPreviousFiles(written, fileName)) {
      return;
    }

    try {
      const header = await this.readRemoteHeader(fileName);

      if (header === null || !matches(written, header)) {
        return;
      }

      const { superseded, settled } = await this.supersededBy(written);

      for (const name of superseded) {
        // A restore or reset meanwhile replaced the record; its own backup decides what to keep.
        if (!hasPreviousFiles(this.stateRepository.get(), fileName)) {
          return;
        }

        try {
          await this.store.remove(name);
        }
        catch (error) {
          if (!isAppError(error, AppErrorCode.BACKUP_NOT_FOUND)) {
            throw error;
          }
        }
      }

      // A newer candidate still uploading (or not checkable now) may become the fallback, so the pass is repeated.
      if (settled) {
        this.forgetPreviousFiles(fileName);
      }
    }
    catch {
      // The new version is stored; leftovers are pruned by the next status check or write.
    }
  }

  // The earlier versions that are older than the fallback: the newest earlier one that reads back and is confirmed
  // uploaded, so another device always has a usable previous copy. None qualifying leaves everything in place.
  // `settled` is false while a readable version newer than that fallback is not confirmed uploaded yet.
  // Single files (fixed name) are never returned: an older install can rewrite one between the check and the delete.
  // A file that is gone, or now holds another backup or a newer revision, is left alone.
  private async supersededBy(written: CloudBackupState): Promise<{ superseded: string[]; settled: boolean }> {
    const files: { name: string; header: BackupHeader | RemoteChange }[] = [];

    for (const name of written.previousFiles ?? []) {
      const header = await this.readRemoteHeader(name);

      if (header !== null) {
        files.push({ name, header });
      }
    }

    const readable = files.flatMap(({ name, header }) => {
      const nameRevision = parseBackupFileName(name)?.revision ?? null;
      const own = typeof header !== 'string' && header.backupId === written.backupId && (nameRevision === null || header.revision === nameRevision);

      return own ? [{ name, revision: header.revision }] : [];
    });

    let settled = true;

    for (const fallback of readable.sort((a, b) => b.revision - a.revision)) {
      const upload = await this.uploadOf(fallback.name);

      if (upload === 'pending') {
        settled = false;
      }

      if (upload === 'uploaded') {
        const superseded = files
          .filter(({ name, header }) => {
            const nameRevision = parseBackupFileName(name)?.revision ?? null;

            if (nameRevision === null || nameRevision >= fallback.revision) {
              return false;
            }

            return typeof header === 'string'
              ? header === RemoteChange.UNREADABLE
              : header.backupId === written.backupId && header.revision < fallback.revision;
          })
          .map(({ name }) => name);

        return { superseded, settled };
      }
    }

    return { superseded: [], settled };
  }

  // Not uploaded yet, or not checkable now, counts as pending; a file that is gone is not a candidate any more.
  private async uploadOf(fileName: string): Promise<'uploaded' | 'pending' | 'gone'> {
    try {
      return (await this.store.uploadStatus(fileName)) === UploadState.UPLOADED ? 'uploaded' : 'pending';
    }
    catch (error) {
      return isAppError(error, AppErrorCode.BACKUP_NOT_FOUND) ? 'gone' : 'pending';
    }
  }

  private forgetPreviousFiles(fileName: string): void {
    const current = this.stateRepository.get();

    if (current?.fileName !== fileName) {
      return;
    }

    const { previousFiles: _previousFiles, ...rest } = current;

    this.stateRepository.save(rest);
  }

  // The plaintext header of a cloud file, null when it is gone, or the change when no header can be read.
  private async readRemoteHeader(fileName: string): Promise<BackupHeader | RemoteChange | null> {
    let raw: string;

    try {
      raw = await this.store.read(fileName);
    }
    catch (error) {
      if (isAppError(error, AppErrorCode.BACKUP_NOT_FOUND)) {
        return null;
      }

      throw error;
    }

    try {
      return headerOf(this.codec.parseEnvelope(raw));
    }
    catch (error) {
      if (isAppError(error, AppErrorCode.BACKUP_UNSUPPORTED_VERSION)) {
        // Written by a newer app, so by another install.
        return RemoteChange.UPDATED_ELSEWHERE;
      }

      if (isAppError(error, AppErrorCode.BACKUP_CORRUPTED)) {
        return RemoteChange.UNREADABLE;
      }

      throw error;
    }
  }

  // Best effort: a file that cannot be read (yet) just lists without its label.
  private async readAddressLabel(fileName: string): Promise<string | undefined> {
    try {
      return addressLabelOf(this.codec.parseEnvelope(await this.store.read(fileName)));
    }
    catch {
      return undefined;
    }
  }

  // Keyrings and accounts are read together on the account queue, so the backup matches one consistent state.
  // The reset generation also catches a reset requested after the revision was read, while its wipe still waits.
  private assertSameVault(revision: number, resetGeneration: number, message = 'The wallet changed while backing up'): void {
    if (this.vaultService.revision !== revision || this.vaultService.resetGeneration !== resetGeneration) {
      throw new AppError(AppErrorCode.WALLET_LOCKED, message);
    }
  }

  private snapshot(walletPassword: string, backupId: string, revision: number): Promise<{ content: BackupContent; fingerprint: string; addressLabel?: string }> {
    return this.accountService.runExclusive(async () => {
      // A lock may have landed since the request: the backup goes on, but must not cache a key behind it.
      const vault = await this.vaultService.open(walletPassword, { refreshOnly: true });

      // The list can trail the committed HD layout after a failed list write; the rows must match what a rebuild gives.
      await this.walletService.followRecordedHdIndexes(vault.keyrings);
      // Ledger keyrings hold no secret and older app versions cannot read them, so they stay out of the file.
      const accounts = this.accountService.getKeyAccounts().filter(account => !isLedgerAccount(account));
      const keyrings = vault.keyrings.filter(isBackedUpKeyring).map(record => toBackupKeyring(record, accounts));

      if (keyrings.length === 0) {
        throw new AppError(AppErrorCode.INVALID_REQUEST, LEDGER_ONLY_BACKUP_MESSAGE);
      }

      const current = this.accountService.getCurrentAccount();
      const selected = isKeyAccount(current) && keyrings.some(keyring => keyring.id === current.keyringId && keyring.accounts.some(account => account.hdIndex === current.hdIndex))
        ? { keyringId: current.keyringId, hdIndex: current.hdIndex }
        : undefined;

      assignPositions(keyrings, accounts);
      // The account listed first, which a restore lists the backup by.
      const first = accounts.find(account => keyrings.some(keyring => keyring.id === account.keyringId && keyring.accounts.some(item => item.hdIndex === account.hdIndex && item.position === 0)));

      return {
        addressLabel: first && publicKeyToAddress(fromBase64(first.publicKey)),
        content: {
          version: BACKUP_VERSION,
          backupId,
          createdAt: this.now(),
          revision,
          ...(selected && { selected }),
          keyrings,
        },
        fingerprint: fingerprintOf(accounts),
      };
    });
  }
}

const withUploadError = (status: CloudBackupStatus, error: unknown): CloudBackupStatus =>
  status.kind === 'backedUp' && status.uploading && error !== undefined ? { ...status, uploading: { error } } : status;

// Whether a cloud version is exactly the one this device last wrote or restored.
const matches = (state: CloudBackupState, header: BackupHeader | RemoteChange): boolean =>
  typeof header !== 'string' && header.revision === state.revision && header.createdAt === state.backedUpAt && header.backupId === state.backupId;

// Null when this device's version is present and nothing at or past its revision was written elsewhere.
// Older versions are the ones it replaced. Two writes of the same revision both survive and show up here.
const compareVersions = (state: CloudBackupState, versions: RemoteVersion[]): RemoteChange | null => {
  let own = false;
  let newer = false;
  let unreadable = false;

  for (const version of versions) {
    const { header } = version;

    if (typeof header === 'string') {
      if (version.nameRevision === null || version.nameRevision >= state.revision) {
        newer ||= header === RemoteChange.UPDATED_ELSEWHERE;
        unreadable ||= header !== RemoteChange.UPDATED_ELSEWHERE;
      }
    }
    else if (matches(state, header)) {
      own = true;
    }
    else if (header.revision >= state.revision) {
      newer = true;
    }
  }

  if (newer) {
    return RemoteChange.UPDATED_ELSEWHERE;
  }

  if (unreadable) {
    return RemoteChange.UNREADABLE;
  }

  return own ? null : RemoteChange.ROLLED_BACK;
};

const knownRevision = (version: RemoteVersion): number | null =>
  typeof version.header === 'string' ? version.nameRevision : version.header.revision;

// The record is still the given write, confirmed uploaded, with earlier versions left to prune.
const hasPreviousFiles = (state: CloudBackupState | null, fileName: string): boolean =>
  state?.fileName === fileName && !state.uploading && (state.previousFiles?.length ?? 0) > 0;

const versionFilesOf = (files: CloudBackupFile[], backupId: string): CloudBackupFile[] =>
  files.filter(file => parseBackupFileName(file.name)?.backupId === backupId);

// Readable versions by highest revision; the later write breaks a tie.
const readableVersions = (versions: RemoteVersion[]): RemoteVersion[] => versions
  .filter(version => typeof version.header !== 'string')
  .sort((a, b) => (b.header as BackupHeader).revision - (a.header as BackupHeader).revision || b.modifiedAt - a.modifiedAt);

const newestFile = (files: CloudBackupFile[]): CloudBackupFile => [...files].sort((a, b) => b.modifiedAt - a.modifiedAt)[0];

// Changes when a keyring or account index is added or removed; renames do not count.
// View-only accounts are not backed up, so they do not count either.
// Ledger accounts are not backed up either.
export const fingerprintOf = (accounts: Account[]): string => {
  const layout = accounts.filter(isKeyAccount).filter(account => !isLedgerAccount(account)).map(account => `${account.keyringId}:${account.hdIndex}`).sort().join('\n');

  return bytesToHex(sha256(new TextEncoder().encode(layout)));
};

const countKeyrings = (keyrings: BackupKeyring[]): Pick<CloudBackupState, 'mnemonicCount' | 'privateKeyCount'> => ({
  mnemonicCount: keyrings.filter(keyring => keyring.type === KeyringType.HD_WALLET).length,
  privateKeyCount: keyrings.filter(keyring => keyring.type === KeyringType.PRIVATE_KEY).length,
});

// Display positions follow the account list.
const assignPositions = (keyrings: BackupKeyring[], accounts: KeyAccount[]): void => {
  const order = new Map(accounts.map((account, index) => [`${account.keyringId}:${account.hdIndex}`, index]));

  keyrings
    .flatMap(keyring => keyring.accounts.map(account => ({ account, rank: order.get(`${keyring.id}:${account.hdIndex}`) ?? Number.MAX_SAFE_INTEGER })))
    .sort((a, b) => a.rank - b.rank)
    .forEach((entry, position) => {
      entry.account.position = position;
    });
};

export const LEDGER_ONLY_BACKUP_MESSAGE = 'Ledger accounts are not backed up. Your Ledger and its recovery phrase are the backup.';

type BackedUpKeyringRecord = Exclude<KeyringRecord, { type: typeof KeyringType.LEDGER }>;

const isBackedUpKeyring = (record: KeyringRecord): record is BackedUpKeyringRecord =>
  record.type === KeyringType.HD_WALLET || record.type === KeyringType.PRIVATE_KEY;

// The cached seed is left out: it is derivable from the mnemonic and would only enlarge the secret.
const toBackupKeyring = (record: BackedUpKeyringRecord, accounts: KeyAccount[]): BackupKeyring => {
  const owned: BackupAccount[] = accounts
    .filter(account => account.keyringId === record.id)
    .sort((a, b) => a.hdIndex - b.hdIndex)
    .map(account => ({ name: account.name, hdIndex: account.hdIndex, ...(account.avatarColor && { avatarColor: account.avatarColor }) }));

  return record.type === KeyringType.HD_WALLET
    ? { id: record.id, type: record.type, mnemonic: record.mnemonic, createdAt: record.createdAt, accounts: owned }
    : { id: record.id, type: record.type, privateKey: record.privateKey, createdAt: record.createdAt, accounts: owned };
};

// Older files stood in for a keyring without accounts with an unnamed index-0 row; it is not a real account.
const accountRowsOf = (keyring: BackupKeyring, version: number): BackupAccount[] => {
  const [only] = keyring.accounts;
  const placeholder = version <= PLACEHOLDER_ACCOUNT_VERSION && keyring.accounts.length === 1 && only.name === '' && only.hdIndex === 0;

  return placeholder ? [] : keyring.accounts;
};

const toKeyringRecord = (keyring: BackupKeyring): KeyringRecord =>
  keyring.type === KeyringType.HD_WALLET
    ? { id: keyring.id, type: keyring.type, mnemonic: keyring.mnemonic, createdAt: keyring.createdAt }
    : { id: keyring.id, type: keyring.type, privateKey: keyring.privateKey, createdAt: keyring.createdAt };
