import { Network } from '../domain/network';
import { BUILT_IN_NETWORKS } from '../resources';

// The AI agent server; it holds the model credentials and reads chain data on the app's behalf.
export const AI_AGENT_SERVER = {
  baseUrl: 'https://aiagent.dev.onbloc.xyz',
  // The graph that answers wallet questions.
  assistantId: 'gnoland',
} as const;

// Chains the server answers for; the run context names one of them.
const SUPPORTED_CHAIN_IDS: ReadonlySet<string> = new Set(['gnoland-1', 'onyx-1']);

// A chain ID alone cannot authorize a custom RPC to use a trusted chain's tools, so only the built-in network
// exactly as shipped is supported.
export const getAiChainId = (network: Network): string | undefined => {
  const builtin = BUILT_IN_NETWORKS.find(item => item.id === network.id);

  if (!builtin || !SUPPORTED_CHAIN_IDS.has(builtin.chainId) || network.isCustom || network.family !== 'gno'
    || network.chainId !== builtin.chainId || network.isMainnet !== builtin.isMainnet
    || network.rpcUrl !== builtin.rpcUrl || network.fallbackRpcUrl !== builtin.fallbackRpcUrl
    || network.apiUrl !== builtin.apiUrl || network.restUrl !== builtin.restUrl
    || network.addressPrefix !== builtin.addressPrefix) {
    return undefined;
  }

  return builtin.chainId;
};
