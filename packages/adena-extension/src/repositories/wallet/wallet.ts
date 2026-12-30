import { WalletError } from '@common/errors';
import { StorageManager } from '@common/storage/storage-manager';
import { clearInMemoryKey, decryptPassword, encryptPassword } from '@common/utils/crypto-utils';
import { runAllSteps } from '@common/utils/run-all-steps';

type LocalValueType
  = | 'SERIALIZED'
    | 'CURRENT_ACCOUNT_ID'
    | 'ADDRESS_BOOK'
    | 'QUESTIONNAIRE_EXPIRED_DATE'
    | 'WALLET_CREATION_GUIDE_CONFIRM_DATE'
    | 'ADD_ACCOUNT_GUIDE_CONFIRM_DATE'
    | 'KDF_SALT'
    | 'WALLET_ID'
    | 'AUTO_LOCK_TIMEOUT_MINUTES'
    | 'ENCRYPTED_STORED_PASSWORD';

export const DEFAULT_AUTO_LOCK_TIMEOUT_MINUTES = 5;
export const MAX_AUTO_LOCK_TIMEOUT_MINUTES = 1440;
type SessionValueType = 'ENCRYPTED_KEY' | 'ENCRYPTED_PASSWORD';

export class WalletRepository {
  private localStorage: StorageManager<LocalValueType>;

  private sessionStorage: StorageManager<SessionValueType>;

  constructor(localStorage: StorageManager, sessionStorage: StorageManager) {
    this.localStorage = localStorage;
    this.sessionStorage = sessionStorage;
  }

  public getSerializedWallet = async (): Promise<string> => {
    const serializedWallet = await this.localStorage.get('SERIALIZED');
    if (!serializedWallet || serializedWallet === '') {
      throw new WalletError('NOT_FOUND_SERIALIZED');
    }

    return serializedWallet;
  };

  /** For a read that decides what is written next: another window may have saved. */
  public reload = (): void => {
    this.localStorage.invalidate();
  };

  /** The address book is written here only to change both in one write. */
  public updateSerializedWallet = async (
    serializedWallet: string,
    addressBook?: string | null,
  ): Promise<boolean> => {
    if (addressBook) {
      await this.localStorage.setMany({ SERIALIZED: serializedWallet, ADDRESS_BOOK: addressBook });
    }
    else {
      await this.localStorage.set('SERIALIZED', serializedWallet);
    }

    return true;
  };

  /** Stores a wallet and the account it switches to in one write. */
  public updateSerializedWalletAndAccount = async (
    serializedWallet: string,
    currentAccountId: string,
  ): Promise<void> => {
    await this.localStorage.setMany({
      SERIALIZED: serializedWallet,
      CURRENT_ACCOUNT_ID: currentAccountId,
    });
  };

  public getCurrentAccountId = async (): Promise<string> => {
    return this.localStorage.get('CURRENT_ACCOUNT_ID');
  };

  public updateCurrentAccountId = async (accountId: string): Promise<void> => {
    await this.localStorage.set('CURRENT_ACCOUNT_ID', accountId);
  };

  /** Decides the next id from the stored one in the same write, so no other write comes between. */
  public replaceCurrentAccountId = async (next: (current: string) => string): Promise<void> => {
    await this.localStorage.update('CURRENT_ACCOUNT_ID', next);
  };

  /** A new vault, its salt and its id in one write. */
  public createSerializedWallet = async (
    serializedWallet: string,
    salt: Uint8Array,
    walletId: string,
  ): Promise<void> => {
    await this.localStorage.setMany({
      SERIALIZED: serializedWallet,
      KDF_SALT: Buffer.from(salt).toString('base64'),
      WALLET_ID: walletId,
    });
  };

  /** Null for a wallet stored before wallets had an id. */
  public getWalletId = async (): Promise<string | null> => {
    return (await this.localStorage.get('WALLET_ID')) || null;
  };

  public getEncryptedAddressBook = async (): Promise<string> => {
    return this.localStorage.get('ADDRESS_BOOK');
  };

  public deleteSerializedWallet = async (): Promise<boolean> => {
    await runAllSteps([
      () => this.localStorage.remove('SERIALIZED'),
      () => this.localStorage.remove('WALLET_ID'),
      // Written by earlier versions; a profile that was never migrated still has it.
      () => this.localStorage.remove('ENCRYPTED_STORED_PASSWORD'),
      () => this.localStorage.remove('QUESTIONNAIRE_EXPIRED_DATE'),
    ]);

    return true;
  };

  public existsWalletPassword = async (): Promise<boolean> => {
    try {
      const password = await this.getWalletPassword();
      if (password === '') {
        throw new WalletError('NOT_FOUND_PASSWORD');
      }
    }
    catch (e) {
      return false;
    }

    return true;
  };

