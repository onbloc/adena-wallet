import { AppError, AppErrorCode } from '../core/errors';
import { ChainFamily, Network } from '../domain/network';
import { ChainRegistry } from '../repositories/chain/chain-registry';
import { NetworkRepository } from '../repositories/network.repository';
import { BUILT_IN_NETWORKS, DEFAULT_NETWORK_ID } from '../resources';
import { assertSecureRpcUrl, isBlockedRpcUrl } from '../utils/rpc-url';

export interface CustomNetworkInput {
  networkName: string;
  rpcUrl: string;
  // Must match the chain id the node reports.
  chainId: string;
}

// localhost, emulator host (10.0.2.2), private IPv4 ranges, `.local` and unqualified LAN names.
export const isLocalHost = (host: string): boolean => {
  const name = host.toLowerCase().replace(/^\[|\]$/g, '');
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(name);

  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];

    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
  }

  if (name.includes(':')) {
    // IPv6: loopback, unique-local (fc00::/7) and link-local (fe80::/10).
    return name === '::1' || /^f[cd][0-9a-f]{0,2}:/.test(name) || /^fe[89ab][0-9a-f]?:/.test(name);
  }

  return name === 'localhost' || name.endsWith('.local') || !name.includes('.');
};

export class NetworkService {
  constructor(
    private readonly networkRepository: NetworkRepository,
    private readonly chainRegistry: ChainRegistry,
    private readonly builtInNetworks: Network[] = BUILT_IN_NETWORKS,
  ) {}

  // Bumped on every change of the current network, so a switch away and back between two reads is still seen.
  private selectionEpoch = 0;

  getSelectionEpoch(): number {
    return this.selectionEpoch;
  }

  private setCurrentNetworkId(networkId: string, previousId: string): void {
    this.networkRepository.setCurrentNetworkId(networkId);

    if (networkId !== previousId) {
      this.selectionEpoch += 1;
    }
  }

  getNetworks(): Network[] {
    return [...this.builtInNetworks, ...this.networkRepository.getCustomNetworks()]
      .filter(network => this.chainRegistry.supports(network.family));
  }

  getNetwork(networkId: string): Network {
    const network = this.getNetworks().find(item => item.id === networkId);

    if (!network) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, `Unknown network ${networkId}`);
    }

    return network;
  }

  // A blocked http network must not shadow a usable one with the same chain id.
  findByChainId(chainId: string): Network | undefined {
    const matches = this.getNetworks().filter(network => network.chainId === chainId);

    return matches.find(network => !isBlockedRpcUrl(network.rpcUrl)) ?? matches[0];
  }

  getCurrentNetwork(): Network {
    const networks = this.getNetworks();
    const currentId = this.networkRepository.getCurrentNetworkId() ?? DEFAULT_NETWORK_ID;

    return networks.find(network => network.id === currentId) ?? networks[0];
  }

  selectNetwork(networkId: string): Network {
    const network = this.getNetwork(networkId);

    assertSecureRpcUrl(network.rpcUrl);
    this.setCurrentNetworkId(network.id, this.getCurrentNetwork().id);
    return network;
  }

  async addCustomNetwork(input: CustomNetworkInput): Promise<Network> {
    const chainId = input.chainId.trim();
    const rpcUrl = input.rpcUrl.trim().replace(/\/+$/, '');

    if (!chainId) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Enter the chain ID');
    }

    const endpoint = /^(https?):\/\/(\[[^\]]*\]|[^/:?#]+)/i.exec(rpcUrl);

    if (!endpoint) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, __DEV__ ? 'URL must start with http:// or https://' : 'URL must start with https://');
    }

    assertSecureRpcUrl(rpcUrl);

    // iOS ATS blocks cleartext to public hosts, so http:// is limited to local development endpoints.
    if (endpoint[1].toLowerCase() === 'http' && !isLocalHost(endpoint[2])) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Use an https:// URL. http:// is only allowed for localhost or a private network address.');
    }

    const network = await this.probeCustomNetwork(input.networkName.trim(), rpcUrl, chainId);

    if (this.getNetworks().some(item => item.id === network.id)) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'This network is already added');
    }

    this.networkRepository.saveCustomNetworks([...this.networkRepository.getCustomNetworks(), network]);
    return network;
  }

  // The family comes from the node: each family's endpoint is asked for its chain id, and only an exact
  // match with the typed one is accepted, so a typo or a wrong URL cannot mislabel a network.
  private async probeCustomNetwork(networkName: string, rpcUrl: string, chainId: string): Promise<Network> {
    const builtIn = this.builtInNetworks.filter(network => this.chainRegistry.supports(network.family));
    const sameChain = builtIn.find(network => network.chainId === chainId);
    const bases = builtIn.filter((network, index) => builtIn.findIndex(item => item.family === network.family) === index)
      .sort((a, b) => Number(b.family === sameChain?.family) - Number(a.family === sameChain?.family))
      .map(network => (sameChain && network.family === sameChain.family ? sameChain : network));
    let reported: string | undefined;
    let failure: unknown;

    for (const base of bases) {
      // Cosmos networks are reached through their LCD REST endpoint. Custom networks never inherit the
      // base network's data sources or explorer.
      const draft: Network = {
        ...base,
        id: '',
        chainId,
        rpcUrl,
        restUrl: base.family === ChainFamily.COSMOS ? rpcUrl : undefined,
        networkName,
        fallbackRpcUrl: undefined,
        apiUrl: undefined,
        linkUrl: undefined,
        isCustom: true,
        isMainnet: false,
      };

      try {
        const nodeChainId = await this.chainRegistry.forNetwork(draft).getChainId(draft);

        if (nodeChainId === chainId) {
          return { ...draft, id: `custom:${chainId}:${rpcUrl}` };
        }

        reported ??= nodeChainId;
      }
      catch (error) {
        failure ??= error;
      }
    }

    if (reported !== undefined) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, `This node reports chain ID "${reported}", not "${chainId}"`);
    }

    throw failure ?? new AppError(AppErrorCode.INVALID_REQUEST, 'Couldn’t reach the node');
  }

  removeCustomNetwork(networkId: string): void {
    const remaining = this.networkRepository.getCustomNetworks().filter(network => network.id !== networkId);

    this.networkRepository.saveCustomNetworks(remaining);

    if (this.networkRepository.getCurrentNetworkId() === networkId) {
      this.setCurrentNetworkId(DEFAULT_NETWORK_ID, networkId);
    }
  }
}
