import { ChromeLocalStorage } from './chrome-local-storage';
import { Storage } from './storage';

type objectType = { [key in string]: any };

export class StorageManager<T extends string = string> {
  private storage: Storage;

  constructor(storage?: Storage) {
    this.storage = storage ?? new ChromeLocalStorage();
  }

  get = async (valueType: T): Promise<string> => {
    const value = await this.storage.get(valueType);
    if (value === undefined || value === null) {
      return '';
    }
    return `${value}`;
  };

  set = async (valueType: T, value: string | number): Promise<void> => {
    await this.storage.set(valueType, `${value}`);
  };

  /** Several values from one read; each missing one is ''. */
  getMany = async (valueTypes: readonly T[]): Promise<Record<T, string>> => {
    if (!this.storage.getMany) {
      throw new Error('This storage cannot read several values at once');
    }
    const values = await this.storage.getMany(valueTypes);
    return Object.fromEntries(valueTypes.map((key) => {
      const value = values[key];
      return [key, value === undefined || value === null ? '' : `${value}`];
    })) as Record<T, string>;
  };

  /** The next read sees what other documents have stored. */
  invalidate = (): void => {
    this.storage.invalidate?.();
  };

  /** All of the values are stored, or none. */
  setMany = async (values: Partial<Record<T, string>>): Promise<void> => {
    if (!this.storage.setMany) {
      throw new Error('This storage cannot write several values at once');
    }
    await this.storage.setMany(values as Record<string, unknown>);
  };

  remove = async (valueType: T): Promise<void> => {
    await this.storage.remove(valueType);
  };

  clear = async (): Promise<void> => {
    await this.storage.clear();
  };

  getToNumbers = async (valueType: T): Promise<Array<number>> => {
    return this.storage.get(valueType);
  };

  setByNumbers = async (valueType: T, values: Array<number>): Promise<void> => {
    await this.storage.set(valueType, values);
  };

  getToObject = async <R extends objectType = objectType>(valueType: T): Promise<R> => {
    return this.storage.get(valueType);
  };

  setByObject = async (valueType: T, value: objectType): Promise<void> => {
    await this.storage.set(valueType, value);
  };

  /** Read-modify-write that does not lose a concurrent update from another page. */
  updateObject = async <R extends objectType = objectType>(
    valueType: T,
    updater: (value: R | undefined) => R,
  ): Promise<void> => {
    if (this.storage.update) {
      await this.storage.update(valueType, updater as (value: unknown) => unknown);
      return;
    }
    await this.storage.set(valueType, updater(await this.storage.get(valueType)));
  };

  updatePassword = async (password: string): Promise<void> => {
    if (this.storage instanceof ChromeLocalStorage) {
      let storagePassword = password;
      await this.storage.updatePassword(storagePassword);
      storagePassword = '';
    }
  };
}
