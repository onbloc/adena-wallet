import { AppError, AppErrorCode } from '../core/errors';
import { KeyPair, wipeKeyPair } from '../crypto/key-pair';
import { HDKeyring, Keyring, keyringFromRecord, KeyringRecord, LedgerKeyring } from '../crypto/keyring';

// Holds decrypted keyrings in memory while the wallet is unlocked.
export class KeyringSession {
  private keyrings = new Map<string, Keyring>();
  private unlocked = false;
  private closes = 0;
  private readonly closeListeners = new Set<() => void>();

  isUnlocked(): boolean {
    return this.unlocked;
  }

  // Changes on every lock or reset, so work started before one can tell it is stale.
  get epoch(): number {
    return this.closes;
  }

  open(records: KeyringRecord[]): void {
    this.close();

    try {
      records.forEach(record => this.keyrings.set(record.id, keyringFromRecord(record)));
    }
    catch (error) {
      // All or nothing: keyrings loaded before the failing one must not stay in memory.
      this.close();
      throw error;
    }

    this.unlocked = true;
  }

  add(record: KeyringRecord): void {
    this.assertUnlocked();
    this.keyrings.set(record.id, keyringFromRecord(record));
  }

  // Wipes one keyring after it left the vault; signing with it fails from here on.
  remove(keyringId: string): void {
    this.keyrings.get(keyringId)?.destroy();
    this.keyrings.delete(keyringId);
  }

  close(): void {
    this.keyrings.forEach(keyring => keyring.destroy());
    this.keyrings.clear();
    this.unlocked = false;
    this.closes += 1;
    this.closeListeners.forEach((listener) => {
      try {
        listener();
      }
      catch {
        // A failing listener must not keep the session open.
      }
    });
  }

  // Runs on every lock or reset, e.g. to cancel a Ledger request still waiting on the device.
  onClose(listener: () => void): () => void {
    this.closeListeners.add(listener);
    return (): void => {
      this.closeListeners.delete(listener);
    };
  }

  getMnemonic(keyringId: string): string {
    const keyring = this.getKeyring(keyringId);

    if (!(keyring instanceof HDKeyring)) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Keyring has no recovery phrase');
    }

    return keyring.getMnemonic();
  }

  // The private key is wiped as soon as the callback settles.
  async withKeyPair<T>(keyringId: string, hdIndex: number, task: (keyPair: KeyPair) => Promise<T>): Promise<T> {
    const keyPair = await this.getKeyring(keyringId).deriveKeyPair(hdIndex);

    try {
      return await task(keyPair);
    }
    finally {
      wipeKeyPair(keyPair);
    }
  }

  // Ledger accounts read the key stored with the keyring; software keyrings derive it and wipe the private key.
  async getPublicKey(keyringId: string, hdIndex: number): Promise<Uint8Array> {
    return this.getKeyring(keyringId).getPublicKey(hdIndex);
  }

  // The Bluetooth id a Ledger keyring was added from, if it recorded one.
  getLedgerDeviceId(keyringId: string): string | undefined {
    const keyring = this.getKeyring(keyringId);

    return keyring instanceof LedgerKeyring ? keyring.deviceId : undefined;
  }

  // The loaded Ledger keyring that lists this public key (base64), if any.
  findLedgerKeyringId(publicKey: string): string | undefined {
    this.assertUnlocked();

    for (const keyring of this.keyrings.values()) {
      if (keyring instanceof LedgerKeyring && keyring.hasPublicKey(publicKey)) {
        return keyring.id;
      }
    }

    return undefined;
  }

  private getKeyring(keyringId: string): Keyring {
    this.assertUnlocked();
    const keyring = this.keyrings.get(keyringId);

    if (!keyring) {
      throw new AppError(AppErrorCode.WALLET_NOT_FOUND, `Keyring ${keyringId} is not loaded`);
    }

    return keyring;
  }

  private assertUnlocked(): void {
    if (!this.unlocked) {
      throw new AppError(AppErrorCode.WALLET_LOCKED, 'Wallet is locked');
    }
  }
}
