import { DEFAULT_EXPLORER_URL } from '../config/endpoints';
import { ChainFamily, Network } from '../domain/network';

// Gnoscan query value for networks it does not know by chain id.
const GNOSCAN_CUSTOM_NETWORK_TYPE = 'custom';

// Gnoscan rules from the extension: networks with an API pass chainId, the rest their RPC.
// A wallet-configured RPC URL may carry credentials, so custom networks get no link at all.
const gnoscanUrl = (network: Network, path: string, extra: Record<string, string> = {}): string | null => {
  if (network.isCustom) {
    return null;
  }

  const base = network.linkUrl ?? DEFAULT_EXPLORER_URL;
  const params = network.apiUrl
    ? { chainId: network.chainId, ...extra }
    : { type: GNOSCAN_CUSTOM_NETWORK_TYPE, rpcUrl: network.rpcUrl, ...extra };
  const query = Object.entries(params).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');

  return `${base}${path}?${query}`;
};

// Cosmos networks link to Mintscan-style explorers only when one is configured.
export const transactionExplorerUrl = (network: Network, hash: string): string | null =>
  network.family === ChainFamily.COSMOS
    ? network.linkUrl ? `${network.linkUrl}/tx/${hash}` : null
    : gnoscanUrl(network, '/transactions/details', { txhash: hash });

export const accountExplorerUrl = (network: Network, address: string): string | null =>
  network.family === ChainFamily.COSMOS
    ? network.linkUrl ? `${network.linkUrl}/address/${address}` : null
    : gnoscanUrl(network, `/account/${address}`);

export const tokenExplorerUrl = (network: Network, tokenId: string): string | null =>
  network.family === ChainFamily.GNO ? gnoscanUrl(network, `/tokens/${tokenId}`) : null;

// Realm page on Gnoscan, e.g. an NFT collection's package (same path as the extension's collection link).
export const realmExplorerUrl = (network: Network, packagePath: string): string | null =>
  network.family === ChainFamily.GNO ? gnoscanUrl(network, '/realms/details', { path: packagePath }) : null;

// Button copy such as "View on Mintscan"; unknown Cosmos explorers get a generic name.
export const explorerName = (network: Network): string => {
  if (network.family === ChainFamily.GNO) {
    return 'Gnoscan';
  }

  return /^https?:\/\/([^/]+\.)?mintscan\.io(\/|$)/i.test(network.linkUrl ?? '') ? 'Mintscan' : 'explorer';
};
