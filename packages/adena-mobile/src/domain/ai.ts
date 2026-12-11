import { Activity } from './activity';

export type AiToolStatus = 'running' | 'done' | 'error';

// An NFT the assistant's lookup returned: ids only; the artwork and names come from the app's own NFT data.
export interface AiNftRef {
  // On-chain collection id "{pkgPath}.{symbol}.{seq}".
  collectionId: string;
  packagePath: string;
  nftId: string;
}

// A balance the assistant's lookup verified: a native coin or a GRC20 token with its raw amount.
export interface AiBalanceAsset {
  kind: 'native' | 'token';
  // Native denom ("ugnot") or the token's id or realm path.
  assetId: string;
  symbol: string;
  // Raw integer amount in the smallest unit.
  amount: string;
  decimals: number;
}

// What a run reports to the UI, in order.
export type AiRunEvent
  = { type: 'text'; delta: string }
    | { type: 'tool'; id: string; name: string; status: AiToolStatus; detail?: string }
    // The NFTs an account owns, as the lookup returned them.
    | { type: 'nfts'; address: string; items: AiNftRef[] }
    // An account's recent transactions, mapped like the Activity tab does.
    | { type: 'activities'; address?: string; activities: Activity[] }
    // One transaction looked up by its hash, to be drawn in place like the Activity detail.
    | { type: 'transaction'; activity: Activity }
    // An account's verified balances, as the balance lookup returned them.
    | { type: 'balances'; account: string; assets: AiBalanceAsset[] }
    | { type: 'done'; aborted: boolean }
    | { type: 'error'; message: string };
