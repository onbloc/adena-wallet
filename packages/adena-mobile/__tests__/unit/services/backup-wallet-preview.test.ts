import { KeyringType } from '../../../src/crypto/keyring';
import { BACKUP_VERSION, BackupContent, PLACEHOLDER_ACCOUNT_VERSION } from '../../../src/security/backup-codec';
import { previewBackupWallets } from '../../../src/services/backup-wallet-preview';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const PRIVATE_KEY = '1'.repeat(64);

const content = (overrides: Partial<BackupContent> = {}): BackupContent => ({
  version: BACKUP_VERSION,
  backupId: 'a'.repeat(32),
  createdAt: 1,
  revision: 1,
  keyrings: [
    { id: 'k1', type: KeyringType.HD_WALLET, mnemonic: TEST_MNEMONIC, createdAt: 1, accounts: [{ name: 'Savings', hdIndex: 3, position: 2 }, { name: 'Main', hdIndex: 1, position: 1 }] },
    { id: 'k2', type: KeyringType.PRIVATE_KEY, privateKey: PRIVATE_KEY, createdAt: 2, accounts: [{ name: 'Imported', hdIndex: 0, position: 0 }] },
  ],
  ...overrides,
});

describe('previewBackupWallets', () => {
  it('shows each wallet by its first account, in the wallet order, with the address the restore creates', async () => {
    const { container } = createTestContainer();
    const network = container.networkService.getCurrentNetwork();
    const previews = await previewBackupWallets(content(), container.chainRegistry, network);

    expect(previews.map(({ keyringId, name, keyringType }) => ({ keyringId, name, keyringType }))).toEqual([
      { keyringId: 'k2', name: 'Imported', keyringType: KeyringType.PRIVATE_KEY },
      { keyringId: 'k1', name: 'Main', keyringType: KeyringType.HD_WALLET },
    ]);

    await container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [1] });
    const [main] = container.accountService.getAccounts();

    expect(previews[1].address).toBe(container.accountService.getAddress(main, network));
  });

  it('names a wallet without accounts and puts it last', async () => {
    const { container } = createTestContainer();
    const network = container.networkService.getCurrentNetwork();
    const legacy = content({
      version: PLACEHOLDER_ACCOUNT_VERSION,
      keyrings: [
        { id: 'k1', type: KeyringType.HD_WALLET, mnemonic: TEST_MNEMONIC, createdAt: 1, accounts: [{ name: '', hdIndex: 0 }] },
        { id: 'k2', type: KeyringType.PRIVATE_KEY, privateKey: PRIVATE_KEY, createdAt: 2, accounts: [{ name: 'Imported', hdIndex: 0 }] },
      ],
    });

    expect((await previewBackupWallets(legacy, container.chainRegistry, network)).map(preview => preview.name)).toEqual(['Imported', 'Wallet 1']);
  });
});
