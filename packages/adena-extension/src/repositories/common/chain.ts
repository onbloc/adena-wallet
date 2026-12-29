import { StorageManager } from '@common/storage/storage-manager';
import { AtomoneNetworkMetainfo, NetworkMetainfo } from '@types';
import { AxiosInstance } from 'axios';

import {
  AtomoneMetainfoResponse,
  AtomoneNetworkMetainfoMapper,
} from './mapper/atomone-network-metainfo-mapper';
import { ChainMetainfoResponse, NetworkMetainfoMapper } from './mapper/network-metainfo-mapper';

type LocalValueType
  = | 'NETWORKS'
    | 'ATOMONE_NETWORKS'
    | 'CURRENT_CHAIN_ID'
    | 'CURRENT_NETWORK_ID'
    | 'CURRENT_ACCOUNT_ID'
    | 'CURRENT_ATOMONE_NETWORK_ID'
    | 'NETWORK_MODE';

export type NetworkModeValue = 'mainnet' | 'testnet';

/**
 * Prefers the locally stored entry when it shares an id with a fetched default so user
 * edits and the deleted flag survive a restart. Falls back to fetched when no local copy
 * exists (newly introduced defaults).
 */
const mergeNetworks = (
  fetchedNetworks: NetworkMetainfo[],
  networks: NetworkMetainfo[],
): NetworkMetainfo[] => {
  const localById = new Map(networks.map(network => [network.id, network]));
  const fetchedIds = new Set(fetchedNetworks.map(network => network.id));
  const defaultNetworks = fetchedNetworks.map((fetched) => {
    const local = localById.get(fetched.id);
    if (!local) {
      return fetched;
    }

    // fallbackRPCUrl is bundled config, not a user field, and only applies
    // while the stored rpcUrl still matches the bundled one.
    const fallbackRPCUrl = local.rpcUrl === fetched.rpcUrl ? fetched.fallbackRPCUrl : undefined;
    return { ...local, fallbackRPCUrl };
  });
  const customNetworks = networks.filter(
    network => network.default === false && !fetchedIds.has(network.id),
  );
  return [...defaultNetworks, ...customNetworks];
};

export class ChainRepository {
  private static CHAIN_URI = '/resources/chains/chains.json';
  private static ATOMONE_CHAIN_URI = '/resources/chains/atomone-chains.json';

  private localStorage: StorageManager<LocalValueType>;

  private networkInstance: AxiosInstance;

  constructor(localStorage: StorageManager, networkInstance: AxiosInstance) {
    this.localStorage = localStorage;
    this.networkInstance = networkInstance;
  }

  public fetchNetworkMetainfos = async (): Promise<NetworkMetainfo[]> => {
    const response = await this.networkInstance.get<ChainMetainfoResponse>(
      ChainRepository.CHAIN_URI,
    );
    return NetworkMetainfoMapper.fromChainMetainfoResponse(response.data);
  };

  public getNetworks = async (): Promise<NetworkMetainfo[]> => {
    const fetchedNetworks = await this.fetchNetworkMetainfos();
    const networks = await this.localStorage
      .getToObject<Array<NetworkMetainfo>>('NETWORKS')
      .catch(() => []);
    if (!Array.isArray(networks) || networks.length === 0) {
      await this.updateNetworks(fetchedNetworks);
      return fetchedNetworks;
    }
    return mergeNetworks(fetchedNetworks, networks);
  };

  public addNetwork = async (network: NetworkMetainfo): Promise<boolean> => {
    const networks = await this.getNetworks();
    await this.updateNetworks([...networks, network]);
    return true;
  };

  public updateNetworks = async (networks: Array<NetworkMetainfo>): Promise<boolean> => {
    await this.localStorage.setByObject('NETWORKS', networks);
    return true;
  };

  public deleteNetworks = async (): Promise<boolean> => {
    await this.localStorage.remove('NETWORKS');
    return true;
  };

  public fetchAtomoneMetainfos = async (): Promise<AtomoneNetworkMetainfo[]> => {
    const response = await this.networkInstance.get<AtomoneMetainfoResponse>(
      ChainRepository.ATOMONE_CHAIN_URI,
    );
    return AtomoneNetworkMetainfoMapper.fromResponse(response.data);
  };

