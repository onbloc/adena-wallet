import { StorageModel } from '@common/storage';

import { StorageModelDataV001, StorageModelV001 } from './migrations/v001/storage-model-v001';
import { StorageMigration002 } from './migrations/v002/storage-migration-v002';
import { StorageModelV002 } from './migrations/v002/storage-model-v002';
import { StorageMigration003 } from './migrations/v003/storage-migration-v003';
import { StorageModelV003 } from './migrations/v003/storage-model-v003';
import { StorageMigration004 } from './migrations/v004/storage-migration-v004';
import { StorageModelV004 } from './migrations/v004/storage-model-v004';
import { StorageMigration005 } from './migrations/v005/storage-migration-v005';
import { StorageModelV005 } from './migrations/v005/storage-model-v005';
import { StorageMigration006 } from './migrations/v006/storage-migration-v006';
import { StorageModelV006 } from './migrations/v006/storage-model-v006';
import { StorageMigration007 } from './migrations/v007/storage-migration-v007';
import { StorageModelV007 } from './migrations/v007/storage-model-v007';
import { StorageMigration008 } from './migrations/v008/storage-migration-v008';
import { StorageModelV008 } from './migrations/v008/storage-model-v008';
import { StorageMigration009 } from './migrations/v009/storage-migration-v009';
import { StorageModelV009 } from './migrations/v009/storage-model-v009';
import { StorageMigration010 } from './migrations/v010/storage-migration-v010';
import { StorageModelV010 } from './migrations/v010/storage-model-v010';
import { StorageMigration011 } from './migrations/v011/storage-migration-v011';
import { StorageModelV011 } from './migrations/v011/storage-model-v011';
import { StorageMigration012 } from './migrations/v012/storage-migration-v012';
import { StorageModelV012 } from './migrations/v012/storage-model-v012';
import { StorageMigration013 } from './migrations/v013/storage-migration-v013';
import { StorageModelV013 } from './migrations/v013/storage-model-v013';
import { StorageMigration014 } from './migrations/v014/storage-migration-v014';
import { StorageModelV014 } from './migrations/v014/storage-model-v014';
import { StorageMigration015 } from './migrations/v015/storage-migration-v015';
import { StorageModelV015 } from './migrations/v015/storage-model-v015';
import { StorageMigration016 } from './migrations/v016/storage-migration-v016';
import { StorageModelV016 } from './migrations/v016/storage-model-v016';
import { StorageMigration017 } from './migrations/v017/storage-migration-v017';
import { StorageModelV017 } from './migrations/v017/storage-model-v017';
import { StorageMigration018 } from './migrations/v018/storage-migration-v018';
import { StorageModelV018 } from './migrations/v018/storage-model-v018';
import { StorageMigration019 } from './migrations/v019/storage-migration-v019';
import { StorageModelV019 } from './migrations/v019/storage-model-v019';
import { StorageMigration020 } from './migrations/v020/storage-migration-v020';
import { StorageModelV020 } from './migrations/v020/storage-model-v020';
import { StorageMigration021 } from './migrations/v021/storage-migration-v021';
import { StorageModelV021 } from './migrations/v021/storage-model-v021';
import { StorageMigration022 } from './migrations/v022/storage-migration-v022';
import { StorageModelV022 } from './migrations/v022/storage-model-v022';
import { StorageMigration023 } from './migrations/v023/storage-migration-v023';
import { StorageModelV023 } from './migrations/v023/storage-model-v023';
import { StorageMigration024 } from './migrations/v024/storage-migration-v024';
import { StorageModelV024 } from './migrations/v024/storage-model-v024';
import { StorageMigration025 } from './migrations/v025/storage-migration-v025';
import { StorageModelV025 } from './migrations/v025/storage-model-v025';
import { StorageMigration026 } from './migrations/v026/storage-migration-v026';
import { StorageModelV026 } from './migrations/v026/storage-model-v026';
import { StorageMigration027 } from './migrations/v027/storage-migration-v027';
import { StorageModelV027 } from './migrations/v027/storage-model-v027';
import { StorageMigration028 } from './migrations/v028/storage-migration-v028';
import { StorageModelV028 } from './migrations/v028/storage-model-v028';
import { StorageMigration029 } from './migrations/v029/storage-migration-v029';
import { StorageModelV029 } from './migrations/v029/storage-model-v029';
import { StorageMigration030 } from './migrations/v030/storage-migration-v030';
import { StorageModelDataV030, StorageModelV030 } from './migrations/v030/storage-model-v030';
import { Migration, Migrator } from './migrator';

