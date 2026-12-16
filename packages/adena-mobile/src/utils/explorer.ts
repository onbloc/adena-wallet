import { DEFAULT_EXPLORER_URL } from '../config/endpoints';
import { ChainFamily, Network } from '../domain/network';

// Gnoscan query value for networks it does not know by chain id.
const GNOSCAN_CUSTOM_NETWORK_TYPE = 'custom';

// scheme://host[:port][/path] with plain path segments: no userinfo, query, fragment or escapes.
const PLAIN_RPC_URL = /^https?:\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(:\d{1,5})?((\/[a-z0-9._~-]+)*)\/?$/i;

// Long or mixed letter-and-digit segments read like API keys, ids or tokens.
const looksLikeSecret = (segment: string): boolean =>
  segment.length >= 24 || (segment.length >= 16 && /[a-z]/i.test(segment) && /\d/.test(segment));

// A custom RPC URL may embed credentials, so Gnoscan only gets one that is plainly a host and short path.
export const isShareableRpcUrl = (rpcUrl: string): boolean => {
  const match = PLAIN_RPC_URL.exec(rpcUrl.trim());

  return Boolean(match) && !(match?.[3] ?? '').split('/').some(looksLikeSecret);
};

// Gnoscan rules from the extension: official networks pass chainId, custom ones their RPC.
// Custom networks whose RPC URL may carry a secret get no link at all.
const gnoscanUrl = (network: Network, path: string, extra: Record<string, string> = {}): string | null => {
  if (network.isCustom && !isShareableRpcUrl(network.rpcUrl)) {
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
