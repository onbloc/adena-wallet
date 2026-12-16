import type { AiSwapProposal } from '../domain/ai';
import { LocalTokenIcon } from '../domain/token';
import type { StatusTone } from '../theme';
import { Trend } from '../utils/price';

export { Trend };

export const AmountTone = {
  POSITIVE: 'positive',
  DEFAULT: 'default',
  MUTED: 'muted',
} as const;

export type AmountTone = (typeof AmountTone)[keyof typeof AmountTone];

// View models shared by pages; containers build them from domain data.
export interface AssetItemView {
  key: string;
  symbol: string;
  name: string;
  localIcon?: LocalTokenIcon;
  imageUrl?: string;
  quantity?: string;
  value?: string;
  change?: string;
  trend: Trend;
  loading: boolean;
  // Quantity is shown; only the USD value cell is a placeholder.
  valueLoading?: boolean;
}

export interface NftCardView {
  key: string;
  title: string;
  subtitle?: string;
  imageUri?: string | null;
  imageLoading: boolean;
  // False when there is no page to open for it (another address's NFT, an unknown collection).
  openable?: boolean;
}

export interface ActivityItemView {
  key: string;
  title: string;
  description?: string;
  amountLabel?: string;
  tone: AmountTone;
  failed: boolean;
  extraInfo?: string;
  icon: 'swap' | 'tokenSwap' | 'activity' | 'plus' | 'link' | 'send' | 'receive';
  // Subtitle with the amount, replacing `description` and the trailing amount.
  summary?: string;
  timeLabel?: string;
}

export interface ActivitySectionView {
  title: string;
  items: ActivityItemView[];
}

export const MainTab = {
  WALLET: 'wallet',
  ACTIVITY: 'activity',
} as const;

export type MainTab = (typeof MainTab)[keyof typeof MainTab];

export type ChatToolStatus = 'running' | 'done' | 'error';

export interface ChatToolView {
  id: string;
  label: string;
  status: ChatToolStatus;
  // The wallet drew a card or proposal from this tool's result, so the reply text only repeats it.
  drawn?: boolean;
}

// One transaction as the Activity detail shows it; the chat draws it in place and the detail screen as a page.
export interface ActivityDetailRowView {
  label: string;
  value: string;
  // A truncated value keeps the full string reachable through a copy button.
  copy?: { value: string; label: string; message?: string };
  // Opens the value elsewhere: the transaction on its explorer.
  open?: { url: string; label: string };
}

export interface ActivityDetailView {
  // Type line, e.g. "Sent" or "Received +2".
  title: string;
  amountLabel?: string;
  status: 'Confirmed' | 'Failed';
  icon: ActivityItemView['icon'];
  // e.g. "November 8, 2024 1:42 PM".
  dateLabel?: string;
  rows: ActivityDetailRowView[];
  // Secondary rows behind "Show more".
  moreRows: ActivityDetailRowView[];
  hash: string;
  explorerUrl?: string;
  // e.g. "Gnoscan" or "Mintscan".
  explorerName: string;
}

// A transaction drawn in the chat: a call has no title, since the indexer does not say which function it called.
export type ChatTransactionView = Omit<ActivityDetailView, 'title'> & { title?: string };

// A past conversation in the history list.
export interface ChatHistoryItemView {
  id: string;
  // The first thing asked.
  title: string;
  // e.g. "Dec 4, 2026, 6:06 PM · 3 messages".
  subtitle: string;
}

export type ChatDraftState = 'pending' | 'sent' | 'submitted' | 'unconfirmed' | 'dismissed';

export interface ChatDraftView {
  id: string;
  // e.g. 'Send 1 GNOT' or 'Call Vote'.
  title: string;
  // Of the token a transfer moves; a call to a realm has none.
  symbol?: string;
  tokenLocalIcon?: LocalTokenIcon;
  tokenImageUrl?: string;
  // Pre-formatted fiat estimate of the amount, e.g. "≈ $12.30".
  fiatLabel?: string;
  rows: { label: string; value: string; multiline?: boolean }[];
  state: ChatDraftState;
  // Outcome detail shown under the state.
  message?: string;
}

