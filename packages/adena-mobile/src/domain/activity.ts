export const ActivityType = {
  TRANSFER: 'TRANSFER',
  TRANSFER_GRC721: 'TRANSFER_GRC721',
  ADD_PACKAGE: 'ADD_PACKAGE',
  CONTRACT_CALL: 'CONTRACT_CALL',
  MULTI_CONTRACT_CALL: 'MULTI_CONTRACT_CALL',
  // A GnoSwap router swap; `swap` carries both sides when the history reports them.
  SWAP: 'SWAP',
  // GNOT wrapped into or unwrapped from wugnot 1:1; `swap` carries both sides when known.
  WRAP: 'WRAP',
  UNWRAP: 'UNWRAP',
} as const;

export type ActivityType = (typeof ActivityType)[keyof typeof ActivityType];

export const ActivityStatus = {
  SUCCESS: 'SUCCESS',
  FAIL: 'FAIL',
} as const;

export type ActivityStatus = (typeof ActivityStatus)[keyof typeof ActivityStatus];

export const ActivityDirection = {
  IN: 'in',
  OUT: 'out',
  NONE: 'none',
} as const;

export type ActivityDirection = (typeof ActivityDirection)[keyof typeof ActivityDirection];

export const ActivityFilterKind = {
  ALL: 'all',
  NATIVE: 'native',
  GRC20: 'grc20',
} as const;

export type ActivityFilterKind = (typeof ActivityFilterKind)[keyof typeof ActivityFilterKind];

export interface ActivityAmount {
  // Raw integer amount in the smallest unit of `denom`.
  value: string;
  // Native denom ("ugnot") or GRC20 registry key. A GRC721 transfer's package path and token id
  // are carried on `nft` instead, never here.
  denom: string;
}

// Activities whose amounts are a sent and a received side.
export const isExchangeActivity = (type: ActivityType): boolean => type === ActivityType.SWAP || type === ActivityType.WRAP || type === ActivityType.UNWRAP;

export interface ActivitySwap {
  sent: ActivityAmount;
  received: ActivityAmount;
}

// A GRC721 transfer's token id and collection; the history API's value field on these rows is the
// token id, not a quantity, so it is never read as an ActivityAmount.
export interface ActivityNft {
  tokenId: string;
  pkgPath: string;
}

export interface Activity {
  hash: string;
  height?: number;
  type: ActivityType;
  typeName?: string;
  title: string;
  status: ActivityStatus;
  direction: ActivityDirection;
  amount?: ActivityAmount;
  swap?: ActivitySwap;
  nft?: ActivityNft;
  networkFee?: ActivityAmount;
  extraInfo?: string;
  from?: string;
  to?: string;
  // ISO-8601; filled from the block time when the source omits it.
  timestamp?: string;
}

export type ActivityFilter
  = | { kind: typeof ActivityFilterKind.ALL }
    | { kind: typeof ActivityFilterKind.NATIVE; denom: string }
    | { kind: typeof ActivityFilterKind.GRC20; tokenId: string; pkgPath: string };
