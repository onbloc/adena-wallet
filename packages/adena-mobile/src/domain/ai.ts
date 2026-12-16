import { Account } from './account';
import { Activity } from './activity';
import { AiOrder, AiOrderFill, AiOrderKind, AiOrderListStatus, AiPool, AiPosition, AiPositionReward, AiReferencePrice, AiRewardSummary } from './ai-lookups';
import { Network } from './network';
import { Token } from './token';
import { TransactionDraft } from './transaction';

// The server's daily run allowance; resetsAt is in epoch milliseconds.
export type AiRunLimits
  = { unlimited: true }
    | { unlimited: false; limit: number; used: number; remaining: number; resetsAt: number };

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

interface AiDraftBase {
  id: string;
  account: Account;
  network: Network;
  token: Token;
  // Raw integer amount in the token's smallest unit.
  amount: string;
  // Built by the wallet from the proposal's values; the server's own messages are never signed.
  draft: TransactionDraft;
  // Epoch milliseconds after which the proposal is stale: balances and token lists have moved on.
  expiresAt: number;
}

// A transfer the assistant prepared. Nothing is signed or sent until the user reviews and confirms it.
export interface AiTransferDraft extends AiDraftBase {
  kind: 'transfer';
  toAddress: string;
  recipientName?: string;
}

// An allowance the assistant prepared: the spender may use up to `amount` of the token, replacing an earlier one.
export interface AiApprovalDraft extends AiDraftBase {
  kind: 'approval';
  spenderAddress: string;
  spenderName?: string;
}

export type AiActionKind
  = | 'limit_order' | 'dca_order' | 'order_cancel' | 'dca_claim'
    | 'lp_open' | 'lp_increase' | 'lp_remove' | 'lp_stake' | 'lp_unstake' | 'lp_collect_fees' | 'lp_claim_rewards';

export interface AiActionRow { label: string; value: string; multiline?: boolean }

// A GnoSwap order or liquidity action: a few realm calls (approve, wrap, then the action itself) signed as one transaction.
// Every message is rebuilt by the wallet from arguments it checked itself; the server's text is never shown as fact.
export interface AiActionDraft {
  kind: 'action';
  action: AiActionKind;
  id: string;
  account: Account;
  network: Network;
  // e.g. 'Create limit order'.
  title: string;
  // What the user agrees to, from the verified message arguments.
  rows: AiActionRow[];
  // One line per message of the transaction, in order, e.g. 'Approve 10 GNS for limit orders'.
  steps: string[];
  // Warnings the user must see before signing.
  notices: string[];
  // Raw ugnot the transaction wraps into WGNOT itself (sum of the messages' `send`); '0' when none.
  nativeSend: string;
  draft: TransactionDraft;
  // Epoch milliseconds after which the proposal is stale.
  expiresAt: number;
}

// Anything the assistant hands over for the user to review and sign.
export type AiDraft = AiTransferDraft | AiApprovalDraft | AiActionDraft;

export type AiRealmCallExecution = 'wallet' | 'session';

export type AiSessionProposal = { id: string; expiresAt: number; chainId: string; masterAddress: string } & (
  | { kind: 'session_create'; realms: string[]; spendLimit: string; lifetimeSeconds: number }
  | { kind: 'realm_call' | 'session_call'; realm: string; func: string; args: { name: string; type: string; value: string }[] }
);

export type AiSessionReviewResult
  = | { status: 'rejected' | 'failed' }
    | { status: 'confirmed'; tx_hash: string };

export interface AiSwapToken {
  key: string;
  symbol: string;
  decimals: number;
}

export interface AiSwapProposal {
  id: string;
  expiresAt: number;
  input: AiSwapToken;
  output: AiSwapToken;
  amountIn: string;
  estimatedOut: string;
  minimumOut: string;
  // For exact output, estimatedOut is the fixed target and amountIn is only an estimate.
  exactOut?: { maximumIn: string };
  canUnwrap: boolean;
}

export type AiSwapStage = 'swap' | 'unwrap';

export interface AiSwapProgress {
  unwrap: boolean;
  swap?: { hash: string; status: 'pending' | 'committed' | 'failed' };
  withdrawal?: { hash: string; status: 'pending' | 'committed' | 'failed' };
  received?: string;
}

// What became of a draft the assistant prepared.
export type AiDraftOutcome = 'sent' | 'submitted' | 'unconfirmed' | 'dismissed';

// What a run reports to the UI, in order.
export type AiRunEvent
  = { type: 'text'; delta: string }
    | { type: 'tool'; id: string; name: string; status: AiToolStatus; detail?: string }
    // A transaction the assistant prepared, to be reviewed before anything is signed.
    | { type: 'draft'; draft: AiDraft }
    | { type: 'session-proposal'; proposal: AiSessionProposal }
    | { type: 'swap-proposal'; proposal: AiSwapProposal }
    | { type: 'rate-limited'; retryAt?: number }
    // The NFTs an account owns, as the lookup returned them.
    | { type: 'nfts'; address: string; items: AiNftRef[] }
    // An account's recent transactions, mapped like the Activity tab does.
    | { type: 'activities'; address?: string; activities: Activity[] }
    // One transaction looked up by its hash, to be drawn in place like the Activity detail.
    | { type: 'transaction'; activity: Activity }
    // An account's verified balances, as the balance lookup returned them.
    | { type: 'balances'; account: string; assets: AiBalanceAsset[] }
    // An account's limit or DCA orders; `total` counts all the lookup's pages.
    | { type: 'orders'; address: string; orderKind: AiOrderKind; status: AiOrderListStatus; orders: AiOrder[]; total: number }
    | { type: 'order'; order: AiOrder }
    | { type: 'order-fills'; orderId: string; packagePath: string; fills: AiOrderFill[]; total: number }
    | { type: 'reference-price'; orderKind: AiOrderKind; tokenIn: string; tokenOut: string; price: AiReferencePrice }
    | { type: 'positions'; address: string; positions: AiPosition[]; total: number }
    // `rewards` is only there when the lookup asked for them.
    | { type: 'position'; address: string; position: AiPosition; rewards?: AiPositionReward[] }
    | { type: 'reward-summary'; address: string; poolPath?: string; positionId?: string; summary: AiRewardSummary }
    | { type: 'pools'; tokenA: string; tokenB: string; pools: AiPool[] }
    | { type: 'done'; aborted: boolean }
    | { type: 'error'; message: string };

// The events that draw a lookup result as a card of its own.
export type AiCardEvent = Extract<AiRunEvent, { type: 'nfts' | 'activities' | 'transaction' | 'balances' | AiLookupCard['type'] }>;

// The GnoSwap lookups, drawn by one generic card.
export type AiLookupCard = Extract<AiRunEvent, { type: 'orders' | 'order' | 'order-fills' | 'reference-price' | 'positions' | 'position' | 'reward-summary' | 'pools' }>;
