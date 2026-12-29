import { StorageManager } from '@common/storage/storage-manager';
import {
  decryptXChacha20,
  EncryptedData,
  encryptXChacha20,
} from 'adena-module';

type LocalValueType = 'ADDRESS_BOOK' | 'UNREADABLE_ADDRESS_BOOKS';

export interface AddressBookItem {
  id: string;
  name: string;
  address: string;
  createdAt: string;
}

type VaultKey = { password: string; salt: Uint8Array };

/**
 * A stored address book that does not open. `key`: sealed under another password or salt;
 * `format`: it opens, or is not sealed data, but is not a list of contacts.
 */
export class AddressBookUnreadableError extends Error {
  constructor(public readonly reason: 'key' | 'format') {
    super(`The stored address book cannot be read (${reason})`);
    this.name = 'AddressBookUnreadableError';
  }
}

const isSealed = (value: unknown): value is EncryptedData =>
  typeof value === 'object' && value !== null
  && typeof (value as EncryptedData).ciphertext === 'string'
  && typeof (value as EncryptedData).nonce === 'string';

const isItem = (value: unknown): value is AddressBookItem => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { id, name, address, createdAt } = value as Record<string, unknown>;
  return [id, name, address, createdAt].every(field => typeof field === 'string');
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  }
  catch {
    throw new AddressBookUnreadableError('format');
  }
};

/** The stored address book sealed for a new password; null when there is none that opens. */
export const reencryptAddressBook = async (
  stored: string,
  previous: VaultKey,
  next: VaultKey,
): Promise<string | null> => {
  if (!stored) {
    return null;
  }
  let addressBook: string;
  try {
    addressBook = await decryptXChacha20(JSON.parse(stored), previous.password, previous.salt);
  }
  catch {
    return null;
  }
  return JSON.stringify(await encryptXChacha20(addressBook, next.password, next.salt));
};

export class WalletAddressRepository {
  private localStorage: StorageManager<LocalValueType>;

  constructor(localStorage: StorageManager) {
    this.localStorage = localStorage;
  }

  /** For a read that decides what is written next: another window may have saved. */
  public reload = (): void => {
    this.localStorage.invalidate();
  };

  /** Empty when nothing is stored; throws `AddressBookUnreadableError` when it does not open. */
  public getAddressBook = async (
    password: string,
    salt: Uint8Array,
  ): Promise<AddressBookItem[]> => {
    const { items, setAside } = await this.getAddressBookForChange(password, salt);
    if (setAside !== null) {
      throw new AddressBookUnreadableError('key');
    }
    return items;
  };

  /**
   * For a change: a book sealed under another key comes back as `setAside` with no items,
   * so the change starts a new book and keeps that value. Any other unreadable value throws.
   */
  public getAddressBookForChange = async (
    password: string,
    salt: Uint8Array,
  ): Promise<{ items: AddressBookItem[]; setAside: string | null }> => {
    const stored = await this.localStorage.get('ADDRESS_BOOK');
    if (!stored) {
      return { items: [], setAside: null };
    }
    const sealed = parseJson(stored);
    if (!isSealed(sealed)) {
      throw new AddressBookUnreadableError('format');
    }
    let addressBookRaw: string;
    try {
      addressBookRaw = await decryptXChacha20(sealed, password, salt);
    }
    catch {
      return { items: [], setAside: stored };
    }
    const items = parseJson(addressBookRaw);
    if (!Array.isArray(items) || !items.every(isItem)) {
      throw new AddressBookUnreadableError('format');
    }
    return { items, setAside: null };
  };

  /** `setAside` is the unreadable stored value, kept in the same write that replaces it. */
  public updateAddressBook = async (
    addressBook: AddressBookItem[],
    password: string,
    salt: Uint8Array,
    setAside: string | null = null,
  ): Promise<void> => {
    const addressBookRaw = JSON.stringify(addressBook);
    const encrypted = JSON.stringify(await encryptXChacha20(addressBookRaw, password, salt));
    if (setAside === null) {
      await this.localStorage.set('ADDRESS_BOOK', encrypted);
      return;
    }
    const kept = await this.getUnreadableAddressBooks();
    await this.localStorage.setMany({
      ADDRESS_BOOK: encrypted,
      UNREADABLE_ADDRESS_BOOKS: JSON.stringify(kept.includes(setAside) ? kept : [...kept, setAside]),
    });
  };

  /** Address books that were set aside because they did not open, oldest first. */
  public getUnreadableAddressBooks = async (): Promise<string[]> => {
    const stored = await this.localStorage.get('UNREADABLE_ADDRESS_BOOKS');
    if (!stored) {
      return [];
    }
    try {
      const kept: unknown = JSON.parse(stored);
      if (Array.isArray(kept) && kept.every(value => typeof value === 'string')) {
        return kept;
      }
    }
    catch {
      // Kept as one value below.
    }
    return [stored];
  };

  public deleteAddress = async (): Promise<void> => {
    await this.localStorage.remove('ADDRESS_BOOK');
    await this.localStorage.remove('UNREADABLE_ADDRESS_BOOKS');
  };
}