const LegacyStorageKeys = [
  'NETWORKS',
  'CURRENT_CHAIN_ID',
  'CURRENT_NETWORK_ID',
  'SERIALIZED',
  'CURRENT_ACCOUNT_ID',
  'ACCOUNT_NAMES',
  'ESTABLISH_SITES',
  'ADDRESS_BOOK',
  'ACCOUNT_TOKEN_METAINFOS',
];

const STORAGE_KEY = 'ADENA_DATA';
// The key `backup` writes: the storage key and `Date.now()`.
const BACKUP_KEY_PATTERN = new RegExp(`^${STORAGE_KEY}_\\d{13}$`);

/**
 * For a deliberate wallet reset only: removes the copies of the wallet kept
 * outside the current blob, including what a failed migration is repaired from.
 */
export const clearMigrationCopies = async (): Promise<void> => {
  const backups = Object.keys(await chrome.storage.local.get(null))
    .filter(key => BACKUP_KEY_PATTERN.test(key));
  await chrome.storage.local.remove([...backups, ...LegacyStorageKeys]);
};

// The latest storage model type
export type StorageModelLatest = StorageModelV030;

type StorageModelDataType
  = | StorageModelV030
    | StorageModelV029
    | StorageModelV028
    | StorageModelV027
    | StorageModelV026
    | StorageModelV025
    | StorageModelV024
    | StorageModelV023
    | StorageModelV022
    | StorageModelV021
    | StorageModelV020
    | StorageModelV019
    | StorageModelV018
    | StorageModelV017
    | StorageModelV016
    | StorageModelV015
    | StorageModelV014
    | StorageModelV013
    | StorageModelV012
    | StorageModelV011
    | StorageModelV010
    | StorageModelV009
    | StorageModelV008
    | StorageModelV007
    | StorageModelV006
    | StorageModelV005
    | StorageModelV004
    | StorageModelV003
    | StorageModelV002
    | StorageModelV001;

// Default data structure for version 1 storage model
const defaultData: StorageModelDataV001 = {
  ACCOUNT_NAMES: {},
  ADDRESS_BOOK: {},
  CURRENT_ACCOUNT_ID: '',
  CURRENT_CHAIN_ID: '',
  CURRENT_NETWORK_ID: '',
  ESTABLISH_SITES: {},
  NETWORKS: [],
  ENCRYPTED_STORED_PASSWORD: '',
  SERIALIZED: '',
  ACCOUNT_TOKEN_METAINFOS: {},
};

const defaultLegacyData: StorageModelDataV030 = {
  NETWORKS: [],
  CURRENT_CHAIN_ID: '',
  CURRENT_NETWORK_ID: '',
  SERIALIZED: '',
  ENCRYPTED_STORED_PASSWORD: '',
  CURRENT_ACCOUNT_ID: '',
  ACCOUNT_NAMES: {},
  ESTABLISH_SITES: {},
  ADDRESS_BOOK: '',
  ACCOUNT_TOKEN_METAINFOS: {},
  QUESTIONNAIRE_EXPIRED_DATE: null,
  WALLET_CREATION_GUIDE_CONFIRM_DATE: null,
  ADD_ACCOUNT_GUIDE_CONFIRM_DATE: null,
  ACCOUNT_GRC721_COLLECTIONS: {},
  ACCOUNT_GRC721_PINNED_PACKAGES: {},
  KDF_SALT: '',
  SESSIONS: {},
};

