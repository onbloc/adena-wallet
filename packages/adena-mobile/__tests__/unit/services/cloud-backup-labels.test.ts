import { AppErrorCode, isAppError } from '../../../src/core/errors';
import { KeyringType } from '../../../src/crypto/keyring';
import { catchError } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const BACKUP_PASSWORD = 'violet orbit lantern 42';
const NEW_WALLET_PASSWORD = 'quiet meadow trumpet 7';
const PRIVATE_KEY = '1'.repeat(64);

const codeOf = async (run: () => unknown): Promise<unknown> => {
  const error = await catchError(run);

  return isAppError(error) ? error.code : error;
};

const setup = async () => {
  const env = createTestContainer();
  const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });

  return { ...env, account, backup: env.container.cloudBackupService };
};

const create = (backup: Awaited<ReturnType<typeof setup>>['backup']) =>
  backup.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });

describe('CloudBackupService labels and partial restores', () => {
  it('labels a backup with the Gno address of its first account, readable without the password', async () => {
    const source = await setup();

    await source.container.walletService.importPrivateKey(PRIVATE_KEY, 'Imported');
    await create(source.backup);
    const network = source.container.networkService.getCurrentNetwork();
    const first = source.container.accountService.getKeyAccounts()[0];
    const expected = source.container.accountService.getAddress(first, network);
    const raw = JSON.parse([...source.cloudBackupStore.files.values()][0].contents);

    expect(expected.startsWith('g1')).toBe(true);
    expect(raw.address).toBe(expected);

    const target = createTestContainer({ cloudBackup: { files: source.cloudBackupStore.files } });
    const [found] = await target.container.cloudBackupService.findBackups();

    expect(found.address).toBe(expected);
  });

  it('lists a backup without a label when the label is missing or not an address', async () => {
    const source = await setup();

    await create(source.backup);
    const [name, file] = [...source.cloudBackupStore.files.entries()][0];
    const raw = JSON.parse(file.contents);

    source.cloudBackupStore.files.set(name, { ...file, contents: JSON.stringify({ ...raw, address: '<script>' }) });
    const [tampered] = await source.backup.findBackups();

    expect(tampered.address).toBeUndefined();
    // The label is not part of the encrypted copy, so the backup still opens.
    await expect(source.backup.openBackup(name, BACKUP_PASSWORD)).resolves.toMatchObject({ backupId: raw.backupId });

    delete raw.address;
    source.cloudBackupStore.files.set(name, { ...file, contents: JSON.stringify(raw) });
    expect((await source.backup.findBackups())[0].address).toBeUndefined();
  });

  it('restores only the picked keyrings and leaves the cloud backup untracked', async () => {
    const source = await setup();

    await source.container.walletService.importPrivateKey(PRIVATE_KEY, 'Imported');
    await create(source.backup);
    const target = createTestContainer({ cloudBackup: { files: source.cloudBackupStore.files } });
    const [found] = await target.container.cloudBackupService.findBackups();
    const content = await target.container.cloudBackupService.openBackup(found.fileName, BACKUP_PASSWORD);
    const imported = content.keyrings.find(keyring => keyring.type === KeyringType.PRIVATE_KEY)!;

    expect(await codeOf(() => target.container.cloudBackupService.restoreWallet(content, NEW_WALLET_PASSWORD, { keyringIds: [] }))).toBe(AppErrorCode.INVALID_REQUEST);
    expect(await target.container.walletService.getStatus()).toBe('empty');

    const selected = await target.container.cloudBackupService.restoreWallet(content, NEW_WALLET_PASSWORD, { keyringIds: [imported.id] });

    expect(selected.name).toBe('Imported');
    expect(target.container.accountService.getKeyAccounts().map(account => account.keyringType)).toEqual([KeyringType.PRIVATE_KEY]);
    // A later backup must not replace the fuller copy, so this device does not adopt it.
    expect(target.container.cloudBackupService.getLocalStatus()).toEqual({ kind: 'none' });
  });
});
