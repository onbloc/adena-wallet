import { RealmPolicy } from '../domain/dapp';
import { ChainFamily } from '../domain/network';
import { BUILT_IN_NETWORKS } from '../resources';

// dApp transaction review: calls into verified realms show no warning; any blocked package is flagged as malicious.
// Verified names apply only on the bundled Gno networks, never on user-added ones.
export const REALM_POLICY: RealmPolicy = {
  verified: { namespaces: ['gnoland', 'gnoswap'], paths: [] },
  blocked: { namespaces: [], paths: [] },
  networkIds: BUILT_IN_NETWORKS.filter(network => network.family === ChainFamily.GNO).map(network => network.id),
};
