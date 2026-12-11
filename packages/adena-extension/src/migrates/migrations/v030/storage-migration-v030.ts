import { StorageModel } from '@common/storage';
import { Migration } from '@migrates/migrator';

import { StorageModelDataV029 } from '../v029/storage-model-v029';
import { StorageModelDataV030 } from './storage-model-v030';

/**
 * v030 — move the stored onyx-1 network to the Onbloc RPC.
 *
 * Only entries still on the old bundled URL are rewritten, so a user-edited RPC is kept.
 */
const ONYX_NETWORK_ID = 'onyx-1';
const OLD_RPC_URL = 'https://rpc.onyx.testnets.gno.land:443';
const NEW_RPC_URL = 'https://onyx.rpc.onbloc.xyz';

export class StorageMigration030 implements Migration<StorageModelDataV030> {
  public readonly version = 30;

  async up(
    current: StorageModel<StorageModelDataV029>,
  ): Promise<StorageModel<StorageModelDataV030>> {
    if (!this.validateModelV029(current.data)) {
      throw new Error('Storage Data does not match version V029');
    }
    const previous: StorageModelDataV029 = current.data;

    return {
      version: this.version,
      data: {
        ...previous,
        NETWORKS: this.migrateNetworks(previous.NETWORKS),
      },
    };
  }

  private validateModelV029(currentData: StorageModelDataV029): boolean {
    const storageDataKeys = [
      'NETWORKS',
      'CURRENT_CHAIN_ID',
      'CURRENT_NETWORK_ID',
      'SERIALIZED',
      'ENCRYPTED_STORED_PASSWORD',
      'CURRENT_ACCOUNT_ID',
      'ESTABLISH_SITES',
      'ADDRESS_BOOK',
      'ACCOUNT_TOKEN_METAINFOS',
      'ACCOUNT_GRC721_COLLECTIONS',
      'ACCOUNT_GRC721_PINNED_PACKAGES',
      'KDF_SALT',
      'SESSIONS',
    ];
    const currentDataKeys = Object.keys(currentData);
    const hasKeys = storageDataKeys.every(key => currentDataKeys.includes(key));
    if (!hasKeys) {
      return false;
    }
    if (!Array.isArray(currentData.NETWORKS)) {
      return false;
    }
    return true;
  }

  private migrateNetworks(
    networks: StorageModelDataV029['NETWORKS'],
  ): StorageModelDataV030['NETWORKS'] {
    return networks.map(network =>
      network.id === ONYX_NETWORK_ID && network.rpcUrl === OLD_RPC_URL
        ? { ...network, rpcUrl: NEW_RPC_URL }
        : network,
    );
  }
}
