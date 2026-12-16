import { OriginPolicy } from '../domain/dapp';

// dApp sites: verified ones connect without a warning; blocked ones are flagged as malicious.
export const ORIGIN_POLICY: OriginPolicy = {
  verified: ['gnoswap.io', 'gno.land', 'adena.app'],
  blocked: [],
};