  public getSessionCryptPasswords = async (): Promise<{
    iv: string;
    encryptedPassword: string;
  }> => {
    try {
      const iv = await this.sessionStorage.get('ENCRYPTED_KEY');
      const encryptedPassword = await this.sessionStorage.get('ENCRYPTED_PASSWORD');

      return {
        iv,
        encryptedPassword,
      };
    }
    catch (e) {
      console.warn('Failed to get session crypt passwords', e);

      return {
        iv: '',
        encryptedPassword: '',
      };
    }
  };

  public getWalletPassword = async (): Promise<string> => {
    const { iv, encryptedPassword } = await this.getSessionCryptPasswords();

    if (iv === '' || encryptedPassword === '') {
      throw new WalletError('NOT_FOUND_PASSWORD');
    }

    try {
      return decryptPassword(iv, encryptedPassword);
    }
    catch (e) {
      console.log('e', e);
      throw new WalletError('NOT_FOUND_PASSWORD');
    }
  };

  public updateWalletPassword = async (password: string): Promise<boolean> => {
    try {
      const { encryptedKey, encryptedPassword } = await encryptPassword(password);
      await this.sessionStorage.set('ENCRYPTED_KEY', encryptedKey);
      await this.sessionStorage.set('ENCRYPTED_PASSWORD', encryptedPassword);
    }
    catch (e) {
      console.warn('Failed to update wallet password', e);

      return false;
    }

    return true;
  };

  public deleteWalletPassword = async (): Promise<boolean> => {
    await clearInMemoryKey();

    await runAllSteps([
      () => this.sessionStorage.remove('ENCRYPTED_KEY'),
      () => this.sessionStorage.remove('ENCRYPTED_PASSWORD'),
    ]);

    return true;
  };

  public updateStoragePassword = async (password: string): Promise<void> => {
    await this.localStorage.updatePassword(password);
  };

  public getQuestionnaireExpiredDate = async (): Promise<number | null> => {
    const expiredDateTime = await this.localStorage.get('QUESTIONNAIRE_EXPIRED_DATE');
    if (!expiredDateTime) {
      return null;
    }

    return Number(expiredDateTime);
  };

  public updatedQuestionnaireExpiredDate = async (expiredDateTime: number): Promise<void> => {
    await this.localStorage.set('QUESTIONNAIRE_EXPIRED_DATE', expiredDateTime);
  };

  public getWalletCreationGuideConfirmDate = async (): Promise<number | null> => {
    const confirmDate = await this.localStorage.get('WALLET_CREATION_GUIDE_CONFIRM_DATE');
    if (!confirmDate) {
      return null;
    }

    return Number(confirmDate);
  };

  public updateWalletCreationGuideConfirmDate = async (confirmDate: number): Promise<void> => {
    await this.localStorage.set('WALLET_CREATION_GUIDE_CONFIRM_DATE', confirmDate);
  };

  public getAddAccountGuideConfirmDate = async (): Promise<number | null> => {
    const confirmDate = await this.localStorage.get('ADD_ACCOUNT_GUIDE_CONFIRM_DATE');
    if (!confirmDate) {
      return null;
    }

    return Number(confirmDate);
  };

  public updateAddAccountGuideConfirmDate = async (confirmDate: number): Promise<void> => {
    await this.localStorage.set('ADD_ACCOUNT_GUIDE_CONFIRM_DATE', confirmDate);
  };

  public getAutoLockTimeoutMinutes = async (): Promise<number> => {
    const value = await this.localStorage.get('AUTO_LOCK_TIMEOUT_MINUTES');
    if (value === null || value === undefined || value === '') {
      return DEFAULT_AUTO_LOCK_TIMEOUT_MINUTES;
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return DEFAULT_AUTO_LOCK_TIMEOUT_MINUTES;
    }
    return parsed;
  };

  public updateAutoLockTimeoutMinutes = async (minutes: number): Promise<void> => {
    await this.localStorage.set('AUTO_LOCK_TIMEOUT_MINUTES', minutes);
  };

  public getKdfSalt = async (): Promise<Uint8Array | null> => {
    const saltB64 = await this.localStorage.get('KDF_SALT');
    if (!saltB64) {
      return null;
    }
    const salt = Uint8Array.from(Buffer.from(saltB64, 'base64'));
    // Argon2id requires exactly 16-byte salts. Treat any other length
    // (including corrupted base64 like the literal "undefined" string)
    // as missing.
    if (salt.length !== 16) {
      return null;
    }
    return salt;
  };

  public updateKdfSalt = async (salt: Uint8Array): Promise<void> => {
    await this.localStorage.set('KDF_SALT', Buffer.from(salt).toString('base64'));
  };

  public deleteKdfSalt = async (): Promise<boolean> => {
    await this.localStorage.remove('KDF_SALT');
    return true;
  };

  public migrate = async (password: string): Promise<void> => {
    await this.localStorage.updatePassword(password);
  };
}