// A swap the assistant handed over: opens the swap screen with these prefilled.
export interface ChatSwapView {
  flow?: { proposal: AiSwapProposal; steps: { label: string; status: string }[]; action?: 'swap' | 'unwrap'; notice?: string };
  // e.g. 'Swap 1 GNOT → GNS'.
  title: string;
  inputTokenId?: string;
  outputTokenId?: string;
  amount?: string;
  // The estimate for the amount, when the swap named one.
  quote?: ChatSwapQuoteView;
}

export interface ChatSwapQuoteView {
  status: 'loading' | 'ready' | 'expired' | 'unavailable';
  rows: { label: string; value: string }[];
  warning?: string;
}

// One row of a chain trend ranking, drawn like an asset row; tokens show their icon, other rows only the rank.
export interface ChatRankingRowView {
  key: string;
  rank: number;
  name: string;
  caption?: string;
  // Right column: a token's price, or the figure the ranking is about.
  value?: string;
  // Under the value: a token's 24h change, or the parts of the figure.
  detail?: string;
  trend: Trend;
  token?: { symbol: string; localIcon?: LocalTokenIcon; imageUrl?: string };
  // The price is still expected.
  valueLoading?: boolean;
}

export interface ChatRankingView {
  title: string;
  rows: ChatRankingRowView[];
  // Lower-ranked rows were left out.
  truncated: boolean;
}

export interface ChatMessageView {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  // Shows a typing indicator while the text grows.
  streaming?: boolean;
  // Inline error under the bubble.
  error?: string;
  warnings?: string[];
  tools?: ChatToolView[];
  drafts?: ChatDraftView[];
  // NFTs the assistant looked up, drawn like the NFT tab does; `nftsMore` counts the ones not shown.
  nfts?: NftCardView[];
  nftsMore?: number;
  nftsOwner?: ChatAssetOwner;
  // Transactions the assistant looked up, grouped by day like the Activity tab, under `activitiesOwner`.
  activities?: ActivitySectionView[];
  activitiesOwner?: ChatAssetOwner;
  // A single transaction the assistant looked up, drawn in place like the Activity detail.
  transaction?: ChatTransactionView;
  // Balances the assistant looked up, drawn like the home token list; only the wallet's own open their token page.
  assets?: AssetItemView[];
  // Keys of the balances that have a token page to open: only the wallet's own, for tokens it lists.
  assetsOpenKeys?: string[];
  // Whose balances they are: the wallet's account name for its own, the address otherwise.
  assetsOwner?: ChatAssetOwner;
  // A GnoSwap order or liquidity lookup (orders, positions, pools, rewards), drawn as a card of its own.
  lookup?: ChatLookupView;
  // What the cards leave out that the reader should know: a partial list, a balance that may be locked.
  notices?: string[];
  // A chain trend ranking (tokens or NFT collections by activity, holders or age, or the latest mints).
  ranking?: ChatRankingView;
  swap?: ChatSwapView;
}

export interface ChatLookupItemView {
  key: string;
  // Tokens the item is about, drawn as icons before the title.
  tokens: { key: string; symbol: string; localIcon?: LocalTokenIcon; imageUrl?: string }[];
  title: string;
  subtitle?: string;
  badge?: { label: string; tone: StatusTone };
  rows: { label: string; value: string }[];
  // 0..1 share of an order that is filled or has run.
  progress?: number;
}

export interface ChatLookupView {
  title: string;
  owner?: ChatAssetOwner;
  items: ChatLookupItemView[];
  // Entries the lookup found that are not drawn.
  more: number;
  notice?: string;
}

export interface ChatAssetOwner {
  address: string;
  name?: string;
}
