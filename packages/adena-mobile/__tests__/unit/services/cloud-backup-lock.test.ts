import { VaultService } from '../../../src/services/vault.service';
import { catchError } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const BACKUP_PASSWORD = 'violet orbit lantern 42';

const setup = async () => {
  const { container, cloudBackupStore } = createTestContainer();
  const { walletService, cloudBackupService: backup } = container;
  const { vaultService } = walletService as unknown as { vaultService: VaultService };

  await walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
  const create = () => backup.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });

  return { walletService, backup, vaultService, cloudBackupStore, create };
};

describe('a lock during a backup operation', () => {
  it('leaves no vault key behind when it lands while creating', async () => {
    const { walletService, vaultService, cloudBackupStore, create } = await setup();
    const signIn = cloudBackupStore.signIn.bind(cloudBackupStore);

    jest.spyOn(cloudBackupStore, 'signIn').mockImplementation(async () => {
      await signIn();
      walletService.lock();
    });
    // The backup goes on behind the lock.
    expect(await create()).toMatchObject({ kind: 'backedUp' });
    expect(vaultService.hasSessionKey()).toBe(false);
  });

  it('leaves no vault key behind when it lands before the delete check', async () => {
    const { walletService, backup, vaultService, cloudBackupStore, create } = await setup();

    await create();
    const fileName = [...cloudBackupStore.files.keys()][0];
    const deletion = catchError(() => backup.deleteBackup(fileName, { walletPassword: TEST_PASSWORD }));

    walletService.lock();
    await deletion;
    expect(vaultService.hasSessionKey()).toBe(false);
  });
});
