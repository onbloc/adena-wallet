import { Account } from './account';
import { Activity } from './activity';
import { Network } from './network';
import { Token } from './token';
import { TransactionDraft } from './transaction';

// A transfer the assistant prepared. Nothing is signed or sent until the user reviews and confirms it.
export interface AiTransferDraft {
  kind: 'transfer';
  id: string;
  account: Account;
  network: Network;
  token: Token;
  toAddress: string;
  recipientName?: string;
  // Raw integer amount in the token's smallest unit.
  amount: string;
  draft: TransactionDraft;
}

// An allowance the assistant prepared: the spender may use up to `amount` of the token, replacing an earlier one.
export interface AiApprovalDraft {
  kind: 'approval';
  id: string;
  account: Account;
  network: Network;
  token: Token;
  spenderAddress: string;
  spenderName?: string;
  // Raw integer amount in the token's smallest unit.
  amount: string;
  draft: TransactionDraft;
}

// A call to a realm function the assistant prepared from the realm's indexed signature and the user's own values.
export interface AiRealmCallDraft {
  kind: 'realm-call';
  id: string;
  account: Account;
  network: Network;
  // A gno.land/r/... realm path.
  pkgPath: string;
  func: string;
  // Every parameter after the leading `cur realm`, each value as the user wrote it.
  args: { name: string; type: string; value: string }[];
  // Coins sent along with the call, as a coin list such as "1000000ugnot"; empty when none.
  send: string;
  draft: TransactionDraft;
}

// Anything the assistant hands over for the user to review and sign.
export type AiDraft = AiTransferDraft | AiApprovalDraft | AiRealmCallDraft;

// What became of a draft the assistant prepared; fed back so the model can answer questions about it.
export type AiDraftOutcome = 'sent' | 'submitted' | 'unconfirmed' | 'dismissed';

export interface AiChatTurn {
  prompt: string;
  answer: string;
}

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

// A swap the user asked for, handed to the app's swap screen, which quotes and signs. Symbols are what the user wrote;
// the ids are the swap screen's tokens they resolved to, when the screen lists them.
export interface AiSwapRequest {
  from: string;
  to: string;
  // A plain amount of `from`, as the user wrote it.
  amount?: string;
  inputTokenId?: string;
  outputTokenId?: string;
}

// What a run reports to the UI, in order.
export type AiRunEvent
  = { type: 'text'; delta: string }
    | { type: 'tool'; id: string; name: string; status: AiToolStatus; detail?: string }
    | { type: 'draft'; draft: AiDraft }
    // The NFTs an account owns, as the lookup returned them.
    | { type: 'nfts'; address: string; items: AiNftRef[] }
    // An account's recent transactions, mapped like the Activity tab does.
    | { type: 'activities'; address?: string; activities: Activity[] }
    // One transaction looked up by its hash, to be drawn in place like the Activity detail.
    | { type: 'transaction'; activity: Activity }
    // An account's verified balances, as the balance lookup returned them.
    | { type: 'balances'; account: string; assets: AiBalanceAsset[] }
    // A swap to open on the swap screen; nothing is swapped until the user confirms there.
    | { type: 'swap'; request: AiSwapRequest }
    | { type: 'done'; aborted: boolean; warnings: string[] }
    | { type: 'error'; message: string };

export interface AiModelOption {
  id: string;
  name: string;
}

export interface AiConfig {
  provider: 'openai' | 'local';
  model: string;
  hasApiKey: boolean;
  models: AiModelOption[];
}

export interface AiConfigInput {
  provider?: 'openai' | 'local';
  model?: string;
  // A new key; null removes the stored one, undefined keeps it.
  apiKey?: string | null;
}

export type AiLocalModelStatus
  = { state: 'idle' | 'ready' }
    | { state: 'downloading'; percentage: number }
    | { state: 'loading' | 'unloading' }
    | { state: 'error'; message: string };

// The on-device model, observable by the UI.
export interface AiLocalModel {
  getStatus(): AiLocalModelStatus;
  subscribe(listener: () => void): () => void;
  load(): Promise<void>;
  unload(): Promise<void>;
  remove(): Promise<void>;
}
