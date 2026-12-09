import { RealmPolicy } from '../domain/dapp';

// dApp transaction review: calls into verified realms show no warning; any blocked package is flagged as malicious.
export const REALM_POLICY: RealmPolicy = {
  verified: { namespaces: ['gnoland', 'gnoswap'], paths: [] },
  blocked: { namespaces: [], paths: [] },
};
