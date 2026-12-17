import { AppError, AppErrorCode, isAppError } from '../../../src/core/errors';
import { StorageKey } from '../../../src/migration/storage-keys';
import { backupFileName, parseBackupFileName } from '../../../src/repositories/cloud-backup/cloud-backup-store';
import { VaultService } from '../../../src/services/vault.service';
import { catchError } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const BACKUP_PASSWORD = 'violet orbit lantern 42';
const NEW_WALLET_PASSWORD = 'quiet meadow trumpet 7';

const codeOf = async (run: () => unknown): Promise<unknown> => {
  const error = await catchError(run);

  return isAppError(error) ? error.code : error;
};

const setup = async () => {
  let clock = 1_700_000_000_000;
  const env = createTestContainer({ now: () => clock });

  await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });

  return {
    ...env,
    backup: env.container.cloudBackupService,
    tick: (): void => {
      clock += 1000;
    },
  };
};

const create = (backup: Awaited<ReturnType<typeof setup>>['backup']) =>
  backup.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD, overwrite: false });

// Deleting is the one irreversible cloud action: it needs this wallet's password and this wallet's own backup.
describe('CloudBackupService deleteBackup', () => {
  it('never deletes a backup this wallet did not make or restore', async () => {
    const { backup, cloudBackupStore } = await setup();
    const other = backupFileName('5'.repeat(32));

    await create(backup);
    cloudBackupStore.files.set(other, { contents: '{}', modifiedAt: 1 });
    const removed = jest.spyOn(cloudBackupStore, 'remove');

    expect(await codeOf(() => backup.deleteBackup(other, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.INVALID_REQUEST);
    expect(removed).not.toHaveBeenCalled();
    expect(cloudBackupStore.files.has(other)).toBe(true);
  });

  it('deletes nothing without a wallet, with or without a password', async () => {
    const env = createTestContainer();
    const fileName = backupFileName('6'.repeat(32));
    const service = env.container.cloudBackupService;

    env.cloudBackupStore.files.set(fileName, { contents: '{}', modifiedAt: 1 });
    const removed = jest.spyOn(env.cloudBackupStore, 'remove');

    expect(await codeOf(() => service.deleteBackup(fileName))).toBe(AppErrorCode.INVALID_REQUEST);
    expect(await codeOf(() => service.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.INVALID_REQUEST);
    expect(removed).not.toHaveBeenCalled();
    expect(env.cloudBackupStore.signInCalls).toBe(0);
    expect(env.cloudBackupStore.files.size).toBe(1);
  });

  it('keeps the backup after a factory reset, also once a new wallet is made', async () => {
    const { backup, cloudBackupStore, container } = await setup();

    await create(backup);
    const [fileName] = [...cloudBackupStore.files.keys()];
    const removed = jest.spyOn(cloudBackupStore, 'remove');

    await container.appResetService.resetAll();
    expect(await codeOf(() => backup.deleteBackup(fileName))).toBe(AppErrorCode.INVALID_REQUEST);
    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.INVALID_REQUEST);

    // A wallet made without the backup password gets no say over it.
    await container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: NEW_WALLET_PASSWORD });
    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: NEW_WALLET_PASSWORD }))).toBe(AppErrorCode.INVALID_REQUEST);
    expect(removed).not.toHaveBeenCalled();
    expect(cloudBackupStore.files.has(fileName)).toBe(true);
    expect(await backup.openBackup(fileName, BACKUP_PASSWORD)).toBeDefined();
  });

  it('fails closed when the record of this backup outlives its wallet', async () => {
    const { backup, cloudBackupStore, container, keyValueStore } = await setup();

    await create(backup);
    const [fileName] = [...cloudBackupStore.files.keys()];
    const record = keyValueStore.getString(StorageKey.CLOUD_BACKUP);

    await container.appResetService.resetAll();
    // E.g. a reset that wiped the vault but not the general store.
    keyValueStore.setString(StorageKey.CLOUD_BACKUP, record!);
    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.WALLET_NOT_FOUND);
    expect(cloudBackupStore.files.has(fileName)).toBe(true);
  });

  it('stops deleting when the wallet is reset while the deletion runs', async () => {
    const { backup, cloudBackupStore, container, tick } = await setup();

    await create(backup);
    tick();
    await create(backup);
    expect(cloudBackupStore.files.size).toBe(2);
    const [fileName] = [...cloudBackupStore.files.keys()];
    let reset: Promise<void> | undefined;

    // The reset lands after the password check and before the files go.
    jest.spyOn(cloudBackupStore, 'list').mockImplementationOnce(async () => {
      reset = container.appResetService.resetAll();
      await reset;
      return [...cloudBackupStore.files].map(([name, file]) => ({ name, modifiedAt: file.modifiedAt }));
    });
    const removed = jest.spyOn(cloudBackupStore, 'remove');

    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.WALLET_LOCKED);
    expect(reset).toBeDefined();
    expect(removed).not.toHaveBeenCalled();
    expect(cloudBackupStore.files.size).toBe(2);
  });

  it('stops deleting when the wallet is reset right after the password check', async () => {
    const { backup, cloudBackupStore, container } = await setup();

    await create(backup);
    const [fileName] = [...cloudBackupStore.files.keys()];
    const removed = jest.spyOn(cloudBackupStore, 'remove');
    const verify = VaultService.prototype.verifyPasswordRevision;
    let reset: Promise<void> | undefined;

    // Queued right behind the password check on the vault queue, so the wipe lands before the deletion goes on.
    jest.spyOn(VaultService.prototype, 'verifyPasswordRevision').mockImplementationOnce(function (this: VaultService, password: string) {
      const verified = verify.call(this, password);

      reset = container.appResetService.resetAll();
      return verified;
    });

    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.WALLET_LOCKED);
    await reset;
    expect(removed).not.toHaveBeenCalled();
    expect(cloudBackupStore.files.has(fileName)).toBe(true);
  });

  it('deletes nothing when a reset is requested while the password is being checked', async () => {
    const { backup, cloudBackupStore, container } = await setup();

    await create(backup);
    const [fileName] = [...cloudBackupStore.files.keys()];
    const openChecked = (VaultService.prototype as unknown as { openChecked: (password: string) => Promise<unknown> }).openChecked;
    let busy: Promise<void> | undefined;
    let reset: Promise<void> | undefined;

    // The reset is requested mid-check, behind other vault work, so its wipe runs only after that work.
    jest.spyOn(VaultService.prototype as unknown as { openChecked: (password: string) => Promise<unknown> }, 'openChecked')
      .mockImplementationOnce(async function (this: VaultService, password: string) {
        busy = backup.verifyWalletPassword(TEST_PASSWORD);
        reset = container.appResetService.resetAll();
        return openChecked.call(this, password);
      });
    const removed = jest.spyOn(cloudBackupStore, 'remove');

    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.WALLET_LOCKED);
    await busy?.catch(() => undefined);
    await reset;
    expect(removed).not.toHaveBeenCalled();
    expect(cloudBackupStore.files.has(fileName)).toBe(true);
  });

  it('records no backup for a wallet whose reset was requested while it was being read', async () => {
    const { backup, cloudBackupStore, container } = await setup();
    const open = VaultService.prototype.open;
    let busy: Promise<void> | undefined;
    let reset: Promise<void> | undefined;

    // Requested while the snapshot reads the vault, behind other vault work, so the wipe waits for that work.
    jest.spyOn(VaultService.prototype, 'open').mockImplementationOnce(function (this: VaultService, password: string) {
      const opened = open.call(this, password);

      busy = backup.verifyWalletPassword(TEST_PASSWORD);
      reset = container.appResetService.resetAll();
      return opened;
    });

    expect(await codeOf(() => create(backup))).toBe(AppErrorCode.WALLET_LOCKED);
    await busy?.catch(() => undefined);
    await reset;
    expect(cloudBackupStore.files.size).toBe(0);
    expect(backup.getLocalStatus()).toEqual({ kind: 'none' });
  });

  it('stops when a reset is queued behind other vault work', async () => {
    const { backup, cloudBackupStore, container } = await setup();

    await create(backup);
    const [fileName] = [...cloudBackupStore.files.keys()];
    const list = cloudBackupStore.list.bind(cloudBackupStore);
    let busy: Promise<void> | undefined;
    let reset: Promise<void> | undefined;

    // A password check holds the vault queue, so the wipe itself only runs after the files would have gone.
    jest.spyOn(cloudBackupStore, 'list').mockImplementationOnce(() => {
      busy = backup.verifyWalletPassword(TEST_PASSWORD);
      reset = container.appResetService.resetAll();
      return list();
    });
    const removed = jest.spyOn(cloudBackupStore, 'remove');

    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.WALLET_LOCKED);
    await busy;
    await reset;
    expect(removed).not.toHaveBeenCalled();
    expect(cloudBackupStore.files.has(fileName)).toBe(true);
  });

  it('removes the oldest version first and keeps the newest when stopped midway', async () => {
    const { backup, cloudBackupStore, container, tick } = await setup();

    await create(backup);
    tick();
    await create(backup);
    const revisions = (): (number | null)[] => [...cloudBackupStore.files.keys()].map(name => parseBackupFileName(name)?.revision ?? null).sort();
    const status = backup.getLocalStatus();
    const remove = cloudBackupStore.remove.bind(cloudBackupStore);

    expect(revisions()).toEqual([1, 2]);
    // Another vault write (an account import) lands after the first file went.
    jest.spyOn(cloudBackupStore, 'remove').mockImplementationOnce(async (name) => {
      await remove(name);
      await container.walletService.importPrivateKey('1'.repeat(64), 'Imported');
    });

    expect(await codeOf(() => backup.deleteBackup(status.kind === 'backedUp' ? status.fileName : '', { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.WALLET_LOCKED);
    expect(revisions()).toEqual([2]);
    expect(backup.getLocalStatus()).toMatchObject({ kind: 'backedUp' });
    expect(await backup.getStatus()).not.toHaveProperty('remoteChange');

    // The record stays, so trying again finishes the deletion.
    await backup.deleteBackup(status.kind === 'backedUp' ? status.fileName : '', { walletPassword: TEST_PASSWORD });
    expect(cloudBackupStore.files.size).toBe(0);
    expect(backup.getLocalStatus()).toEqual({ kind: 'none' });
  });

  it('deletes a first backup whose write was never confirmed', async () => {
    const { backup, cloudBackupStore, keyValueStore } = await setup();

    // The write lands in the cloud but the call fails, so only the pending write records it.
    jest.spyOn(cloudBackupStore, 'write').mockImplementationOnce(async (name, contents) => {
      cloudBackupStore.files.set(name, { contents, modifiedAt: 1 });
      throw new AppError(AppErrorCode.NETWORK_ERROR);
    });
    expect(await codeOf(() => create(backup))).toBe(AppErrorCode.NETWORK_ERROR);
    expect(keyValueStore.getString(StorageKey.CLOUD_BACKUP)).toBeUndefined();
    const [fileName] = [...cloudBackupStore.files.keys()];

    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: 'wrong password!' }))).toBe(AppErrorCode.INVALID_PASSWORD);
    await backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD });
    expect(cloudBackupStore.files.size).toBe(0);
    expect(keyValueStore.getString(StorageKey.CLOUD_BACKUP_PENDING_WRITE)).toBeUndefined();
  });
});