// Storage interface with set and get methods
interface Storage {
  set(items: { [key: string]: any }): Promise<void>;
  get(keys?: string | string[] | { [key: string]: any } | null): Promise<{ [key: string]: any }>;
}

// Handles storage migrations and serialization/deserialization of storage data
export class StorageMigrator implements Migrator {
  private static StorageKey = STORAGE_KEY;

  constructor(
    private migrations: Migration[], // Array of migration strategies
    private storage: Storage, // Storage interface for data persistence
  ) {}

  // Validates if the data can be saved
  async saveable(): Promise<boolean> {
    const current = await this.getCurrent();
    const latestVersion = Math.max(...this.migrations.map(m => m.version));
    if (current.data.SERIALIZED === '') {
      return false;
    }
    if (current.version !== latestVersion) {
      return false;
    }
    return true;
  }

  // Serializes the storage model to a string
  async serialize(data: StorageModel<unknown>): Promise<string> {
    return JSON.stringify(data);
  }

  // Deserializes a string into the corresponding storage model
  async deserialize(data: string | undefined): Promise<StorageModelDataType> {
    let jsonData = null;
    if (data) {
      try {
        jsonData = JSON.parse(data);
      }
      catch (e) {
        console.error('Migrate', e);
      }
    }
    return this.mappedJson(jsonData);
  }

  // Retrieves the current storage data, performing deserialization
  async getCurrent(): Promise<StorageModelDataType> {
    const storedValues = await this.storage.get(StorageMigrator.StorageKey);
    const data = await this.deserialize(storedValues[StorageMigrator.StorageKey]);
    if (data) {
      return data;
    }

    return {
      version: 30,
      data: defaultLegacyData,
    };
  }

  // Migrates storage data to the latest version
  async migrate(current: StorageModel, password: string): Promise<StorageModelV030 | null> {
    let latest = current;
    try {
      const currentVersion = current.version || 1;
      const migrations = this.migrations
        .sort((a, b) => a.version - b.version)
        .filter(migration => migration.version > currentVersion);

      for (const migration of migrations) {
        latest = await migration.up(latest, password);
      }
    }
    catch (error) {
      console.error(error);
      await this.backup(current);
      return null;
    }
    return latest as StorageModelLatest;
  }

  // Saves the latest version of the storage data
  async save(latest: StorageModel): Promise<void> {
    if (!(await this.saveable())) {
      throw new Error('Unable to save');
    }
    const savedData = await this.serialize(latest);
    await this.storage.set({
      [StorageMigrator.StorageKey]: savedData,
    });
  }

  // Creates a backup of the current storage data
  private async backup(current: StorageModel): Promise<void> {
    const backupStorageKey = `${StorageMigrator.StorageKey}_${Date.now()}`;
    const savedData = await this.serialize(current);
    await this.storage.set({ [backupStorageKey]: savedData });
  }

  // Reconciles a stored version label that contradicts the data shape.
  //
  // A prior fallback bug could persist already-migrated data (XChaCha20
  // SERIALIZED, populated KDF_SALT) under a stale low version label such as 12.
  // Re-running migrations on it makes v015/v018 try to AES-decrypt XChaCha20
  // ciphertext, which throws "cannot decrypt SERIALIZED" and locks the wallet.
  //
  // KDF_SALT is only ever written by v018, so a non-empty KDF_SALT proves the
  // data already reached at least v018. When the label claims an earlier
  // version, we trust the data shape and bump the label to 19 (its structure:
  // GRC721 maps present, ADDRESS_BOOK as string) so only v020 runs afterwards.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private reconcileVersion(json: any): any {
    if (!json || typeof json !== 'object') {
      return json;
    }

    const hasKdfSalt = typeof json.data?.KDF_SALT === 'string' && json.data.KDF_SALT !== '';
    if (hasKdfSalt && typeof json.version === 'number' && json.version < 18) {
      return { ...json, version: 19 };
    }

