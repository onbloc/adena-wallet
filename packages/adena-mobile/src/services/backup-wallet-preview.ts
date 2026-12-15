import { wipeKeyPair } from '../crypto/key-pair';
import { keyringFromRecord, KeyringType } from '../crypto/keyring';
import { Network } from '../domain/network';
import { ChainRegistry } from '../repositories/chain/chain-registry';
import { BackupAccount, BackupContent, BackupKeyring, PLACEHOLDER_ACCOUNT_VERSION } from '../security/backup-codec';

// One wallet (keyring) of a decrypted backup, shown by the account it lists first.
export interface BackupWalletPreview {
  keyringId: string;
  keyringType: KeyringType;
  name: string;
  address: string;
}

// The keyring's first account in the wallet's order; a keyring without account rows restores index 0.
const leadAccountOf = (keyring: BackupKeyring, version: number): BackupAccount | null => {
  const rows = keyring.accounts.filter(account => !(version <= PLACEHOLDER_ACCOUNT_VERSION && keyring.accounts.length === 1 && account.name === '' && account.hdIndex === 0));

  return [...rows].sort((a, b) => (a.position ?? a.hdIndex) - (b.position ?? b.hdIndex))[0] ?? null;
};

// Addresses of every wallet in a decrypted backup on the given network, in the order the wallet listed them.
// Keys are derived one at a time and wiped right after.
export const previewBackupWallets = async (content: BackupContent, chainRegistry: ChainRegistry, network: Network): Promise<BackupWalletPreview[]> => {
  const chain = chainRegistry.forNetwork(network);
  const previews: (BackupWalletPreview & { order: number })[] = [];

  for (const [index, keyring] of content.keyrings.entries()) {
    const lead = leadAccountOf(keyring, content.version);
    const signer = keyringFromRecord(keyring.type === KeyringType.HD_WALLET
      ? { id: keyring.id, type: keyring.type, mnemonic: keyring.mnemonic, createdAt: keyring.createdAt }
      : { id: keyring.id, type: keyring.type, privateKey: keyring.privateKey, createdAt: keyring.createdAt });

    try {
      const keyPair = await signer.deriveKeyPair(lead?.hdIndex ?? 0);

      try {
        previews.push({
          keyringId: keyring.id,
          keyringType: keyring.type,
          name: lead?.name || `Wallet ${index + 1}`,
          address: chain.deriveAddress(keyPair.publicKey, network),
          // Positions are all set (v2+) or all absent; keyrings without accounts go last.
          order: lead ? lead.position ?? index : Number.MAX_SAFE_INTEGER,
        });
      }
      finally {
        wipeKeyPair(keyPair);
      }
    }
    finally {
      signer.destroy();
    }
  }

  return previews.sort((a, b) => a.order - b.order).map(({ order: _order, ...preview }) => preview);
};
