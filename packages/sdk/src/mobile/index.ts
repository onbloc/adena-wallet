export { ADENA_DEV_RELAY_URL, ADENA_RELAY_URL, AdenaMobile } from './client';
export { isMobileBrowser } from './environment';
export { AdenaMobileError, AdenaMobileErrorCode } from './errors';
export type { RelaySocket, RelaySocketFactory } from './relay-client';
export type { MobileStorage } from './storage';
export type * from './types';
export type { DappMetadata, SignArbitraryParams, TransactionParams, WalletResponse } from '@adena-wallet/protocol/connect';
export { relayOriginOf, RequestMethod, WalletErrorCode } from '@adena-wallet/protocol/connect';