  public getAtomoneNetworks = async (): Promise<AtomoneNetworkMetainfo[]> => {
    const fetchedNetworks = await this.fetchAtomoneMetainfos();
    const networks = await this.localStorage
      .getToObject<Array<AtomoneNetworkMetainfo>>('ATOMONE_NETWORKS')
      .then(networks => (Array.isArray(networks) ? networks : []))
      .catch(() => []);
    if (networks.length === 0) {
      await this.updateAtomoneNetworks(fetchedNetworks);
      return fetchedNetworks;
    }

    const localById = new Map(networks.map(network => [network.id, network]));
    const fetchedIds = new Set(fetchedNetworks.map(network => network.id));
    const defaultNetworks = fetchedNetworks.map(
      fetched => localById.get(fetched.id) ?? fetched,
    );
    const customNetworks = networks.filter(
      network => network.default === false && !fetchedIds.has(network.id),
    );
    return [...defaultNetworks, ...customNetworks];
  };

  public addAtomoneNetwork = async (network: AtomoneNetworkMetainfo): Promise<boolean> => {
    const networks = await this.getAtomoneNetworks();
    await this.updateAtomoneNetworks([...networks, network]);
    return true;
  };

  public updateAtomoneNetworks = async (
    networks: Array<AtomoneNetworkMetainfo>,
  ): Promise<boolean> => {
    await this.localStorage.setByObject('ATOMONE_NETWORKS', networks);
    return true;
  };

  public deleteAtomoneNetworks = async (): Promise<boolean> => {
    await this.localStorage.remove('ATOMONE_NETWORKS');
    return true;
  };

  public getCurrentChainId = (): Promise<string> => {
    return this.localStorage.get('CURRENT_CHAIN_ID');
  };

  public updateCurrentChainId = async (chainId: string): Promise<boolean> => {
    await this.localStorage.set('CURRENT_CHAIN_ID', chainId);
    return true;
  };

  public deleteCurrentChainId = async (): Promise<boolean> => {
    await this.localStorage.remove('CURRENT_CHAIN_ID');
    return true;
  };

  public getCurrentNetworkId = async (): Promise<string> => {
    // StorageManager.get stringifies undefined as the literal "undefined".
    // Mirror getCurrentAtomoneNetworkId and treat those sentinels as missing.
    const value = await this.localStorage.get('CURRENT_NETWORK_ID').catch(() => '');
    if (!value || value === 'undefined' || value === 'null') {
      return '';
    }
    return value;
  };

  /**
   * The selected account and network, read together from one stored copy. The network
   * is null when the selected id is not in the list.
   */
  public getSelection = async (): Promise<{ accountId: string; network: NetworkMetainfo | null }> => {
    // The bundled list first: it is not in the stored copy.
    const fetchedNetworks = await this.fetchNetworkMetainfos();
    const values = await this.localStorage.getManyRaw(['NETWORKS', 'CURRENT_ACCOUNT_ID', 'CURRENT_NETWORK_ID']);
    const stored = Array.isArray(values.NETWORKS) ? values.NETWORKS as NetworkMetainfo[] : [];
    const networks = stored.length > 0 ? mergeNetworks(fetchedNetworks, stored) : fetchedNetworks;
    const networkId = values.CURRENT_NETWORK_ID;
    return {
      accountId: typeof values.CURRENT_ACCOUNT_ID === 'string' ? values.CURRENT_ACCOUNT_ID : '',
      network: networks.find(network => network.id === networkId) ?? null,
    };
  };

  public updateCurrentNetworkId = async (networkId: string): Promise<boolean> => {
    await this.localStorage.set('CURRENT_NETWORK_ID', networkId);
    return true;
  };

  public deleteCurrentNetworkId = async (): Promise<boolean> => {
    await this.localStorage.remove('CURRENT_NETWORK_ID');
    return true;
  };

  public getCurrentAtomoneNetworkId = async (): Promise<string | null> => {
    const value = await this.localStorage.get('CURRENT_ATOMONE_NETWORK_ID').catch(() => '');
    if (!value || value === 'undefined' || value === 'null') {
      return null;
    }
    return value;
  };

  public updateCurrentAtomoneNetworkId = async (networkId: string): Promise<boolean> => {
    await this.localStorage.set('CURRENT_ATOMONE_NETWORK_ID', networkId);
    return true;
  };

  public deleteCurrentAtomoneNetworkId = async (): Promise<boolean> => {
    await this.localStorage.remove('CURRENT_ATOMONE_NETWORK_ID');
    return true;
  };

  public getNetworkMode = async (): Promise<NetworkModeValue | null> => {
    const value = await this.localStorage.get('NETWORK_MODE').catch(() => '');
    if (value === 'mainnet' || value === 'testnet') {
      return value;
    }
    return null;
  };

  public updateNetworkMode = async (mode: NetworkModeValue): Promise<boolean> => {
    await this.localStorage.set('NETWORK_MODE', mode);
    return true;
  };

  public deleteNetworkMode = async (): Promise<boolean> => {
    await this.localStorage.remove('NETWORK_MODE');
    return true;
  };
}