    return json;
  }

  // Maps JSON data to the corresponding storage model version
  private async mappedJson(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    json: any,
  ): Promise<StorageModelDataType> {
    json = this.reconcileVersion(json);

    if (json?.version === 30) {
      return json as StorageModelV030;
    }
    if (json?.version === 29) {
      return json as StorageModelV029;
    }
    if (json?.version === 28) {
      return json as StorageModelV028;
    }
    if (json?.version === 27) {
      return json as StorageModelV027;
    }
    if (json?.version === 26) {
      return json as StorageModelV026;
    }
    if (json?.version === 25) {
      return json as StorageModelV025;
    }
    if (json?.version === 24) {
      return json as StorageModelV024;
    }
    if (json?.version === 23) {
      return json as StorageModelV023;
    }
    if (json?.version === 22) {
      return json as StorageModelV022;
    }
    if (json?.version === 21) {
      return json as StorageModelV021;
    }
    if (json?.version === 20) {
      return json as StorageModelV020;
    }
    if (json?.version === 19) {
      return json as StorageModelV019;
    }
    if (json?.version === 18) {
      return json as StorageModelV018;
    }
    if (json?.version === 17) {
      return json as StorageModelV017;
    }
    if (json?.version === 16) {
      return json as StorageModelV016;
    }
    if (json?.version === 15) {
      return json as StorageModelV015;
    }
    if (json?.version === 14) {
      return json as StorageModelV014;
    }
    if (json?.version === 13) {
      return json as StorageModelV013;
    }
    if (json?.version === 12) {
      return json as StorageModelV012;
    }
    if (json?.version === 11) {
      return json as StorageModelV011;
    }
    if (json?.version === 10) {
      return json as StorageModelV010;
    }
    if (json?.version === 9) {
      return json as StorageModelV009;
    }
    if (json?.version === 8) {
      return json as StorageModelV008;
    }
    if (json?.version === 7) {
      return json as StorageModelV007;
    }
    if (json?.version === 6) {
      return json as StorageModelV006;
    }
    if (json?.version === 5) {
      return json as StorageModelV005;
    }
    if (json?.version === 4) {
      return json as StorageModelV004;
    }
    if (json?.version === 3) {
      return json as StorageModelV003;
    }
    if (json?.version === 2) {
      return json as StorageModelV002;
    }
    if (json?.version === 1) {
      return json as StorageModelV001;
    }

    const isLegacy = await this.storage.get('SERIALIZED');
    if (Object.keys(isLegacy).length > 0) {
      const data = await this.getLegacyData();
      return {
        version: 1,
        data,
      } as StorageModelV001;
    }

    return {
      version: 30,
      data: defaultLegacyData,
    } as StorageModelV030;
  }

  private async getLegacyData(): Promise<StorageModelDataV001> {
    const legacyData: { [key in string]: unknown } = defaultData;
    for (const key of LegacyStorageKeys) {
      const data = (await this.storage.get(key))[key];
      if (data) {
        legacyData[key] = typeof legacyData[key] === 'object' ? JSON.parse(data) : data;
      }
    }
    return legacyData as StorageModelDataV001;
  }

  static migrations(): Migration[] {
    return [
      new StorageMigration002(),
      new StorageMigration003(),
      new StorageMigration004(),
      new StorageMigration005(),
      new StorageMigration006(),
      new StorageMigration007(),
      new StorageMigration008(),
      new StorageMigration009(),
      new StorageMigration010(),
      new StorageMigration011(),
      new StorageMigration012(),
      new StorageMigration013(),
      new StorageMigration014(),
      new StorageMigration015(),
      new StorageMigration016(),
      new StorageMigration017(),
      new StorageMigration018(),
      new StorageMigration019(),
      new StorageMigration020(),
      new StorageMigration021(),
      new StorageMigration022(),
      new StorageMigration023(),
      new StorageMigration024(),
      new StorageMigration025(),
      new StorageMigration026(),
      new StorageMigration027(),
      new StorageMigration028(),
      new StorageMigration029(),
      new StorageMigration030(),
    ];
  }
}
