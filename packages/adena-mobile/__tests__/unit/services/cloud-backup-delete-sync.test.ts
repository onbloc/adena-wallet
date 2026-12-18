import { AppErrorCode, isAppError } from '../../../src/core/errors';
import { backupVersionFileName, CloudBackupProvider } from '../../../src/repositories/cloud-backup/cloud-backup-store';
import { NativeCloudBackupStore } from '../../../src/repositories/cloud-backup/native-cloud-backup-store';
import { createFakeNativeCloudBackup } from '../../helpers/fake-native-cloud-backup';
import { catchError } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const BACKUP_PASSWORD = 'violet orbit lantern 42';

const codeOf = async (run: () => unknown): Promise<unknown> => {
  const error = await catchError(run);

  return isAppError(error) ? error.code : error;
};

const setup = async (provider: CloudBackupProvider = CloudBackupProvider.ICLOUD) => {
  const fake = createFakeNativeCloudBackup();
  const env = createTestContainer({ cloudBackupStoreOverride: new NativeCloudBackupStore(fake.native, provider) });

  await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
  await env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
  const [fileName] = [...fake.files.keys()];

  return { ...fake, backup: env.container.cloudBackupService, fileName };
};

describe('CloudBackupService delete of a backup the cloud has not synced yet', () => {
  it('does not report a backup as deleted while iCloud still lists it, and finishes on retry once it synced', async () => {
    const { backup, files, syncing, fileName } = await setup();

    syncing.add(fileName);
    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.NETWORK_ERROR);
    expect(files.has(fileName)).toBe(true);
    expect(backup.getLocalStatus()).toMatchObject({ kind: 'backedUp' });
    expect((await backup.findBackups()).map(item => item.fileName)).toEqual([fileName]);

    syncing.delete(fileName);
    await backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD });
    expect(files.size).toBe(0);
    expect(backup.getLocalStatus()).toEqual({ kind: 'none' });
  });

  it('fails when only another, not yet downloaded version of the backup stays behind', async () => {
    const { backup, files, syncing, fileName } = await setup();
    const backupId = fileName.slice('adena-backup-'.length, 'adena-backup-'.length + 32);
    const remote = backupVersionFileName(backupId, 99, 'c'.repeat(16));

    files.set(remote, '{}');
    syncing.add(remote);
    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.NETWORK_ERROR);
    expect([...files.keys()]).toEqual([remote]);
    expect(backup.getLocalStatus()).toMatchObject({ kind: 'backedUp' });

    syncing.clear();
    await backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD });
    expect(files.size).toBe(0);
    expect(backup.getLocalStatus()).toEqual({ kind: 'none' });
  });

  it('keeps the backup recorded when another version first appears after the delete', async () => {
    const { backup, native, files, fileName } = await setup();
    const backupId = fileName.slice('adena-backup-'.length, 'adena-backup-'.length + 32);
    const late = backupVersionFileName(backupId, 99, 'd'.repeat(16));
    const remove = native.remove.getMockImplementation()!;

    // Absent from the first listing; becomes visible once the known version is removed.
    native.remove.mockImplementationOnce(async (name: string) => {
      await remove(name);
      files.set(late, '{}');
    });
    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.NETWORK_ERROR);
    expect([...files.keys()]).toEqual([late]);
    expect(backup.getLocalStatus()).toMatchObject({ kind: 'backedUp' });

    await backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD });
    expect(files.size).toBe(0);
    expect(backup.getLocalStatus()).toEqual({ kind: 'none' });
  });

  it('fails on Google Drive too when a deleted file is still listed', async () => {
    const { backup, files, syncing, fileName } = await setup(CloudBackupProvider.GOOGLE_DRIVE);

    syncing.add(fileName);
    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.NETWORK_ERROR);
    expect(files.has(fileName)).toBe(true);
    expect(backup.getLocalStatus()).toMatchObject({ kind: 'backedUp' });
  });

  it('keeps the backup recorded when the native remove reports not found while the file is still listed', async () => {
    const { backup, native, files, fileName } = await setup();

    native.remove.mockRejectedValueOnce({ code: 'E_NOT_FOUND' });
    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.NETWORK_ERROR);
    expect(files.has(fileName)).toBe(true);
    expect(backup.getLocalStatus()).toMatchObject({ kind: 'backedUp' });

    await backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD });
    expect(files.size).toBe(0);
    expect(backup.getLocalStatus()).toEqual({ kind: 'none' });
  });

  it('keeps the backup recorded when the listing after the delete reports not found', async () => {
    const { backup, native, files, syncing, fileName } = await setup(CloudBackupProvider.GOOGLE_DRIVE);
    const list = native.list.getMockImplementation()!;

    // The delete did not take, and the check listing fails with a Drive 404 (E_NOT_FOUND).
    syncing.add(fileName);
    native.list.mockImplementationOnce(list).mockRejectedValueOnce({ code: 'E_NOT_FOUND' });
    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.NETWORK_ERROR);
    expect(files.has(fileName)).toBe(true);
    expect(backup.getLocalStatus()).toMatchObject({ kind: 'backedUp' });
  });

  it('keeps the backup recorded when the listing after the delete fails', async () => {
    const { backup, native, files, fileName } = await setup();
    const list = native.list.getMockImplementation()!;

    // The first listing finds the versions; the check after the delete cannot reach iCloud.
    native.list.mockImplementationOnce(list).mockRejectedValueOnce({ code: 'E_NETWORK' });
    expect(await codeOf(() => backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }))).toBe(AppErrorCode.NETWORK_ERROR);
    expect(backup.getLocalStatus()).toMatchObject({ kind: 'backedUp' });

    await backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD });
    expect(files.size).toBe(0);
    expect(backup.getLocalStatus()).toEqual({ kind: 'none' });
  });
});
